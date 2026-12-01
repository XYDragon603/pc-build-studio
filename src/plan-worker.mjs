// 方案计算工作线程：只做 recommendPlansWithMeta 的纯计算。目录、价格模式与筛选留在主线程，
// 这里只接收参与推荐的配件与参数，不另载一份完整目录（节省内存）。
import { parentPort } from 'node:worker_threads';
import { recommendPlansWithMeta } from './recommend.mjs';

parentPort.on('message', ({ id, items, options }) => {
  try {
    parentPort.postMessage({ id, result: recommendPlansWithMeta(items, options) });
  } catch (error) {
    parentPort.postMessage({ id, error: { message: error?.message ?? String(error), status: error?.status ?? null, code: error?.code ?? null } });
  }
});
