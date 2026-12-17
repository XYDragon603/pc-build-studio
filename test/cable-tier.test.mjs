// 16pin 供电线空间按整卡功耗分级（2.3.0）：≥400W 缺少机箱数据时关键待核实；已知功耗且 <400W 按装机条件处理，不阻断推荐。
import test from 'node:test';
import assert from 'node:assert/strict';
import { CABLE_BLOCKING_WATTS, evaluateBuild, FAIL, gpuCableClearance } from '../src/compat-rules.mjs';

const card = watts => ({ heightMm: 140, boardPowerWatts: watts, powerPins: { pin16: 1 } });
const noData = { maxGpuLengthMm: 400, maxCoolerHeightMm: 170 };

test('300–400W（RTX 5070 Ti / 5080 一档）缺少机箱数据：需满足条件，写明装机要求', () => {
  for (const watts of [300, 360, 399]) {
    const r = gpuCableClearance(card(watts), noData);
    assert.equal(r.status, 'CONDITIONAL', `${watts}W`);
    assert.equal(r.critical, false);
    assert.match(r.detail, /插头插到底/);
    assert.match(r.detail, /90° 线或更宽的机箱/);
    assert.match(r.detail, /测量基准不同/, '仍说明散热限高不能当作供电线空间');
    assert.equal(r.evidence.type, 'assembly-condition');
  }
  const check = evaluateBuild({ GPU: { specs: card(360) }, CASE: { specs: noData } }).find(c => c.id === 'gpuCable');
  assert.equal(check.blocking, false);
});

test('≥400W（RTX 4090 D 425W、4090、5090）缺少机箱数据：仍为关键待核实并阻断', () => {
  assert.equal(CABLE_BLOCKING_WATTS, 400);
  for (const watts of [400, 425, 575]) {
    const r = gpuCableClearance(card(watts), noData);
    assert.equal(r.status, 'UNKNOWN', `${watts}W`);
    assert.equal(r.critical, true);
  }
  const check = evaluateBuild({ GPU: { specs: card(425) }, CASE: { specs: noData } }).find(c => c.id === 'gpuCable');
  assert.equal(check.blocking, true);
});

test('功耗未知时不放宽；有机箱数据时照常按余量判断', () => {
  assert.equal(gpuCableClearance({ heightMm: 140, powerPins: { pin16: 1 } }, noData).status, 'UNKNOWN');
  assert.equal(gpuCableClearance(card(360), { gpuCableClearanceMm: 160 }).status, FAIL, '空间不足仍为不兼容');
  const tight = gpuCableClearance(card(360), { gpuCableClearanceMm: 180 });
  assert.equal(tight.status, 'UNKNOWN'); assert.equal(tight.critical, false, '余量 5mm，360W 不阻断但需实测');
  assert.equal(gpuCableClearance(card(575), { gpuCableClearanceMm: 180 }).critical, true);
  assert.equal(gpuCableClearance(card(360), { gpuCableClearanceMm: 200 }).status, 'CONDITIONAL');
});
