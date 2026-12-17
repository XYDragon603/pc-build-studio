// 方案计算工作线程：只做 recommendPlansWithMeta 的纯计算。目录、价格模式与筛选留在主线程，
// 这里只接收参与推荐的配件与参数，不另载一份完整目录（节省内存）。
import { parentPort } from 'node:worker_threads';
import { recommendPlansWithMeta } from './recommend.mjs';

// 同一配件版本（itemsKey）只接收一次配件，之后的任务复用这里保存的一份。
let cached = { key: null, items: null };

parentPort.on('message', ({ id, items, itemsKey, options }) => {
  try {
    if (items) cached = { key: itemsKey ?? null, items };
    else if (!itemsKey || cached.key !== itemsKey) throw new Error('方案计算线程缺少配件数据');
    parentPort.postMessage({ id, result: recommendPlansWithMeta(cached.items, options) });
  } catch (error) {
    parentPort.postMessage({ id, error: { message: error?.message ?? String(error), status: error?.status ?? null, code: error?.code ?? null } });
  }
});
