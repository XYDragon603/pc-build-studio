import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApiServer } from '../src/api.mjs';
import { readPricePage } from '../scripts/import-zol.mjs';

const sample = id => ({ id: 'zol-' + id, name: 'case-' + id, specs: {}, category: 'CASE',
  aliases: [], partNumbers: [], summary: '', sourceUrl: 'https://example.com', dataSource: 'zol', referencePriceCents: 10000 });
const page = () => ({ url: 'https://detail.zol.com.cn/case/', cached: false, fetchedAt: new Date().toISOString(),
  listings: [10500, 12000, 14000, null, 10999].map((referencePriceCents, i) =>
    ({ zolId: String(i + 1), referencePriceCents, ...(i === 4 ? { priceRangeCents: [10999, 19000] } : {}) })) });
async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'pc-collect-'));
  const file = join(directory, 'zol-catalog.json');
  await writeFile(file, JSON.stringify({ items: [1,2,3,4,5].map(sample) }));
  const server = createApiServer({ directory, readPricePage: async input => ({ ...page(), cached: !!input.offline }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = async (path, body, method = body ? 'POST' : 'GET', status = 200) => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path,
      { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data).slice(0, 220));
    return data;
  };
  return { file, call, collect: (body, status) => call('catalog/collection', body, body ? 'POST' : 'GET', status) };
}

test('采集预览隔离缓存和异常价，确认时只用服务端价格，支持撤销及走势回滚', async t => {
  const { call, collect } = await setup(t);
  const input = { action: 'preview', category: 'CASE' };
  const cached = await collect({ ...input, offline: true });
  await collect({ action: 'apply', token: cached.token, ids: ['zol-1'] }, 409);
  const { rows, token } = await collect(input);
  assert.equal(rows.length, 3);
  assert.ok(rows[2].reason);
  assert.equal((await call('catalog/zol-1')).referencePriceCents, 10000);
  await collect({ action: 'apply', token, ids: ['zol-1','zol-3'] }, 400);
  await collect({ action: 'apply', token, ids: ['zol-1'], cents: 1 });
  const changed = await call('catalog/zol-1');
  assert.equal(changed.referencePriceCents, 10500);
  assert.equal(changed.priceTrend.previousCents, 10000);
  assert.equal((await call('catalog/zol-2')).referencePriceCents, 10000);
  assert.equal((await collect()).history.length, 1);
  await collect({ action: 'apply', token, ids: ['zol-1'] }, 409);
  await collect({ action: 'undo', token });
  const restored = await call('catalog/zol-1');
  assert.equal(restored.referencePriceCents, 10000);
  assert.ok(!restored.priceTrend);
  assert.equal((await collect()).history.length, 0);
});

test('采集后外部改价导致整批撤销拒绝，保留更新', async t => {
  const { collect, file } = await setup(t);
  const { token } = await collect({ action: 'preview', category: 'CASE' });
  await collect({ action: 'apply', token, ids: ['zol-1','zol-2'] });
  const data = JSON.parse(await readFile(file));
  data.items[1].referencePriceCents = 11111;
  await writeFile(file, JSON.stringify(data));
  await collect({ action: 'undo', token }, 409);
  assert.deepEqual(JSON.parse(await readFile(file)).items.slice(0,2).map(i => i.referencePriceCents), [10500,11111]);
});

test('离线采集只读指定目录，解析真实列表格式，拒绝路径或无缓存的页', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pc-list-'));
  await mkdir(join(dir, 'zol-cache'));
  await writeFile(join(dir, 'zol-cache/list-case-1.html'), '<li data-follow-id="p12"><h3><a>Case</a></h3><span class="price-type">129</span></li>');
  const opts = { category: 'CASE', page: 1, order: 'default', offline: true };
  const result = await readPricePage(opts, dir);
  assert.equal(result.listings[0].referencePriceCents, 12900);
  assert.equal(result.cached, true);
  await assert.rejects(readPricePage({ ...opts, page: 2 }, dir), /缓存/);
  await assert.rejects(readPricePage({ ...opts, order: '../' }, dir), /页码/);
});

test('规格修改清空推荐缓存、阻止旧页覆盖、撤销时恢复逐字段来源', async t => {
  const { call } = await setup(t);
  const url = 'catalog/zol-1/specs';
  const queue = 'catalog/maintenance?category=CASE&field=maxPsuLengthMm';
  const initial = await call(queue);
  assert.ok(initial.missing >= 5);
  assert.equal(initial.revised, 0);
  const plan = () => call('plans', { budgetCents: 500000, scenarios: ['office'] });
  await plan();
  assert.equal((await plan()).meta.scheduler.status, 'hit');
  const input = { expected: '', specs: { maxPsuLengthMm: 170 }, sourceUrl: 'https://example.com/one' };
  await call(url, input, 'PUT');
  assert.equal((await plan()).meta.scheduler.status, 'miss');
  await call(url, input, 'PUT', 409);
  assert.equal((await call(queue)).missing, initial.missing - 1);
  assert.equal((await call(queue + '&mode=revised')).items[0].id, 'zol-1');
  const first = (await call(url)).current;
  await call(url, { ...input, expected: first.updatedAt, specs: { maxPsuLengthMm: 180 }, sourceUrl: 'https://example.com/two' }, 'PUT');
  const second = await call(url);
  assert.equal(second.item.specs.maxPsuLengthMm, 180);
  assert.equal(second.previous.fieldSources.maxPsuLengthMm.sourceUrl, input.sourceUrl);
  await call(url + '?expected=' + encodeURIComponent(second.current.updatedAt), undefined, 'DELETE');
  assert.equal((await call(url)).item.specs.maxPsuLengthMm, 170);
});
