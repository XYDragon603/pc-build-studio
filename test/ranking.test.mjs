// 同预算排序（2.3.0）：候选裁剪按预算保留关键档位、游戏细分任务改变侧重、没有用满预算时说明原因。合成数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizePlans } from '../src/optimizer.mjs';
import { SCORING_PROFILES } from '../src/scoring-profiles.mjs';
import { validateWorkload, workloadProfile } from '../src/workloads.mjs';

let seq = 0;
const item = (category, yuan, name, specs, extra = {}) => ({ id: `${category.toLowerCase()}-${++seq}`, category, name, specs, estimatedPriceCents: yuan * 100, priceConfidence: 'high', productStatus: 'new', market: 'cn',
  summary: name, aliases: [], partNumbers: [], manufacturer: 'S', mpn: null, dataSource: 'zol', ...extra });
const perf = (g, b) => ({ performance: { gaming: { index: g }, blender: { score: b } } });
const fans = [{ position: 'front', count: 3, sizeMm: 120 }, { position: 'rear', count: 1, sizeMm: 120 }];
const gpu = (yuan, name, idx, extra = {}, flags) => item('GPU', yuan, name, { chipset: `GeForce ${name}`, capacityGB: 12, lengthMm: 280, heightMm: 120, slotWidth: 2, boardPowerWatts: 200, powerPins: { pin8: 2 }, ...extra }, { ...perf(idx, idx * 80), ...(flags ? { priceFlags: flags } : {}) });
function base() {
  return [
    item('CPU', 1200, 'CPU A', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 88, basePowerWatts: 65, packaging: '散片' }, perf(72, 300)),
    item('CPU', 2400, 'CPU B（游戏强）', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 120, basePowerWatts: 120, packaging: '散片' }, perf(100, 330)),
    item('MOTHERBOARD', 800, 'B650M', { socket: 'AM5', chipset: 'B650', memoryType: 'DDR5', formFactor: 'MICRO ATX', memorySlots: 4, maxMemoryGB: 192, m2Slots: 2, pcieGen: 4, videoOutputs: true, fanHeaders: 6 }),
    item('RAM', 600, '32G', { memoryType: 'DDR5', capacityGB: 32, modules: 2, speedMTs: 6000 }),
    item('SSD', 700, '2TB', { capacityGB: 2000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }),
    item('PSU', 600, '850W', { ratedWatts: 850, efficiency: '金牌', atxVersion: '3.1', rail12vAmps: 70, pcie8Count: 4, native12v2x6: true, connectorPowerRating: 600, psuFormFactor: 'ATX', psuLengthMm: 150, warrantyYears: 10, protections: ['OVP', 'OCP', 'OPP', 'SCP', 'OTP', 'UVP'] }),
    item('COOLER', 150, '6 热管', { sockets: ['AM5'], heightMm: 155, heatPipes: 6 }),
    item('CASE', 250, '机箱', { supportedBoardFormats: ['ATX', 'MICRO ATX'], maxGpuLengthMm: 380, maxCoolerHeightMm: 170, supportedPsuFormats: ['ATX'], expansionSlots: 7, fanMounts: fans, intakePositions: ['front'], exhaustPositions: ['rear'], maxPsuLengthMm: 200, frontIntake: 'mesh' }),
  ];
}

test('候选裁剪：前沿超过 20 张时先去掉远低于预算的旧卡，保留中高端关键档位', () => {
  seq = 0;
  const cheap = Array.from({ length: 22 }, (_, k) => gpu(500 + k * 60, `LEGACY ${k}`, 10 + k, {}, ['legacy']));
  const key = gpu(4700, 'RX KEY XT', 81);
  const items = [...base(), ...cheap, gpu(4200, 'RX MID', 75), key, gpu(8300, 'TOP 16PIN', 90, { boardPowerWatts: 360, powerPins: { pin16: 1 } })];
  const r = optimizePlans(items, { budgetCents: 1200000, scenarios: ['2k'], tierRatios: { balanced: 1 } });
  const kept = new Set(r.meta.candidateLog.filter(c => c.category === 'GPU' && c.retained).map(c => c.name));
  assert.ok(kept.has('RX KEY XT'), '中高端关键档位保留');
  assert.ok(kept.has('TOP 16PIN'), '最高一档始终保留');
  const dropped = r.meta.candidateLog.filter(c => c.category === 'GPU' && /search-width-(far-below-budget|legacy-below-budget)/.test(c.exclusion?.reason ?? ''));
  assert.ok(dropped.length > 0 && dropped.every(c => /LEGACY/.test(c.name)), '先去掉的是远低于预算的旧卡');
  assert.equal(r.plans[0].picks.find(x => x.slot === 'GPU').item.name, 'RX KEY XT', '1.2 万元 2K 选到关键档位');
});

test('游戏细分任务：2K 高刷电竞提高 CPU 权重，1080p 3A 大作提高显卡权重；不支持的任务报错', () => {
  const p2k = SCORING_PROFILES['2k'];
  const hr = workloadProfile(p2k, '2k', validateWorkload({ task: 'highRefresh2k' }, '2k'));
  assert.ok(hr.weights.cpu > p2k.weights.cpu && hr.weights.gpu < p2k.weights.gpu);
  const p1080 = SCORING_PROFILES['1080p'];
  const aaa = workloadProfile(p1080, '1080p', validateWorkload({ task: 'aaa1080p' }, '1080p'));
  assert.ok(aaa.weights.gpu > p1080.weights.gpu && aaa.weights.cpu < p1080.weights.cpu);
  assert.throws(() => validateWorkload({ task: 'rayTracing2k' }, '2k'), '没有数据支持的任务不提供');
  seq = 0;
  const items = [...base(), gpu(3000, 'GPU 60', 60), gpu(4200, 'GPU 75', 75)];
  const plain = optimizePlans(items, { budgetCents: 900000, scenarios: ['2k'], tierRatios: { balanced: 1 } }).plans[0];
  const esports = optimizePlans(items, { budgetCents: 900000, scenarios: ['2k'], tierRatios: { balanced: 1 }, workload: { task: 'highRefresh2k' } }).plans[0];
  const cpuIdx = p => p.picks.find(x => x.slot === 'CPU').item.performance.gaming.index;
  assert.ok(cpuIdx(esports) >= cpuIdx(plain), '高刷电竞不会选更弱的 CPU');
});

test('没有用满预算时说明原因：更强组合都需核实时写明是哪一项，并建议性能优先', () => {
  seq = 0;
  const items = [...base(), gpu(4200, 'SAFE 8PIN', 75), gpu(6500, 'BIG 16PIN', 80, { boardPowerWatts: 360, powerPins: { pin16: 1 }, heightMm: 140 })];
  const p = optimizePlans(items, { budgetCents: 1500000, scenarios: ['2k'], tierRatios: { balanced: 1 }, strategy: 'value' }).plans[0];
  assert.equal(p.picks.find(x => x.slot === 'GPU').item.name, 'SAFE 8PIN');
  assert.ok(p.budgetUse, '剩钱较多时有说明');
  assert.ok(p.budgetUse.ratio < 0.85);
  assert.match(p.budgetUse.reason, /16pin 供电线空间/);
  assert.match(p.budgetUse.suggestion, /预算内性能优先/);
  assert.ok(p.notes.some(n => /本档只用了目标预算/.test(n)));
  const perfPlan = optimizePlans(items, { budgetCents: 1500000, scenarios: ['2k'], tierRatios: { balanced: 1 }, strategy: 'performance' }).plans[0];
  assert.equal(perfPlan.picks.find(x => x.slot === 'GPU').item.name, 'BIG 16PIN', '性能优先会选更强的卡并标为需核实');
});
