// 方案计算调度（2.2.5）：推荐计算是同步的 CPU 密集任务（数秒到十余秒），在主线程运行时，本地服务在此期间无法响应
// 换件列表、草稿保存等其他请求。这里把计算放到一个常驻工作线程，按顺序处理；工作线程异常退出时，未完成的请求报错，下次请求自动重建。
// inline: true 时在当前线程直接计算（工作线程不可用的环境或调试用）。
import { Worker } from 'node:worker_threads';
import { ApiError } from './api-error.mjs';
import { recommendPlansWithMeta } from './recommend.mjs';

export function createPlanRunner({ inline = false } = {}) {
  let worker = null;
  let seq = 0;
  const pending = new Map();
  const failAll = error => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  const start = () => {
    worker = new Worker(new URL('./plan-worker.mjs', import.meta.url));
    // 不阻止进程退出（服务关闭后测试 / 桌面程序可以正常结束）
    worker.unref();
    worker.on('message', ({ id, result, error }) => {
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (error) job.reject(error.status ? new ApiError(error.status, error.code, error.message) : new Error(error.message));
      else job.resolve(result);
    });
    worker.on('error', error => { worker = null; failAll(error); });
    worker.on('exit', code => { worker = null; if (pending.size) failAll(new Error(`方案计算线程意外退出（${code}）`)); });
  };
  return {
    run(items, options) {
      if (inline) return Promise.resolve().then(() => recommendPlansWithMeta(items, options));
      if (!worker) start();
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, items, options });
      });
    },
    close() {
      const w = worker;
      worker = null;
      failAll(new Error('服务已关闭'));
      return w ? w.terminate() : Promise.resolve();
    },
  };
}
