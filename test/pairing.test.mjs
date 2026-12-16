// CPU 与显卡搭配评估（2.3.0）：用途侧重、搭配是否均衡、同预算换件收益、跑分依据标注。合成数据，不读用户目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizePlans } from '../src/optimizer.mjs';
import { assessPairing, balanceStatus, evidenceFor, useCaseEmphasis } from '../src/pairing.mjs';
import { SCORING_PROFILES } from '../src/scoring-profiles.mjs';

let seq = 0;
const item = (category, yuan, name, specs, extra = {}) => ({ id: `${category.toLowerCase()}-${++seq}`, category, name, specs, estimatedPriceCents: yuan * 100, priceConfidence: 'high', productStatus: 'new', market: 'cn',
  summary: name, aliases: [], partNumbers: [], manufacturer: 'Synthetic', mpn: null, dataSource: 'zol', sourceUrl: `https://example.com/${seq}`, ...extra });
const perf = (gaming, blender) => ({ performance: { ...(gaming != null ? { gaming: { index: gaming, label: null } } : {}), ...(blender != null ? { blender: { score: blender } } : {}) } });
const fans = [{ position: 'front', count: 3, sizeMm: 120 }, { position: 'rear', count: 1, sizeMm: 120 }];
const psu = (yuan, watts) => item('PSU', yuan, `${watts}W 金牌`, { ratedWatts: watts, efficiency: '金牌', atxVersion: '3.1', rail12vAmps: watts / 12, pcie8Count: 4, native12v2x6: true, connectorPowerRating: 600, psuFormFactor: 'ATX', psuLengthMm: 150, warrantyYears: 10, protections: ['OVP', 'OCP', 'OPP', 'SCP', 'OTP', 'UVP'] });

/** 两颗 CPU × 两张显卡：同预算可以“强 CPU + 弱显卡”或“弱 CPU + 强显卡” */
function catalog({ fastGpuIndex = 80 } = {}) {
  seq = 0;
  return [
    item('CPU', 900, '6 核入门', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 88, basePowerWatts: 65, packaging: '散片' }, perf(62, 250)),
    item('CPU', 2600, '8 核 X3D', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 120, basePowerWatts: 120, packaging: '散片' }, perf(95, 330)),
    item('GPU', 2400, '中端显卡 12G', { chipset: 'GeForce RTX 5060 Ti', capacityGB: 12, lengthMm: 250, heightMm: 120, slotWidth: 2, boardPowerWatts: 180, powerPins: { pin8: 1 } }, perf(50, 3600)),
    item('GPU', 4200, '高端显卡 16G', { chipset: 'GeForce RTX 5070 Ti', capacityGB: 16, lengthMm: 300, heightMm: 125, slotWidth: 3, boardPowerWatts: 300, powerPins: { pin8: 2 } }, perf(fastGpuIndex, 6500)),
    item('MOTHERBOARD', 800, 'B650M', { socket: 'AM5', chipset: 'B650', memoryType: 'DDR5', formFactor: 'MICRO ATX', memorySlots: 4, maxMemoryGB: 192, m2Slots: 2, pcieGen: 4, videoOutputs: true, fanHeaders: 6 }),
    item('RAM', 600, 'DDR5 32GB', { memoryType: 'DDR5', capacityGB: 32, modules: 2, speedMTs: 6000 }),
    item('RAM', 1300, 'DDR5 64GB', { memoryType: 'DDR5', capacityGB: 64, modules: 2, speedMTs: 6000 }),
    item('SSD', 500, 'NVMe 1TB', { capacityGB: 1000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }),
    item('SSD', 900, 'NVMe 2TB', { capacityGB: 2000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }),
    psu(500, 850),
    item('COOLER', 150, '6 热管', { sockets: ['AM5'], heightMm: 155, heatPipes: 6 }),
    item('CASE', 250, '机箱', { supportedBoardFormats: ['ATX', 'MICRO ATX'], maxGpuLengthMm: 380, maxCoolerHeightMm: 170, supportedPsuFormats: ['ATX'], expansionSlots: 7, fanMounts: fans, intakePositions: ['front'], exhaustPositions: ['rear'], maxPsuLengthMm: 200, frontIntake: 'mesh' }),
  ];
}
const run = (yuan, scenario, items = catalog()) => optimizePlans(items, { budgetCents: yuan * 100, scenarios: [scenario], tierRatios: { balanced: 1 }, maxOverPercent: 0 }).plans[0];

test('用途侧重：1080p 偏 CPU、2K 偏显卡、剪辑偏 CPU 多核', () => {
  assert.equal(useCaseEmphasis('2k').lean, 'gpu');
  assert.ok(useCaseEmphasis('1080p').cpuWeight > useCaseEmphasis('2k').cpuWeight);
  assert.equal(useCaseEmphasis('creator').lean, 'cpu');
});

test('搭配是否均衡：CPU 偏弱 / 均衡 / 偏强；1080p 偏强是有意的', () => {
  const cpu = idx => ({ performance: { gaming: { index: idx } } });
  const gpu = { performance: { gaming: { index: 80 } } }; // 建议 CPU ≥ 40 + 0.4 × 80 = 72
  assert.equal(balanceStatus(SCORING_PROFILES['2k'], cpu(55), gpu).status, 'cpu-limited');
  assert.equal(balanceStatus(SCORING_PROFILES['2k'], cpu(74), gpu).status, 'matched');
  assert.match(balanceStatus(SCORING_PROFILES['2k'], cpu(100), gpu).detail, /挪给显卡/);
  assert.match(balanceStatus(SCORING_PROFILES['1080p'], cpu(100), gpu, '1080p').detail, /偏重 CPU 是有意的/);
  assert.equal(balanceStatus(SCORING_PROFILES['2k'], { performance: {} }, gpu).status, 'unknown');
  assert.equal(balanceStatus(SCORING_PROFILES.creator, cpu(80), gpu), null, '剪辑不按游戏指数判断');
});

test('推荐方案带搭配评估：当前组合与选择一致，同预算的两个取舍方向都有量化收益，不改变选择', () => {
  const plan = run(9000, '2k');
  assert.ok(!plan.infeasible);
  const p = plan.pairing;
  assert.ok(p, '有搭配评估');
  const pick = slot => plan.picks.find(x => x.slot === slot).item.name;
  assert.deepEqual([p.current.cpu, p.current.gpu], [pick('CPU'), pick('GPU')]);
  assert.ok(p.pairsCompared >= 2);
  for (const a of p.alternatives) {
    assert.ok(Number.isFinite(a.deltaCents) && a.why && a.summary);
    if (a.id === 'cpu-up-gpu-down') assert.ok(a.cpuChangePercent > 0 && a.gpuChangePercent < 0);
    if (a.id === 'gpu-up-cpu-down') assert.ok(a.gpuChangePercent > 0 && a.cpuChangePercent < 0);
  }
  assert.ok(p.alternatives.some(a => ['cpu-up-gpu-down', 'gpu-up-cpu-down'].includes(a.id)), '至少一个预算挪动方向');
  assert.ok(plan.notes.some(n => /CPU 与显卡搭配/.test(n)));
  // 2K 用途：选中的应是显卡更强的一侧（换成强 CPU + 弱显卡核心性能更低）
  const toCpu = p.alternatives.find(a => a.id === 'cpu-up-gpu-down');
  if (toCpu) assert.ok(toCpu.coreChangePercent < 0);
});

test('依据标注：游戏用途 CPU / 显卡指数非同条件；剪辑为 Blender 代理；缺少跑分明确列出', () => {
  const plan2k = run(9000, '2k');
  assert.equal(plan2k.pairing.evidence.sameCondition, false);
  assert.ok(plan2k.pairing.evidence.notes.some(n => /缺少同条件跑分/.test(n) && /1080p/.test(n) && /2K/.test(n)));
  const creator = run(9000, 'creator');
  if (creator.pairing) assert.match(creator.pairing.evidence.cpuBasis, /Blender/);
  const noIndex = { cpu: { performance: { blender: { score: 300 } } }, gpu: { performance: { blender: { score: 3000 } } } };
  const ev = evidenceFor(SCORING_PROFILES['2k'], noIndex);
  assert.deepEqual(ev.missing, ['CPU 游戏指数', '显卡游戏指数']);
  assert.match(ev.notes[0], /无法量化/);
});

test('换件会新增关键待核实项时，未选原因优先说明安全风险', () => {
  const best = { cpu: { id: 'c1', name: 'A', performance: { gaming: { index: 70 } } }, gpu: { id: 'g1', name: 'G1', performance: { gaming: { index: 60 } } }, total: 800000, core: { value: 2 }, score: { total: 60 }, risk: { blockingChecks: [] } };
  const alt = { ...best, gpu: { id: 'g2', name: 'G2', performance: { gaming: { index: 75 } } }, total: 900000, core: { value: 2.1 }, score: { total: 59 }, risk: { blockingChecks: ['gpuCable'] } };
  const r = assessPairing({ best, pool: [best, alt], profile: SCORING_PROFILES['2k'], key: '2k', objective: b => b.score.total - b.total / 100000 });
  const a = r.alternatives.find(x => x.id === 'gpu-up-same-cpu');
  assert.ok(a); assert.deepEqual(a.newBlockingChecks, ['gpuCable']); assert.match(a.why, /新增关键待核实项/);
});

test('核显方案与办公用途没有搭配评估', () => {
  assert.equal(assessPairing({ best: { cpu: {}, gpu: null, igpu: true }, pool: [], profile: SCORING_PROFILES.office, key: 'office', objective: () => 0 }), null);
});
