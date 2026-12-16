// 用本机目录和隔离的模拟订单验证完整推荐链路，不访问外部服务。
import { createApiServer } from '../src/api.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const directory = await mkdtemp(join(tmpdir(), 'pc-paid-'));
const server = createApiServer({ directory, catalogDirectory: resolve('.runtime') });
await new Promise(r => server.listen(0, '127.0.0.1', r));
try {
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1/';
  async function post(path, body) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    assert.ok(response.ok, result.error?.message);
    return result;
  }
  const plans = priceMode => post('plans', { budgetCents: 800000, scenarios: ['2k'], priceMode });
  const initial = await plans('estimate');
  const parts = initial.plans.flatMap(p => p.picks.map(pick => pick.item));
  const unique = [...new Map(parts.map(item => [item.id, item])).values()];
  assert.ok(unique.length >= 2);
  const rows = unique.map((item, index) => {
    const priceCents = item.estimatedPriceCents - 1;
    return { componentId: item.id, platform: index % 2 ? 'jd' : 'tmall', priceType: 'paid', sourceName: '模拟',
      observedAt: new Date().toISOString(), paidQuantity: 1, paidTotalCents: priceCents, priceCents };
  });
  const imported = await post('prices/import', { format: 'json', content: JSON.stringify(rows) });
  assert.equal(imported.imported, rows.length);
  const paid = await plans('paid');
  const picks = paid.plans.flatMap(p => p.picks.map(pick => pick.item)).filter(item => item.priceEvidence?.level === 'paid_order');
  assert.deepEqual(new Set(picks.map(item => item.priceEvidence.priceSourceType)), new Set(['jd','tmall']));
  assert.ok(paid.plans.some(p => new Set(p.picks.filter(x => x.item.priceEvidence?.level === 'paid_order').map(x => x.item.priceEvidence.priceSourceType)).size === 2));
  for (const item of picks) assert.equal(item.estimatedPriceCents, rows.find(r => r.componentId === item.id).priceCents);
  for (const mode of ['manual','estimate']) {
    const again = await plans(mode);
    assert.deepEqual(again.plans.map(p => p.totalCents), initial.plans.map(p => p.totalCents));
    assert.ok(again.plans.every(p => p.picks.every(x => x.item.priceEvidence?.level !== 'paid_order')));
  }
  console.log({ simulated: rows.length, appliedPicks: picks.length, plans: paid.plans.length, fallback: 'ok' });
} finally { server.close(); }
