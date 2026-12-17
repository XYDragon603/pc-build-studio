import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPerformance } from '../src/performance.mjs';
import { vrmProfile } from '../src/hardware-specs.mjs';
import { capacityCovers, coolingCapacity, coolingEvidenceBreakdown } from '../src/thermal-evidence.mjs';

const {records} = JSON.parse(readFileSync(new URL('../data/v234-board-cooler.json',import.meta.url),'utf8'));
const specs = category => Object.fromEntries(records.filter(r => r.category === category)
  .map(r => [r.field_path.slice(6), r.new_value]));

test('技嘉 WIFI6E ICE 核心供电为 6 相并联 12 级，60A 不套用核显电流', () => {
  const profile = vrmProfile(specs('MOTHERBOARD'));
  assert.equal(profile.status,'verified');
  assert.equal(profile.controllerPhases,6);
  assert.equal(profile.stages,12);
  assert.equal(profile.amps,60);
  assert.equal(profile.type,'drmos');
});

test('玄冰400 晴雪的 78W 实测单列，162W 仍用标称，250W 仍无覆盖', () => {
  const cooler = { ...specs('COOLER'),vendorCoolingWatts:220,coolingEvidence:{sourceUrl:'https://cn.deepcool.com/'} };
  assert.equal(coolingCapacity(cooler,{requiredWatts:78}).level,'measured');
  const evidence = coolingEvidenceBreakdown(cooler,{requiredWatts:162});
  assert.equal(evidence.testedPowerW,78);
  assert.equal(evidence.testedTempC,58);
  assert.equal(evidence.level,'vendor_rating');
  assert.ok(!capacityCovers(coolingCapacity(cooler,{requiredWatts:250}),250));
  assert.notEqual(coolingCapacity(cooler,{requiredWatts:78,quiet:true}).level,'measured');
});

test('RX 9070 XT 参考样卡按芯片和容量匹配，不混入游戏组', () => {
  const {attach} = loadPerformance(null);
  const gpu = (chipset,capacityGB) => attach({category:'GPU',name:chipset,specs:{chipset,capacityGB}}).performance;
  const xt = gpu('RX 9070 XT',16);
  assert.equal(xt.referenceTest.boostMHz,2970);
  assert.equal(xt.referenceTest.scores['3DMark Speed Way'],6267);
  assert.ok(!xt.benchmarks.some(g => g.sourceUrl === xt.referenceTest.sourceUrl));
  assert.equal(gpu('RX 9070',16)?.referenceTest,undefined);
  assert.equal(gpu('RX 9070 XT',8)?.referenceTest,undefined);
});
