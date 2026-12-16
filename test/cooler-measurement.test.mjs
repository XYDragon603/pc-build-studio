// 散热器持续负载实测录入（2.3.0）：评测链接或本机实测都可以；按现有采用条件（≥10 分钟、最高温度低于上限）判断。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiServer } from '../src/api.mjs';
import { correctHardware, normalizeSpecOverride } from '../src/catalog-corrections.mjs';
import { coolerThermalCheck } from '../src/hardware-specs.mjs';
import { coolingCapacity, coolingEvidenceBreakdown } from '../src/thermal-evidence.mjs';

const run = { cpu: 'Ryzen 7 9700X', cpuSocket: 'AM5', powerWatts: 150, durationMinutes: 20, maxTempC: 86, tempLimitC: 95, ambientC: 26 };
const measurement = { method: 'AIDA64 FPU 烤机 20 分钟，HWiNFO 记录封装功耗', measuredAt: '2026-12-16T12:00:00.000Z' };
const cpu = { socket: 'AM5', maxPowerWatts: 142, basePowerWatts: 65 };

test('本机实测的温度测试：写入测量方法与日期，不带链接；必须写全测试条件', () => {
  const saved = normalizeSpecOverride({ specs: { thermalTests: [run] }, measurement });
  const [t] = saved.specs.thermalTests;
  assert.equal(t.kind, 'measured');
  assert.equal(t.source, 'user-measurement');
  assert.equal(t.sourceUrl, undefined);
  assert.match(t.method, /AIDA64/);
  for (const missing of ['cpu', 'cpuSocket', 'powerWatts', 'durationMinutes', 'maxTempC', 'tempLimitC', 'ambientC']) {
    const { [missing]: _drop, ...partial } = run;
    assert.throws(() => normalizeSpecOverride({ specs: { thermalTests: [partial] }, measurement }), /本机温度实测需要填写/, missing);
  }
  assert.throws(() => normalizeSpecOverride({ specs: { thermalTests: [] }, measurement }), /1 至 8 项/);
});

test('链接来源的温度测试带上该链接；用户不能借本机实测伪造链接', () => {
  const linked = normalizeSpecOverride({ specs: { thermalTests: [{ ...run, sourceUrl: 'https://evil.example/x' }] }, sourceUrl: 'https://example.com/review' });
  assert.equal(linked.specs.thermalTests[0].sourceUrl, 'https://example.com/review');
  const user = normalizeSpecOverride({ specs: { thermalTests: [{ ...run, sourceUrl: 'https://example.com/fake' }] }, measurement });
  assert.equal(user.specs.thermalTests[0].sourceUrl, undefined);
});

test('温度测试追加到目录已有测试之后，不覆盖', () => {
  const existing = { ...run, cpu: 'Core i5-14600K', cpuSocket: 'LGA1700', powerWatts: 120, kind: 'measured', sourceUrl: 'https://example.com/old' };
  const item = { id: 'c1', category: 'COOLER', name: '测试散热器', specs: { heightMm: 155, thermalTests: [existing] } };
  const override = normalizeSpecOverride({ specs: { thermalTests: [run] }, measurement });
  const merged = correctHardware(item, { c1: override });
  assert.equal(merged.specs.thermalTests.length, 2);
  assert.equal(merged.specs.thermalTests[0].sourceUrl, 'https://example.com/old');
  assert.equal(merged.specs.thermalTests[1].source, 'user-measurement');
});

test('满足采用条件的本机实测按实测采用；撞温度墙或不足 10 分钟的不采用', () => {
  const [t] = normalizeSpecOverride({ specs: { thermalTests: [run] }, measurement }).specs.thermalTests;
  const cap = coolingCapacity({ thermalTests: [t] }, { cpu });
  assert.equal(cap.level, 'measured');
  assert.equal(cap.watts, 150);
  assert.equal(cap.userMeasured, true);
  assert.equal(cap.sourceUrl, null);
  assert.match(cap.basis, /本机实测.*AIDA64.*2026-12-16/);
  assert.equal(coolingEvidenceBreakdown({ thermalTests: [t] }, { cpu }).testedByUser, true);
  assert.equal(coolingCapacity({ thermalTests: [{ ...t, maxTempC: 95 }] }, { cpu }).level, 'none', '到达温度上限不算压住');
  assert.equal(coolingCapacity({ thermalTests: [{ ...t, durationMinutes: 5 }] }, { cpu }).level, 'none', '不足 10 分钟');
  // 没有方法记录的“本机实测”不能冒充证据
  assert.equal(coolingCapacity({ thermalTests: [{ ...t, method: '' }] }, { cpu }).level, 'none');
});

test('CPU 散热检查：有覆盖功耗的本机实测时从关键待核实变为条件通过，并说明实测来自本机', () => {
  const cooler = { heightMm: 155 };
  const before = coolerThermalCheck(cpu, cooler, { frontIntake: 'mesh' });
  assert.equal(before.status, 'UNKNOWN');
  assert.equal(before.critical, true);
  const [t] = normalizeSpecOverride({ specs: { thermalTests: [run] }, measurement }).specs.thermalTests;
  const after = coolerThermalCheck(cpu, { ...cooler, thermalTests: [t] }, { frontIntake: 'mesh' });
  assert.equal(after.status, 'CONDITIONAL');
  assert.equal(after.critical, false);
  assert.match(after.detail, /本机实测/);
  assert.match(after.detail, /实测来自你自己的机器/);
  // 更高功耗的 CPU 不被 150W 的实测覆盖
  assert.equal(coolerThermalCheck({ ...cpu, maxPowerWatts: 230 }, { ...cooler, thermalTests: [t] }, { frontIntake: 'mesh' }).status, 'UNKNOWN');
});

test('接口：保存散热器本机实测后目录读到测试，维护列表不再列为缺少实测', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-cooler-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cooler = { id: 'buildcores-cooler-m', category: 'COOLER', name: '测试散热器', manufacturer: 'X', mpn: 'M', partNumbers: [], summary: '', aliases: [], sourceUrl: 'https://example.com/cooler', market: 'cn',
    specs: { heightMm: 155, sockets: ['AM5'] } };
  writeFileSync(join(dir, 'buildcores-catalog.json'), JSON.stringify({ attribution: null, items: [cooler] }));
  const server = createApiServer({ directory: dir, catalogDirectory: dir, provider: { apiKey: '' }, onError: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const put = await fetch(`${base}/catalog/buildcores-cooler-m/specs`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ specs: { thermalTests: [run] }, measurement: { method: measurement.method, measuredAt: '2026-12-16' }, note: '自家机器' }) });
  assert.equal(put.status, 200);
  const item = await put.json();
  assert.equal(item.specs.thermalTests.length, 1);
  assert.equal(item.specs.thermalTests[0].source, 'user-measurement');
  assert.ok(item.specs.specEvidence.some(e => e.kind === 'user-measurement'));
  const list = await fetch(`${base}/catalog/maintenance?category=COOLER&field=thermalTests&mode=missing&offset=0`).then(r => r.json());
  assert.equal(list.total, 1, "测试散热器应在国内目录中");
  assert.equal(list.items.some(i => i.id === 'buildcores-cooler-m'), false);
  const bad = await fetch(`${base}/catalog/buildcores-cooler-m/specs`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ specs: { thermalTests: [{ cpu: 'X' }] }, measurement: { method: measurement.method, measuredAt: '2026-12-16' }, expected: item.updatedAt }) });
  assert.equal(bad.status, 400);
});
