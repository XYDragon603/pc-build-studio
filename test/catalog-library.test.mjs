import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { specStatus } from '../src/spec-status.mjs';

test('规格状态：关键字段齐全且非估算才算齐全，缺失与估算分别列出', () => {
  assert.deepEqual(specStatus({ category: 'RAM', specs: { memoryType: 'DDR5', capacityGB: 32 } }), { state: 'complete', missing: [], estimated: [] });
  assert.deepEqual(specStatus({ category: 'GPU', specs: { lengthMm: 300, tdpWatts: 200 } }).missing, ['显卡厚度', '供电接口']);
  const cpu = specStatus({ category: 'CPU', specs: { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 88 }, estimatedSpecs: ['maxPowerWatts'] });
  assert.equal(cpu.state, 'partial');
  assert.deepEqual(cpu.estimated, ['最大功耗']);
  // 风冷散热器还要高度，水冷不要
  assert.deepEqual(specStatus({ category: 'COOLER', specs: { sockets: ['AM5'], coolingType: '风冷' } }).missing, ['散热器高度']);
  assert.equal(specStatus({ category: 'COOLER', specs: { sockets: ['AM5'], coolingType: '水冷' } }).state, 'complete');
});

const runtime = fileURLToPath(new URL('../.runtime/zol-catalog.json', import.meta.url));
test('配件库筛选：品牌、容量、价格区间、规格状态与分面（目录存在时）', { skip: !existsSync(runtime) }, async () => {
  const { createCatalog } = await import('../src/catalog.mjs');
  const catalog = createCatalog(fileURLToPath(new URL('../.runtime', import.meta.url)));
  const list = o => catalog.list(new URLSearchParams({ category: 'GPU', market: 'cn', limit: '100', ...o }));
  const all = list({});
  const [brand] = all.facets.brands[0];
  assert.ok(list({ brand }).items.every(i => i.manufacturer === brand));
  assert.equal(list({ brand }).total, all.facets.brands[0][1]);
  assert.ok(list({ capacity: '16' }).items.every(i => i.specs.capacityGB === 16));
  assert.ok(list({ minPrice: '200000', maxPrice: '400000' }).items.every(i => i.estimatedPriceCents >= 200000 && i.estimatedPriceCents <= 400000));
  const complete = list({ spec: 'complete' }), partial = list({ spec: 'partial' });
  assert.equal(complete.total + partial.total, all.total);
  assert.ok(complete.items.every(i => i.specStatus.state === 'complete'));
  assert.throws(() => list({ spec: 'x' }), /spec/);
  assert.throws(() => list({ minPrice: '-1' }), /minPrice/);
});
