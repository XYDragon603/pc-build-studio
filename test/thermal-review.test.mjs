// 散热与机箱匹配复核（2.3.0）：持续高负载、冷排空间不足、散热数据缺失三类场景，以及必需风扇计价。合成数据，不读用户目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBuild } from '../src/compat-rules.mjs';
import { accessoryCost } from '../src/accessories.mjs';
import { optimizePlans } from '../src/optimizer.mjs';

const fans = (front = 3, rear = 1, top = 0) => [{ position: 'front', count: front, sizeMm: 120 }, { position: 'rear', count: rear, sizeMm: 120 }, ...(top ? [{ position: 'top', count: top, sizeMm: 120 }] : [])];
const pcBase = extra => ({ supportedBoardFormats: ['ATX', 'MICRO ATX'], maxGpuLengthMm: 380, maxCoolerHeightMm: 170, supportedPsuFormats: ['ATX'], expansionSlots: 7, fanMounts: fans(), intakePositions: ['front'], exhaustPositions: ['rear'], maxPsuLengthMm: 200, ...extra });
const cpu = (w, extra = {}) => ({ name: `CPU ${w}W`, specs: { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: w, basePowerWatts: Math.min(w, 120), ...extra } });
const gpu = (w, extra = {}) => ({ name: `GPU ${w}W`, specs: { chipset: 'GeForce RTX', capacityGB: 16, lengthMm: 300, heightMm: 125, slotWidth: 3, boardPowerWatts: w, powerPins: { pin8: 2 }, ...extra } });
const board = { name: 'B650M', specs: { socket: 'AM5', chipset: 'B650', memoryType: 'DDR5', formFactor: 'MICRO ATX', memorySlots: 4, m2Slots: 2, fanHeaders: 6 } };
const psu = { name: '1000W', specs: { ratedWatts: 1000, efficiency: '金牌', atxVersion: '3.1', rail12vAmps: 83, pcie8Count: 4, psuFormFactor: 'ATX', psuLengthMm: 150 } };
const air = (extra = {}) => ({ name: '风冷', specs: { sockets: ['AM5'], heightMm: 155, ...extra } });
const vendor = (w, url = 'https://example.com/cooler') => ({ vendorCoolingWatts: w, coolingEvidence: { sourceUrl: url } });
const build = parts => evaluateBuild({ CPU: cpu(120), GPU: gpu(220), MOTHERBOARD: board, PSU: psu, CASE: { name: '机箱', specs: pcBase() }, COOLER: air({ heatPipes: 6 }), ...parts });
const check = (checks, id) => checks.find(c => c.id === id);

// ---------- 持续高负载 ----------
test('持续高负载：厂商标称只覆盖 ≤200W；250W CPU 无实测为关键待核实并给降功耗依据；162W 可用标称', () => {
  const hot = check(build({ CPU: cpu(250), COOLER: air(vendor(260)) }), 'cpuCooling');
  assert.equal(hot.status, 'UNKNOWN'); assert.equal(hot.blocking, true);
  assert.ok(hot.evidence.powerLimitOptionW > 0 && hot.evidence.powerLimitOptionW <= 200, '给出可由证据覆盖的降功耗上限');
  const ok = check(build({ CPU: cpu(162), COOLER: air(vendor(220)) }), 'cpuCooling');
  assert.equal(ok.status, 'CONDITIONAL');
  const measured = air({ thermalTests: [{ kind: 'measured', powerWatts: 260, cpu: 'X', cpuSocket: 'AM5', ambientC: 25, maxTempC: 85, tempLimitC: 100, durationMinutes: 30, sourceUrl: 'https://example.com/test' }] });
  assert.notEqual(check(build({ CPU: cpu(250), COOLER: measured }), 'cpuCooling').blocking, true, '有覆盖负载的实测才解除阻断');
});

test('机箱热负载分级：≤450W 工程判断，450–600W 关键条件项，>600W 无整机实测为关键待核实', () => {
  const mid = check(build({ CPU: cpu(120), GPU: gpu(250) }), 'caseAirflow');
  assert.equal(mid.status, 'CONDITIONAL');
  const high = check(build({ CPU: cpu(162), GPU: gpu(360) }), 'caseAirflow');
  assert.equal(high.status, 'CONDITIONAL'); assert.equal(high.critical, true);
  const crit = check(build({ CPU: cpu(162), GPU: gpu(575) }), 'caseAirflow');
  assert.equal(crit.status, 'UNKNOWN'); assert.equal(crit.blocking, true);
});

// ---------- 冷排空间不足 ----------
test('冷排空间不足：冷排超过机箱上限为冲突；前置冷排挤占显卡长度为冲突；厚度未知不能确认', () => {
  const aio = (size, thick) => ({ name: `${size} 水冷`, specs: { sockets: ['AM5'], radiatorSizeMm: size, ...(thick ? { radiatorThicknessMm: thick } : {}) } });
  const tooBig = build({ COOLER: aio(360, 27), CASE: { name: '机箱', specs: pcBase({ maxRadiatorMm: 240, radiatorPositions: [{ position: 'top', sizesMm: [240] }] }) } });
  assert.equal(check(tooBig, 'radiator').status, 'FAIL');
  const frontOnly = { name: '机箱', specs: pcBase({ maxRadiatorMm: 360, maxGpuLengthMm: 340, radiatorPositions: [{ position: 'front', sizesMm: [240, 360] }] }) };
  const squeezed = build({ COOLER: aio(360, 30), GPU: gpu(250, { lengthMm: 320 }), CASE: frontOnly });
  assert.equal(check(squeezed, 'radiatorLayout').status, 'FAIL', '340 − (30 + 25) = 285mm < 显卡 320mm');
  const unknownThick = build({ COOLER: aio(360), GPU: gpu(250, { lengthMm: 320 }), CASE: frontOnly });
  assert.equal(check(unknownThick, 'radiatorLayout').status, 'UNKNOWN');
  assert.equal(check(build({ COOLER: aio(360, 27), CASE: { name: '机箱', specs: pcBase({ maxRadiatorMm: 360 }) } }), 'radiatorLayout').status, 'UNKNOWN', '没有冷排位置数据');
});

// ---------- 散热数据缺失 ----------
test('散热数据缺失：散热器没有热管 / 冷排 / 标称为关键待核实；机箱没有风扇位数据时高负载不判通过', () => {
  const bare = check(build({ CPU: cpu(120), COOLER: air() }), 'cpuCooling');
  assert.equal(bare.status, 'UNKNOWN'); assert.equal(bare.blocking, true);
  assert.equal(bare.evidence.level, 'none');
  const noMounts = check(build({ CPU: cpu(162), GPU: gpu(360), CASE: { name: '机箱', specs: pcBase({ fanMounts: undefined, intakePositions: undefined, exhaustPositions: undefined }) } }), 'caseAirflow');
  assert.equal(noMounts.status, 'UNKNOWN');
  assert.notEqual(check(build({ CPU: cpu(120), COOLER: air({ heightMm: 155 }) }), 'coolerHeight').status, 'FAIL', '塔高只用于安装检查');
});

// ---------- 必需风扇计价 ----------
test('必需风扇：按热负载计数，扣除预装风扇，计入完整总价并标为估算；预装数量未知按全部另购', () => {
  const unknown = accessoryCost({ cpuW: 162, gpuW: 360, pc: pcBase() });
  const fanItem = unknown.required.find(r => /风扇/.test(r.name));
  assert.ok(fanItem && fanItem.quantity >= 3, '高负载至少 3 进 1 出');
  assert.equal(fanItem.priceSource, 'estimate');
  assert.ok(unknown.requiredCents > 0 && unknown.rangeCents[1] >= unknown.rangeCents[0]);
  const included = accessoryCost({ cpuW: 162, gpuW: 360, pc: pcBase({ includedFans: 3 }) });
  const incFan = included.required.find(r => /风扇/.test(r.name));
  assert.ok(!incFan || incFan.quantity < fanItem.quantity, '预装风扇已扣除');
  const userPriced = accessoryCost({ cpuW: 162, gpuW: 360, pc: pcBase(), pricing: { fanUnitCents: 2500 } });
  assert.equal(userPriced.required.find(r => /风扇/.test(r.name)).priceSource, 'user');
});

test('完整方案：高负载推荐的总价包含必需风扇，附件为估算时不标为无条件满足预算', () => {
  let n = 0;
  const item = (category, yuan, name, specs, extra = {}) => ({ id: `${category}-${++n}`, category, name, specs, estimatedPriceCents: yuan * 100, priceConfidence: 'high', productStatus: 'new', market: 'cn', summary: name, aliases: [], partNumbers: [], manufacturer: 'S', mpn: null, dataSource: 'zol', ...extra });
  const items = [
    item('CPU', 1500, 'CPU', cpu(162).specs, { performance: { gaming: { index: 90 }, blender: { score: 300 } } }),
    item('GPU', 5000, 'GPU', gpu(360, { powerPins: { pin8: 3 } }).specs, { performance: { gaming: { index: 85 }, blender: { score: 7000 } } }),
    item('MOTHERBOARD', 900, 'B650M', board.specs), item('RAM', 600, '32G', { memoryType: 'DDR5', capacityGB: 32, modules: 2, speedMTs: 6000 }),
    item('SSD', 500, '1TB', { capacityGB: 1000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }), item('PSU', 700, '1000W', { ...psu.specs, warrantyYears: 10, protections: ['OVP', 'OCP', 'OPP', 'SCP', 'OTP', 'UVP'] }),
    item('COOLER', 150, '6 热管', { sockets: ['AM5'], heightMm: 155, heatPipes: 6, ...vendor(220) }), item('CASE', 250, '机箱', pcBase({ frontIntake: 'mesh' })),
  ];
  const p = optimizePlans(items, { budgetCents: 1200000, scenarios: ['2k'], tierRatios: { balanced: 1 } }).plans[0];
  assert.ok(!p.infeasible);
  const fanCost = p.additionalCosts.filter(c => /风扇/.test(c.name)).reduce((s, c) => s + c.priceCents, 0);
  assert.ok(fanCost > 0, '必需风扇已计价');
  assert.equal(p.totalCents, p.picks.reduce((s, x) => s + x.item.estimatedPriceCents, 0) + p.additionalCosts.reduce((s, c) => s + c.priceCents, 0));
  assert.notEqual(p.assessment.budget, 'met', '附件为估算价时不标为无条件满足预算');
});

// ---------- 未选原因：目录层面的数据缺口 ----------
test('阻断项若是目录层面的数据缺口，说明换同类配件也无法消除（散热实测、16pin 线空间、整机温度）', async () => {
  const { gapNote } = await import('../src/pairing.mjs');
  const alt = { cpu: { specs: { maxPowerWatts: 250 } } };
  assert.match(gapNote('cpuCooling', alt, { coolers: 135, measuredCoolerMaxW: 0 }), /135 款散热器没有覆盖 250W 的实测.*降功耗/);
  assert.equal(gapNote('cpuCooling', alt, { coolers: 135, measuredCoolerMaxW: 260 }), '', '有覆盖的实测时不是数据缺口');
  assert.match(gapNote('gpuCable', alt, { cases: 230, casesWithCableData: 0 }), /230 款机箱都没有公布 16pin 供电线空间/);
  assert.equal(gapNote('gpuCable', alt, { cases: 230, casesWithCableData: 3 }), '');
  assert.equal(gapNote('gpuCable', alt, null), '');
});

test('方案自身的 CPU 散热阻断：说明目录没有覆盖实测，并给出降功耗方案', () => {
  let n = 0;
  const item = (category, yuan, name, specs, extra = {}) => ({ id: `${category}-${++n}`, category, name, specs, estimatedPriceCents: yuan * 100, priceConfidence: 'high', productStatus: 'new', market: 'cn', summary: name, aliases: [], partNumbers: [], manufacturer: 'S', mpn: null, dataSource: 'zol', ...extra });
  const items = [
    item('CPU', 2500, '250W CPU', cpu(250, { socket: 'AM5' }).specs, { performance: { gaming: { index: 95 }, blender: { score: 600 } } }),
    item('GPU', 3000, 'GPU', gpu(200).specs, { performance: { gaming: { index: 60 }, blender: { score: 5000 } } }),
    item('MOTHERBOARD', 900, 'B650M', board.specs), item('RAM', 1300, '64G', { memoryType: 'DDR5', capacityGB: 64, modules: 2, speedMTs: 6000 }),
    item('SSD', 900, '2TB', { capacityGB: 2000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }), item('PSU', 700, '1000W', { ...psu.specs, warrantyYears: 10, protections: ['OVP', 'OCP', 'OPP', 'SCP', 'OTP', 'UVP'] }),
    item('COOLER', 200, '标称 260W', { sockets: ['AM5'], heightMm: 158, heatPipes: 7, ...vendor(260) }), item('CASE', 300, '机箱', pcBase({ frontIntake: 'mesh' })),
  ];
  const p = optimizePlans(items, { budgetCents: 1200000, scenarios: ['creator'], tierRatios: { plus: 1 } }).plans[0];
  assert.ok(p.assessment.blockingChecks.includes('cpuCooling'));
  const gap = p.riskSearch.structural?.find(s => s.check === 'cpuCooling');
  assert.ok(gap, '说明是散热实测缺口'); assert.match(gap.detail, /降功耗/);
  assert.ok(p.powerLimitOption?.targetW <= 200);
});
