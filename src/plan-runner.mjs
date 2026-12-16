import { Worker } from 'node:worker_threads';
import { ApiError } from './api-error.mjs';
import { recommendPlansWithMeta } from './recommend.mjs';

// 只向线程发送当前任务，等待中的任务可以直接撤销。调用方提供包含目录和价格状态的缓存键。
export function createPlanRunner({ inline = false, maxJobs = 4, ttlMs = 60000, capacity = 6 } = {}) {
  const jobs = new Map();
  const cache = new Map();
  let worker, active, closed = false, seq = 0;

  function finish(job, error, result) {
    if (active !== job) return;
    active = null;
    jobs.delete(job.key);
    const computeMs = Math.round(performance.now() - job.started);
    if (!error && job.cacheable && capacity > 0) {
      if (cache.size >= capacity) cache.delete(cache.keys().next().value);
      cache.set(job.key, { result, expires: performance.now() + ttlMs });
    }
    for (const sub of job.subs) {
      sub.detach();
      if (error) sub.reject(error);
      else sub.resolve(withTiming(result, sub.status, job.queueMs, computeMs));
    }
    pump();
  }

  function withTiming(result, status, queueMs, computeMs) {
    const copy = structuredClone(result);
    copy.meta.scheduler = { status, queueMs, computeMs };
    return copy;
  }

  function start() {
    const w = new Worker(new URL('./plan-worker.mjs', import.meta.url));
    worker = w;
    w.unref();
    w.on('message', ({ id, result, error }) => {
      if (worker !== w || active?.id !== id) return;
      finish(active, error && (error.status ? new ApiError(error.status, error.code, error.message) : new Error(error.message)), result);
    });
    const failed = error => {
      if (worker !== w) return;
      worker = null;
      if (active) finish(active, error);
    };
    w.on('error', failed);
    w.on('exit', code => failed(new Error(`方案计算线程意外退出（${code}）`)));
  }

  function pump() {
    if (closed || active || !jobs.size) return;
    const job = active = jobs.values().next().value;
    job.started = performance.now();
    job.queueMs = Math.round(job.started - job.created);
    const { id, items, options } = job;
    if (inline) {
      Promise.resolve().then(() => recommendPlansWithMeta(items, options))
        .then(result => finish(job, null, result), error => finish(job, error));
      return;
    }
    try {
      if (!worker) start();
      worker.postMessage({ id, items, options });
    } catch (error) { finish(job, error); }
  }

  return {
    async run(items, options, { key = Symbol(), signal } = {}) {
      if (closed) throw new Error('服务已关闭');
      signal?.throwIfAborted();
      const hit = cache.get(key);
      if (hit?.expires > performance.now()) return withTiming(hit.result, 'hit', 0, 0);
      cache.delete(key);
      let job = jobs.get(key);
      const status = job ? 'joined' : 'miss';
      if (!job) {
        if (jobs.size >= maxJobs) throw new ApiError(429, 'PLAN_BUSY', '生成方案的请求较多，请稍后重试');
        job = { key, cacheable: typeof key === 'string', id: ++seq, items, options, created: performance.now(), subs: new Set() };
        jobs.set(key, job);
      }
      return new Promise((resolve, reject) => {
        const sub = { resolve, reject, status, detach: () => signal?.removeEventListener('abort', cancel) };
        function cancel() {
          sub.detach();
          job.subs.delete(sub);
          reject(signal.reason);
          if (job.subs.size) return;
          jobs.delete(key);
          if (active === job) {
            active = null;
            void worker?.terminate();
            worker = null;
            pump();
          }
        }
        job.subs.add(sub);
        signal?.addEventListener('abort', cancel, { once: true });
        pump();
      });
    },
    async close() {
      closed = true;
      active = null;
      for (const job of jobs.values()) for (const sub of job.subs) {
        sub.detach();
        sub.reject(new Error('服务已关闭'));
      }
      jobs.clear();
      cache.clear();
      await worker?.terminate();
    },
  };
}
