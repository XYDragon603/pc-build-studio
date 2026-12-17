// 主板供电资料（2.3.0）：只用这块主板自己的资料判断，不按芯片组推断；资料缺失为待核实，二手资料为条件项。合成数据为主。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateBuild } from '../src/compat-rules.mjs';
import { validateRecord } from '../src/data-patches.mjs';
import { hardwareDetails, vrmCheck, vrmProfile } from '../src/hardware-specs.mjs';

const cpu = { maxPowerWatts: 253 };
const verified = url => ({ status: 'verified', sourceUrl: url });

test('供电写法：完整布局、并联设计按功率级计算电流、控制器相数减半', () => {
  const asus = vrmProfile({ vrmLayout: '12+1+1', vrmVcoreStages: 12, vrmStageAmps: 50, vrmStageType: 'drmos', cpuPowerConnectors: '2×8pin', vrmEvidence: verified('https://www.asus.com/x') });
  assert.deepEqual([asus.stages, asus.controllerPhases, asus.capacityAmps, asus.status], [12, 12, 600, 'verified']);
  assert.match(asus.text, /12\+1\+1.*50A.*DrMOS.*2×8pin/);
  const giga = vrmProfile({ vrmLayout: '12*+1+2', vrmVcoreStages: 12, vrmVcorePhaseMode: 'parallel' });
  assert.equal(giga.controllerPhases, 6);
  assert.match(giga.text, /6 相并联/);
  assert.equal(vrmProfile({ vrmPhases: 10 }).status, 'unsourced', '只有旧的目录相数：来源未核实');
});

test('没有供电资料时为待核实，不按芯片组推断（H610 / A620 不再直接判条件项）', () => {
  for (const chipset of ['H610', 'A620', 'Z890']) {
    const r = vrmCheck(cpu, { chipset });
    assert.equal(r.status, 'UNKNOWN');
    assert.match(r.detail, /不按芯片组推断/);
  }
  const checks = evaluateBuild({ CPU: { name: 'Core i9', specs: { ...cpu, socket: 'LGA1700' } }, MOTHERBOARD: { name: 'H610M', specs: { socket: 'LGA1700', chipset: 'H610' } } });
  const vrm = checks.find(c => c.id === 'vrm');
  assert.equal(vrm.status, 'UNKNOWN');
  assert.equal(vrm.blocking, false, '供电资料缺失是待核实项，不阻断');
});

test('已核实资料按电流余量判断；分立 MOS 少相、余量不足为条件项；二手资料不给通过', () => {
  assert.equal(vrmCheck(cpu, { vrmLayout: '12+1+1', vrmVcoreStages: 12, vrmStageAmps: 50, vrmStageType: 'drmos', vrmEvidence: verified('https://www.asus.com/x') }).status, 'PASS');
  const thin = vrmCheck(cpu, { vrmVcoreStages: 6, vrmStageAmps: 40, vrmStageType: 'drmos', vrmEvidence: verified('https://e.com/x') });
  assert.equal(thin.status, 'CONDITIONAL'); assert.match(thin.detail, /余量 1.1 倍/);
  assert.equal(vrmCheck(cpu, { vrmLayout: '8+1+1', vrmVcoreStages: 8, vrmStageType: 'discrete', vrmEvidence: verified('https://jginyue.com.cn/x') }).status, 'CONDITIONAL');
  const second = vrmCheck(cpu, { vrmLayout: '12*+1+2', vrmVcoreStages: 12, vrmVcorePhaseMode: 'parallel', vrmEvidence: { status: 'secondary', sourceUrl: 'https://www.gigabyte.com/x' } });
  assert.equal(second.status, 'CONDITIONAL');
  assert.match(second.detail, /未经厂商原文核实/);
  assert.doesNotMatch(second.detail, /过热降频/, '并联 12 级不按 6 相判为供电偏弱');
});

test('字段校验：写法、枚举、接口与来源', () => {
  assert.deepEqual(hardwareDetails({ vrmLayout: '12*+1+2', cpuPowerConnectors: '1×8pin+1×4pin' }), { vrmLayout: '12*+1+2', cpuPowerConnectors: '1×8pin+1×4pin' });
  assert.throws(() => hardwareDetails({ vrmLayout: '12相' }));
  assert.throws(() => hardwareDetails({ vrmStageType: 'mosfet' }));
  assert.throws(() => hardwareDetails({ vrmEvidence: { status: 'verified', sourceUrl: 'http://x' } }));
  assert.throws(() => hardwareDetails({ cpuPowerConnectors: '8+4pin' }));
});

test('v231 供电资料补丁：全部记录通过校验，厂商页面无法读取的只记为 secondary / UNRESOLVED', () => {
  const patch = JSON.parse(readFileSync(new URL('../data/v231-vrm-evidence.json', import.meta.url), 'utf8'));
  for (const r of patch.records) assert.deepEqual(validateRecord(r), [], `${r.component_id} ${r.field_path}`);
  const evidence = patch.records.filter(r => r.field_path === 'specs.vrmEvidence');
  assert.equal(evidence.length, 4);
  for (const r of evidence) {
    if (r.new_value.status === 'verified') assert.equal(r.verification_status, 'verified');
    else assert.notEqual(r.verification_status, 'verified', '二手资料不标为已核实');
  }
  assert.ok(patch.records.every(r => r.op !== 'UPDATE' || /^https:\/\//.test(r.source_url)));
});

test('供电原文核对（v233 记录本身）：七彩虹按官网原文记为已核实；v233 当时未读到技嘉原文，这批记录不得把供电相数标为已核实（技嘉由 v234 另行核实）', () => {
  const patch = JSON.parse(readFileSync(new URL('../data/v233-vrm-manual-check.json', import.meta.url), 'utf8'));
  for (const r of patch.records.filter(r => r.verification_status === 'verified')) {
    assert.equal(r.source_type, 'manufacturer', `${r.field_path} 已核实必须来自厂商`);
    assert.match(r.source_url, /^https:\/\/(www\.colorful\.cn|download\.gigabyte\.com)\//);
  }
  const colorful = patch.records.find(r => r.component_id === 'zol-2143402' && r.field_path === 'specs.vrmEvidence');
  assert.equal(colorful.new_value.status, 'verified');
  const gigabyte = patch.records.filter(r => r.component_id.startsWith('buildcores-6efb715c'));
  assert.equal(gigabyte.find(r => r.field_path === 'specs.vrmEvidence').new_value.status, 'secondary');
  assert.ok(!gigabyte.some(r => ['specs.vrmLayout', 'specs.vrmVcoreStages', 'specs.vrmStageAmps'].includes(r.field_path) && r.verification_status === 'verified'));
  // 七彩虹 10 级 55A DrMOS：230W 也按厂商资料通过
  const r = vrmCheck({ maxPowerWatts: 230 }, { vrmLayout: '10+2+1', vrmVcoreStages: 10, vrmStageAmps: 55, vrmStageType: 'drmos', vrmEvidence: colorful.new_value });
  assert.equal(r.status, 'PASS');
});
