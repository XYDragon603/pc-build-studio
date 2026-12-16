import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { normalizeRecord, applyPriceMode, parseCsv, toCsv } from '../src/prices.mjs';
import { createApiServer } from '../src/api.mjs';

const input = { componentId: 'zol-1', platform: 'jd', productId: '123456789', condition: 'new', sourceName: '京东订单实付',
  priceType: 'paid', observedAt: new Date(Date.now() - 60000).toISOString(), paidTotalCents: 39999, paidQuantity: 2, priceCents: 20000 };
const item = { id: 'zol-1', name: 'test', category: 'CASE', dataSource: 'zol', specs: {}, aliases: [], partNumbers: [],
  referencePriceCents: 30000, estimatedPriceCents: 30000, sourceUrl: 'https://example.com' };

test('成交数据重算、来源白名单与 CSV 往返', () => {
  const row = normalizeRecord({ ...input, address: 'private', sourceUrl: 'https://example.com/private' });
  assert.equal(row.sourceUrl, 'https://item.jd.com/123456789.html');
  assert.equal(row.address, undefined);
  assert.equal(normalizeRecord(parseCsv(toCsv([row]))[0]).id, row.id);
  assert.throws(() => normalizeRecord({ ...input, shippingCents: 1 }));
  assert.throws(() => normalizeRecord({ ...input, paidQuantity: 1 }));
  assert.throws(() => normalizeRecord({ ...input, stockStatus: 'in_stock' }));
  assert.throws(() => normalizeRecord({ ...input, platform: 'other' }));
});

test('成交模式隔离手动价、二手、过期记录，不当作可购买报价', () => {
  const row = normalizeRecord(input);
  const manual = normalizeRecord({ componentId: item.id, priceCents: 10000 });
  const run = (mode, records, options = {}) => applyPriceMode([item], records, { mode, ...options })[0];
  assert.equal(run('manual', [row, manual]).estimatedPriceCents, 10000);
  assert.equal(run('estimate', [row]).estimatedPriceCents, 30000);
  assert.equal(run('paid', [row, manual]).priceEvidence.level, 'paid_order');
  assert.equal(run('paid', [row], { now: Date.now() + 31 * 86400000 }).estimatedPriceCents, 30000);
  assert.equal(run('paid', [{ ...row, condition: 'used' }]).estimatedPriceCents, 30000);
  assert.equal(run('paid', [{ ...row, condition: 'used' }], { allowUsed: true }).estimatedPriceCents, 20000);
});

test('本机接口导入京东天猫、去重、导出与删除', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'orders-'));
  await writeFile(join(directory, 'zol-catalog.json'), JSON.stringify({ items: [item] }));
  const server = createApiServer({ directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(r.ok);
    return r.status === 204 ? null : r.json();
  };
  const tmall = { ...input, platform: 'tmall', variantId: '123456789012345678', observedAt: new Date(Date.now() - 10000).toISOString() };
  const batch = { format: 'json', content: JSON.stringify([input, input, tmall]) };
  assert.deepEqual(await call('prices/import', batch), { imported: 2, skipped: 1, errors: [] });
  assert.equal((await call('prices/import', batch)).skipped, 3);
  const records = (await call('prices/export')).records;
  assert.equal(records.length, 2);
  assert.ok(records[1].sourceUrl.includes('skuId=123456789012345678'));
  const result = await call('catalog?priceMode=paid&category=CASE');
  assert.equal(result.items.find(i => i.id === item.id).priceEvidence.priceSourceType, 'tmall');
  await call('prices/' + records[0].id, undefined, 'DELETE');
  assert.equal((await call('prices')).records.length, 1);
});
