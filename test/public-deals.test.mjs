import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { LocalStore } from '../src/store.mjs';
import { createApiServer } from '../src/api.mjs';
import { parseDeals, parsePost, recentDeals, refreshDeals, findDeals } from '../src/public-deals.mjs';

const now = Date.parse('2026-01-01T01:00:00+08:00');
const html = (shop = '京东', price = '1234.5元（需领券）', id = '123456') =>
  `<div  data-position="1" data-article-id="${id}"><h3 class="itemName"><a href="https://www.smzdm.com/p/${id}/">R7-9700X 盒装套装<span class="red">${price}</span></a></h3>
  <span class="lrTime">12-31 23:55</span><a class="mall">${shop}</a></div>`;

test('公开列表限制平台、时间、价格且保留条件', () => {
  const rows = parseDeals(html() + html('天猫精选', '123元', '234567') + html('其他') + html('京东','199元起') +
    html('京东','50元定金') + html().replace('12-31','10-31'), 'CPU', now);
  assert.deepEqual(rows.map(r => r.platform), ['jd', 'tmall']);
  assert.equal(rows[0].publishedAt, '2025-12-31T15:55:00.000Z');
  assert.equal(rows[0].cents, 123450);
  assert.match(rows[0].label, /领券/);
  assert.equal(findDeals(rows,'r79700x 盒装').length, 2);
  assert.equal(findDeals(rows,'9700x3d').length, 0);
});

test('单帖只接收原帖地址匹配的人民币报价', () => {
  const graph = [{ '@type': 'Article', datePublished: new Date(now).toISOString() },
    { '@type': 'Product', name: '硬盘', offers: { '@type': 'Offer', priceCurrency: 'CNY', price: '99',
      seller: { name: '天猫' }, url: 'https://www.smzdm.com/p/123456/' } }];
  const page = '<script type="application/ld+json">' + JSON.stringify({ '@graph': graph }) + '</script>';
  assert.equal(parsePost(page, '123456', now)[0].kind, 'promotion');
  assert.deepEqual(parsePost(page, '123457', now), []);
  assert.deepEqual(parsePost(page.replace('CNY','USD'), '123456', now), []);
});

test('采集去重、限流停止、缓存过期与本地 API', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'pc-deals-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new LocalStore(directory);
  const time = Date.now();
  const options = { now: () => time, wait: async () => {}, pages: 2,
    fetchFn: async () => new Response((html('天猫') + html('京东','123元','654321')).replaceAll('12-31 23:55', new Date(time - 86400000 + 28800000).toISOString().slice(0,16).replace('T',' '))) };
  const report = await refreshDeals(store, options);
  assert.equal(report.rows.length, 2);
  assert.equal(report.rows[0].caution, '可能为套装');
  const server = createApiServer({ directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/deals';
  const listed = await (await fetch(url)).json();
  assert.deepEqual(listed.rows.map(r => r.platform).sort(), ['jd','tmall']);
  const r = await fetch(url, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sources.filter(s => s.cached).length, 10);
  const failed = await refreshDeals(store, { ...options, now: () => time + 1000000, fetchFn: async () => new Response('', { status: 429 }) });
  assert.equal(failed.sources.length, 1);
  assert.equal(failed.rows.length, 2);
  assert.equal((await recentDeals(store, time + 31 * 86400000)).rows.length, 0);
});
