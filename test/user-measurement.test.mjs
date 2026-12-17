// 本机实测（2.3.0）：没有资料链接时，用户可以录入自己这一件配件的实测值（写明方法与日期），供兼容检查使用并标为“本机实测”。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiServer } from '../src/api.mjs';
import { normalizeBuild } from '../src/builds.mjs';
import { normalizeSpecOverride } from '../src/catalog-corrections.mjs';
import { evaluateBuild } from '../src/compat-rules.mjs';

test('来源二选一：HTTPS 链接或本机实测；实测需要方法与有效日期', () => {
  const measured = normalizeSpecOverride({ specs: { gpuCableClearanceMm: 190 }, measurement: { method: '卷尺量显卡供电口到侧板内侧', measuredAt: '2026-12-16T12:00:00.000Z' } });
  assert.equal(measured.sourceUrl, null);
  assert.equal(measured.measurement.by, 'user');
  assert.equal(measured.specs.gpuCableClearanceMm, 190);
  assert.throws(() => normalizeSpecOverride({ specs: { gpuCableClearanceMm: 190 }, measurement: { method: '量', measuredAt: '2026-12-16' } }), /测量方法/);
  assert.throws(() => normalizeSpecOverride({ specs: { gpuCableClearanceMm: 190 }, measurement: { method: '卷尺测量侧板', measuredAt: '2099-01-01' } }), /测量日期/);
  assert.throws(() => normalizeSpecOverride({ specs: { gpuCableClearanceMm: 190 } }), /HTTPS 来源链接，或选择本机实测/);
  assert.equal(normalizeSpecOverride({ specs: { gpuCableClearanceMm: 190 }, sourceUrl: 'https://example.com/case' }).sourceUrl, 'https://example.com/case');
});

test('保存本机实测后：目录读到新值并标记来源，16pin 供电线检查不再是待核实，并注明数值来自本机实测；方案可以保存', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-measure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const caseItem = { id: 'buildcores-case-m', category: 'CASE', name: '测试机箱', manufacturer: 'X', mpn: 'M', partNumbers: [], summary: '', aliases: [], sourceUrl: 'https://example.com/case',
    specs: { maxGpuLengthMm: 380, maxCoolerHeightMm: 165, supportedBoardFormats: ['ATX', 'MICRO ATX'], maxBoardFormFactor: 'ATX' } };
  writeFileSync(join(dir, 'buildcores-catalog.json'), JSON.stringify({ attribution: null, items: [caseItem] }));
  const server = createApiServer({ directory: dir, catalogDirectory: dir, provider: { apiKey: '' }, onError: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const put = await fetch(`${base}/catalog/buildcores-case-m/specs`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ specs: { gpuCableClearanceMm: 195 }, measurement: { method: '装上显卡后卷尺量供电口到侧板玻璃内侧', measuredAt: '2026-12-16' }, note: '自家机箱' }) });
  assert.equal(put.status, 200);
  const item = await put.json();
  assert.equal(item.specs.gpuCableClearanceMm, 195);
  assert.ok(item.specs.specEvidence.some(e => e.kind === 'user-measurement' && /卷尺/.test(e.method)));
  const gpu = { name: 'RTX 5090', specs: { chipset: 'GeForce RTX 5090', lengthMm: 300, heightMm: 140, slotWidth: 3, boardPowerWatts: 575, powerPins: { pin16: 1 } } };
  const cable = evaluateBuild({ GPU: gpu, CASE: { name: item.name, specs: item.specs } }).find(c => c.id === 'gpuCable');
  assert.equal(cable.status, 'CONDITIONAL', '140 + 35 = 175mm ≤ 195mm，余量 20mm');
  assert.equal(cable.blocking, false);
  assert.match(cable.detail, /本机实测/);
  const before = evaluateBuild({ GPU: gpu, CASE: { name: caseItem.name, specs: caseItem.specs } }).find(c => c.id === 'gpuCable');
  assert.equal(before.blocking, true, '没有实测时仍为关键待核实');
  // 带本机实测证据的配件规格可以保存为方案（规格证据校验接受本机实测记录）
  const slot = (id, part) => ({ id, label: id, locked: false, part });
  const p = (model, specs) => ({ model, priceCents: 100, quantity: 1, priceSource: 'manual', specs });
  assert.doesNotThrow(() => normalizeBuild({ name: '实测方案', budgetCents: 100000, slots: [slot('CPU', null), slot('GPU', p('RTX 5080', gpu.specs)), slot('MOTHERBOARD', null), slot('RAM', null), slot('SSD', null), slot('PSU', null), slot('CASE', p('测试机箱', item.specs)), slot('COOLER', null)] }));
});
