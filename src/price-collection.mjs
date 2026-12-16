import { randomUUID } from 'node:crypto';
import { readPricePage } from '../scripts/import-zol.mjs';
import { ApiError, invalid } from './api-error.mjs';
import { LocalStore } from './store.mjs';

const file = 'zol-catalog.json';
const conflict = () => new ApiError(409, 'PRICE_CONFLICT', '目录或预览已变化，请重新采集后再操作');
const index = data => new Map(data.items.map(i => [i.id, i]));
const same = (item, row) => item?.name === row.name && item.category === row.category;
const time = iso => Date.parse(iso) || 0;

// 只允许应用本进程最近生成的预览，客户端仅能选择 ID，不能提交价格。
export function priceCollection(directory, readPage = readPricePage) {
  const store = new LocalStore(directory ?? '.runtime');
  const read = () => store.read(file, { items: [] });
  let preview;
  return {
    async history() {
      return (await read()).collectionHistory ?? [];
    },
    async preview(input) {
      return store.withLock('zol.lock', async () => {
        const data = await read();
        if (!data.items.length) throw invalid('尚未导入中关村目录');
        let page;
        try { page = await readPage(input, store.directory); }
        catch (error) { throw new ApiError(502, 'COLLECT_FAILED', error.message); }
        const byId = index(data);
        const rows = [];
        const seen = new Set();
        for (const listing of page.listings) {
          const id = 'zol-' + listing.zolId;
          const item = byId.get(id);
          const cents = listing.referencePriceCents;
          if (!item || item.category !== input.category || seen.has(id) || listing.priceRangeCents ||
              !Number.isSafeInteger(cents) || cents <= 0 || cents > 100000000) continue;
          seen.add(id);
          const before = item.referencePriceCents ?? null;
          const observed = item.priceObservedAt ?? null;
          const reason = page.cached ? '缓存只读' : time(page.fetchedAt) <= time(observed) ? '已有更新记录'
            : before && Math.abs(cents - before) / before >= 0.4 ? '变动 ≥40%，请人工核价' : '';
          rows.push({ id, category: item.category, name: item.name, before, observed, cents, reason });
        }
        preview = { token: randomUUID(), url: page.url, at: page.fetchedAt, category: input.category,
          cached: page.cached, total: page.listings.length, rows };
        return preview;
      });
    },
    async apply({ token, ids }) {
      return store.withLock('zol.lock', async () => {
        const p = preview;
        if (!p || p.cached || token !== p.token || Date.now() - time(p.at) > 600000) throw conflict();
        if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw invalid('请选择 1–100 件配件');
        const rows = p.rows.filter(r => !r.reason && ids.includes(r.id));
        if (rows.length !== ids.length) throw invalid('包含不可更新或重复的商品');
        const data = await read();
        const byId = index(data);
        for (const row of rows) {
          const item = byId.get(row.id);
          if (!same(item, row) || (item.referencePriceCents ?? null) !== row.before ||
              (item.priceObservedAt ?? null) !== row.observed) throw conflict();
          item.referencePriceCents = row.cents;
          item.priceObservedAt = p.at;
        }
        const batch = { ...p, rows };
        data.collectionHistory = [batch, ...(data.collectionHistory ?? [])].slice(0, 12);
        await store.write(file, data);
        preview = null;
        return batch;
      });
    },
    async undo({ token }) {
      return store.withLock('zol.lock', async () => {
        const data = await read();
        const latest = data.collectionHistory?.[0];
        if (!latest || latest.token !== token) throw conflict();
        const byId = index(data);
        for (const row of latest.rows) {
          const item = byId.get(row.id);
          if (!same(item, row) || item.referencePriceCents !== row.cents || item.priceObservedAt !== latest.at) throw conflict();
          item.referencePriceCents = row.before;
          item.priceObservedAt = row.observed;
        }
        data.collectionHistory.shift();
        await store.write(file, data);
        preview = null;
        return latest;
      });
    },
  };
}
