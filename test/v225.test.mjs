// 2.2.5 业务修复与数据一致性：运行时版本与目录刷新、价格证据治理、统一兼容性结果、内存频率语义、无效规格撤销、
// 风险驱动整机比较与 CPU 价值守卫、版本化备份与完整往返。全部使用合成数据与临时目录，不读写用户运行目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createApiServer } from '../src/api.mjs';
import { calculateBuild, normalizeBuild } from '../src/builds.mjs';
import { legacyConsistent } from '../src/compatibility-result.mjs';
import { applyPatch, loadOverlay, overlayView, validateRecord } from '../src/data-patches.mjs';
import { invalidateSpecs } from '../src/catalog.mjs';
import { boardMemoryProfile, memorySpeedCheck } from '../src/hardware-specs.mjs';
import { optimizePlans } from '../src/optimizer.mjs';
import { flagPriceAnomalies, priceEvidence } from '../src/price-evidence.mjs';
import { applyPriceMode } from '../src/prices.mjs';
import { APP_VERSION, BACKUP_FORMAT, COMPATIBILITY_VERSION, gitInfo } from '../src/version.mjs';

const tmp = prefix => mkdtempSync(join(tmpdir(), prefix));
async function listen(t, options) {
  const server = createApiServer({ provider: { apiKey: '' }, onError: () => {}, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return async (path, method = 'GET', body, raw = false) => {
    const response = await fetch(base + path, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  };
}

let seq = 0;
const item = (category, yuan, name, specs, extra = {}) => ({ id: `${category.toLowerCase()}-${++seq}`, category, name, specs, estimatedPriceCents: yuan * 100, priceConfidence: 'high', productStatus: 'new', market: 'cn',
  summary: name, aliases: [], partNumbers: [], manufacturer: 'Synthetic', mpn: null, dataSource: 'zol', sourceUrl: `https://example.com/${category.toLowerCase()}/${seq}`, ...extra });
const perf = (gaming, blender) => ({ performance: { gaming: { index: gaming }, blender: { score: blender } } });
const fans = [{ position: 'front', count: 3, sizeMm: 120 }, { position: 'rear', count: 1, sizeMm: 120 }];
const caseSpecs = extra => ({ supportedBoardFormats: ['ATX', 'MICRO ATX'], maxGpuLengthMm: 400, maxCoolerHeightMm: 170, supportedPsuFormats: ['ATX'], expansionSlots: 7, fanMounts: fans, intakePositions: ['front'], exhaustPositions: ['rear'], maxPsuLengthMm: 200, ...extra });
const psu = (yuan, name, extra = {}) => item('PSU', yuan, name, { ratedWatts: 1200, efficiency: '金牌', atxVersion: '3.1', rail12vAmps: 100, pcie8Count: 4, native12v2x6: true, connectorPowerRating: 600, psuFormFactor: 'ATX', psuLengthMm: 150, warrantyYears: 10, protections: ['OVP', 'OCP', 'OPP', 'SCP', 'OTP', 'UVP'], ...extra });
const pick = (p, slot) => p.picks.find(x => x.slot === slot)?.item;

/** 高端 AI 合成目录：600W 显卡（任何 CPU 组合都 >600W 热负载）、机箱都不公布 16pin 供电线空间；两颗 CPU 对 AI 核心性能差别很小 */
function highEndCatalog() {
  seq = 0;
  return [
    item('CPU', 1500, 'CPU 8 核（AI 足够）', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 88, basePowerWatts: 65, packaging: '散片' }, perf(55, 410)),
    item('CPU', 3000, 'CPU 16 核 X3D（AI 收益很小）', { socket: 'AM5', memoryType: 'DDR5', maxPowerWatts: 162, basePowerWatts: 120, packaging: '散片' }, perf(100, 540)),
    item('GPU', 18000, 'RTX 5090 D 32G', { chipset: 'GeForce RTX 5090 D', capacityGB: 32, lengthMm: 340, heightMm: 148, slotWidth: 4, boardPowerWatts: 600, powerPins: { pin16: 1 } }, perf(130, 13000)),
    item('MOTHERBOARD', 900, 'B850M', { socket: 'AM5', chipset: 'B850', memoryType: 'DDR5', formFactor: 'MICRO ATX', memorySlots: 4, maxMemoryGB: 192, m2Slots: 2, pcieGen: 5, videoOutputs: true, fanHeaders: 6 }),
    item('RAM', 1300, 'DDR5 64GB', { memoryType: 'DDR5', capacityGB: 64, modules: 2, speedMTs: 6000 }),
    item('SSD', 2300, 'NVMe 4TB', { capacityGB: 4000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }),
    psu(900, '1200W 12V-2x6 600W 线'),
    item('COOLER', 99, '单塔 4 热管', { sockets: ['AM5'], heightMm: 155, heatPipes: 4 }),
    item('COOLER', 450, '360 水冷', { sockets: ['AM5'], radiatorSizeMm: 360, radiatorThicknessMm: 27 }),
    item('CASE', 190, '机箱 A', caseSpecs({})),
    item('CASE', 400, '机箱 B（网孔）', caseSpecs({ frontIntake: 'mesh', maxRadiatorMm: 360, radiatorPositions: [{ position: 'top', sizesMm: [240, 360] }] })),
  ];
}

// ---------- 1 运行时版本与目录刷新 ----------
test('01 运行时报告实际版本、Git 提交、目录快照；数据文件更新后自动重新读取（不需要重启）', async t => {
  const catalogDirectory = tmp('pc225-cat-');
  const directory = tmp('pc225-store-');
  const staticDir = join(tmp('pc225-web-'), 'dist');
  mkdirSync(staticDir); writeFileSync(join(staticDir, 'index.html'), '<script src="/assets/index-abc.js"></script>');
  t.after(() => { rmSync(catalogDirectory, { recursive: true, force: true }); rmSync(directory, { recursive: true, force: true }); });
  const ssd = id => ({ id, category: 'SSD', name: id, manufacturer: 'X', mpn: id, partNumbers: [], summary: '', aliases: [], specs: { capacityGB: 1000, interface: 'M.2 PCIe 4.0 x4' }, sourceUrl: 'https://example.com/' + id });
  writeFileSync(join(catalogDirectory, 'buildcores-catalog.json'), JSON.stringify({ attribution: null, items: [ssd('buildcores-a')] }));
  const request = await listen(t, { directory, catalogDirectory, staticDir });
  const first = (await request('/health')).data.runtime;
  assert.equal(first.appVersion, APP_VERSION);
  assert.equal(first.compatibilityVersion, COMPATIBILITY_VERSION);
  assert.equal(first.backupFormat, BACKUP_FORMAT);
  assert.equal(first.git?.commit ?? null, gitInfo()?.commit ?? null, '报告的是本代码所在仓库的实际提交');
  assert.match(first.catalog.snapshotId, /^[0-9a-f]{16}$/);
  assert.ok(first.catalog.files.find(f => f.name === 'buildcores-catalog').sha256);
  assert.ok(first.catalog.files.some(f => f.name === 'hardware-patches'), '快照包含补丁覆盖层');
  assert.deepEqual(first.web.assets, ['/assets/index-abc.js']);
  // 目录文件更新（新增一个配件）：下一次请求自动重建目录，快照 ID 与条目数随之变化
  writeFileSync(join(catalogDirectory, 'buildcores-catalog.json'), JSON.stringify({ attribution: null, items: [ssd('buildcores-a'), ssd('buildcores-b')] }));
  const later = new Date(Date.now() + 5000); utimesSync(join(catalogDirectory, 'buildcores-catalog.json'), later, later);
  const second = (await request('/health')).data.runtime;
  assert.equal(second.catalog.itemCount, first.catalog.itemCount + 1);
  assert.notEqual(second.catalog.snapshotId, first.catalog.snapshotId);
  assert.equal(second.catalog.reloads, 1);
  assert.ok((await request('/catalog/buildcores-b')).status === 200, '新数据立即可查');
  // 推荐结果带运行时版本与目录快照
  const plans = (await request('/plans', 'POST', { budgetCents: 500000, scenarios: ['office'] })).data;
  assert.equal(plans.meta.runtime.catalogSnapshotId, second.catalog.snapshotId);
  assert.equal(plans.meta.runtime.appVersion, APP_VERSION);
  assert.equal(plans.meta.scheduler.status, 'miss');
  const repeat = await request('/plans', 'POST', { budgetCents: 500000, scenarios: ['office'] });
  assert.equal(repeat.data.meta.scheduler.status, 'hit');
  const changed = await request('/plans', 'POST', { budgetCents: 510000, scenarios: ['office'] });
  assert.equal(changed.data.meta.scheduler.status, 'miss');
});

// ---------- 2–4 价格证据 ----------
function boards() {
  seq = 0;
  const b = (yuan, name, brand, extra = {}) => item('MOTHERBOARD', yuan, name, { socket: 'LGA1851', chipset: 'Z890', memoryType: 'DDR5', formFactor: 'ATX', memorySlots: 4, m2Slots: 4, pcieGen: 5, vrmPhases: 16, ...extra },
    { manufacturer: brand, estimateBasis: 'reference', referencePriceCents: yuan * 100, sourceUrl: `https://www.${brand.toLowerCase()}.com/spec/${seq}`, zolUrl: `https://detail.zol.com.cn/${seq}/param.shtml`, priceObservedAt: '2026-11-29T05:00:00.000Z' });
  return [
    b(999, 'Flagship HERO Z890', 'ASUS', { vrmPhases: 22, m2Slots: 6 }),
    b(2299, 'Mainstream Z890-PLUS', 'ASUS'),
    b(2049, 'Entry Z890-P', 'ASUS', { vrmPhases: 14, m2Slots: 3 }),
    b(2799, 'Gaming Z890-H', 'ASUS', { vrmPhases: 18 }),
    b(2099, 'Z890 UD', 'GIGABYTE', { vrmPhases: 16 }),
    b(1649, 'Budget Z890 (legit cheap, fewer features)', 'MSI', { vrmPhases: 12, m2Slots: 2 }),
  ];
}

test('02 异常价格隔离：同芯片组中位数与同品牌规格序列两个信号同时成立才判为可疑；保留原始参考价；推荐重新搜索其他主板', () => {
  const flagged = flagPriceAnomalies(boards());
  const suspects = flagged.filter(i => i.priceAnomaly);
  assert.deepEqual(suspects.map(i => i.name), ['Flagship HERO Z890'], '只隔离旗舰低价；便宜但规格更低的入门板不标记');
  const hero = suspects[0];
  assert.equal(hero.possiblyStale, true);
  assert.equal(hero.referencePriceCents, 99900, '原始参考价保留');
  assert.equal(hero.estimatedPriceCents, 99900, '不虚构替代价格');
  assert.equal(hero.priceAnomaly.brandReference.name, 'Mainstream Z890-PLUS');
  assert.equal(priceEvidence(hero).level, 'suspect');
  // 推荐入口（与 api.forPlans 同一规则）：可疑价格不进入候选，引擎选到其他主板
  seq = 100;
  const rest = [
    item('CPU', 2000, 'Ultra 5', { socket: 'LGA1851', memoryType: 'DDR5', maxPowerWatts: 159, basePowerWatts: 125, packaging: '散片' }, perf(80, 300)),
    item('RAM', 600, 'DDR5 32GB', { memoryType: 'DDR5', capacityGB: 32, modules: 2, speedMTs: 6000 }),
    item('SSD', 500, 'NVMe 1TB', { capacityGB: 1000, interface: 'M.2 PCIe 4.0 x4', nand: 'TLC' }),
    item('GPU', 3000, 'RTX 5060 Ti', { chipset: 'GeForce RTX 5060 Ti', capacityGB: 16, lengthMm: 250, heightMm: 120, slotWidth: 2, boardPowerWatts: 180, powerPins: { pin8: 1 } }, perf(52, 3600)),
    psu(600, '850W', { ratedWatts: 850, rail12vAmps: 70 }),
    item('COOLER', 150, '6 热管', { sockets: ['LGA1851'], heightMm: 155, heatPipes: 6 }),
    item('CASE', 250, '机箱', caseSpecs({})),
  ];
  const usable = [...flagged, ...rest].filter(i => !i.possiblyStale);
  const plan = optimizePlans(usable, { budgetCents: 1000000, scenarios: ['2k'], tierRatios: { balanced: 1 } }).plans[0];
  assert.ok(!plan.infeasible);
  assert.notEqual(pick(plan, 'MOTHERBOARD').name, 'Flagship HERO Z890');
});

test('03 规格页 URL 不能充当已验证报价来源；参考价的价格来源是 ZOL 页面而不是规格页', () => {
  const [hero] = boards();
  const ref = priceEvidence({ ...hero, possiblyStale: false });
  assert.equal(ref.level, 'reference');
  assert.equal(ref.specSourceUrl, hero.sourceUrl);
  assert.equal(ref.priceSourceUrl, hero.zolUrl);
  assert.notEqual(ref.priceSourceUrl, ref.specSourceUrl);
  const record = { componentId: hero.id, priceCents: 459900, shippingCents: 0, priceType: 'verified', quotedAt: '2026-11-30T00:00:00.000Z', observedAt: '2026-11-30T00:00:00.000Z', condition: 'new', stockStatus: 'in_stock', confidence: 'high' };
  const specAsQuote = applyPriceMode([hero], [{ ...record, sourceUrl: hero.sourceUrl }], { mode: 'manual' })[0];
  assert.equal(specAsQuote.priceEvidence.level, 'user_quote', '链接是规格页：不能是已核实报价');
  assert.equal(specAsQuote.priceEvidence.priceSourceUrl, null);
  assert.ok(specAsQuote.priceEvidence.notes.some(n => /规格页/.test(n)));
  const vendorSpec = applyPriceMode([hero], [{ ...record, sourceUrl: 'https://rog.asus.com/motherboards/x/spec/' }], { mode: 'manual' })[0];
  assert.equal(vendorSpec.priceEvidence.level, 'user_quote', '厂商官网规格页同样不是报价');
  const retail = applyPriceMode([hero], [{ ...record, sourceUrl: 'https://item.jd.com/100012345678.html' }], { mode: 'manual' })[0];
  assert.equal(retail.priceEvidence.level, 'verified_quote');
  assert.equal(retail.priceEvidence.quotedAt, record.quotedAt);
  assert.equal(retail.priceEvidence.suspect, false, '用户自己的报价不沿用目录参考价的异常标记');
});

test('04 只更新价格观察时间不改变证据等级与异常判断', () => {
  const base = boards();
  const later = base.map(i => ({ ...i, priceObservedAt: '2026-12-01T09:00:00.000Z' }));
  const a = flagPriceAnomalies(base); const b = flagPriceAnomalies(later);
  assert.deepEqual(a.map(i => [i.id, i.possiblyStale ?? false]), b.map(i => [i.id, i.possiblyStale ?? false]));
  for (let i = 0; i < a.length; i++) {
    const ea = priceEvidence(a[i]); const eb = priceEvidence(b[i]);
    assert.equal(ea.level, eb.level);
    assert.notEqual(ea.observedAt, eb.observedAt);
    assert.equal(eb.quotedAt, null, '观察时间不是报价时间');
  }
});

// ---------- 5–6 统一兼容性结果 ----------
const slot = (id, part, locked = false) => ({ id, label: id, locked, part });
const part = (model, specs, extra = {}) => ({ model, priceCents: 10000, quantity: 1, priceSource: 'estimate', specs, ...extra });
function build16pin({ meta } = {}) {
  return normalizeBuild({ name: '15000 4K', budgetCents: 1500000, scenarios: ['4k'], ...(meta ? { meta } : {}), slots: [
    slot('CPU', part('AMD Ryzen 7 7800X3D', { socket: 'AM5', maxPowerWatts: 162, basePowerWatts: 120 })),
    slot('GPU', part('RTX 5080', { chipset: 'GEFORCE RTX 5080', gpuPowerConnector: '16PIN', powerPins: { pin16: 1 }, boardPowerWatts: 360, maxPowerWatts: 360, recommendedPsuWatts: 850, lengthMm: 303 })),
    slot('MOTHERBOARD', part('B850M', { socket: 'AM5', chipset: 'B850', memoryType: 'DDR5', formFactor: 'MICRO ATX', memorySlots: 4, m2Slots: 2 })),
    slot('RAM', part('DDR5 32GB', { memoryType: 'DDR5', capacityGB: 32, modules: 2, speedMTs: 6000 })),
    slot('SSD', part('NVMe 2TB', { interface: 'M.2 PCIe 4.0 x4' })),
    // 只公布原生线材额定与 ATX 3.1（没有 native16Pin 字段）：2.2.4 旧字段 gpuPowerConnector 判 warning，标准检查判 PASS
    slot('PSU', part('850W 白金', { ratedWatts: 850, atxVersion: '3.1', connectorPowerRating: 600, pcie8Count: 3, rail12vAmps: 70.8, psuFormFactor: 'ATX', psuLengthMm: 140 })),
    slot('CASE', part('机箱', { maxGpuLengthMm: 350, maxCoolerHeightMm: 166, maxBoardFormFactor: 'MICRO ATX', supportedPsuFormats: ['ATX'] })),
    slot('COOLER', part('单塔', { heightMm: 150, sockets: ['AM5'], heatPipes: 4 })),
  ] });
}

test('05 新旧兼容性字段一致：旧字段由标准检查派生（15000 元 4K：gpuPowerConnector 与 gpuPower 不再矛盾）', () => {
  const b = calculateBuild({ ...build16pin(), id: 'x', version: 1 });
  const gpuPower = b.compatibility.checks.find(c => c.id === 'gpuPower');
  assert.equal(gpuPower.status, 'PASS');
  assert.deepEqual({ status: b.compatibility.gpuPowerConnector.status, standardStatus: b.compatibility.gpuPowerConnector.standardStatus }, { status: 'pass', standardStatus: 'PASS' });
  assert.equal(b.compatibility.bios, b.compatibility.checks.find(c => c.id === 'bios').status.toLowerCase().replace('fail', 'conflict'), 'BIOS 不再固定为 unknown');
  assert.equal(b.compatibility.power.standardStatus, b.compatibility.checks.find(c => c.id === 'psuWatts').status);
  assert.deepEqual(legacyConsistent(b.compatibility), [], '全部旧字段与标准检查一致');
  assert.equal(b.compatibility.version, COMPATIBILITY_VERSION);
  // 安静优先：保存的方案与推荐 / 配置页同样把场景参数传给检查
  const quiet = calculateBuild({ ...normalizeBuild({ ...build16pin(), scenarios: ['4k', 'quiet'] }), id: 'q', version: 1 });
  assert.deepEqual(legacyConsistent(quiet.compatibility), []);
});

test('06 备份导入后重新校验：不信任备份里保存的 PASS，旧格式与版本变化明确标记', async t => {
  const directory = tmp('pc225-restore-');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const request = await listen(t, { directory, catalogDirectory: null });
  const good = build16pin();
  // 机箱只支持 Mini-ITX：真实结论是 FAIL，但旧备份里写着 overall PASS
  const bad = { ...good, slots: good.slots.map(s => (s.id === 'CASE' ? { ...s, part: { ...s.part, specs: { ...s.part.specs, maxBoardFormFactor: 'MINI-ITX' } } } : s)) };
  const legacy = { format: 1, builds: [{ ...bad, id: '00000000-0000-4000-8000-000000000001', version: 1, createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-11-25T00:00:00.000Z',
    totals: { totalCents: 1 }, compatibility: { overall: 'PASS', checks: [], gpuPowerConnector: { status: 'pass' } } }] };
  const result = (await request('/builds/backup', 'POST', legacy)).data;
  assert.equal(result.restored, 1);
  assert.equal(result.format, 1);
  assert.equal(result.kind, 'legacy-format-1');
  assert.equal(result.revalidated[0].overall, 'FAIL', '按当前规则重新计算');
  assert.equal(result.revalidated[0].versionChanged, true);
  const read = (await request('/builds/00000000-0000-4000-8000-000000000001')).data;
  assert.equal(read.compatibility.overall, 'FAIL');
  assert.equal(read.totals.totalCents, 80000, '合计重新计算，不用备份里的 totals');
  assert.equal(read.compatibility.revalidation.savedWith, null);
  // format 2：保存时记录的结论与当前结论不同 → 标记 overallChanged
  const v2 = { format: 2, kind: 'user-backup', appVersion: '2.2.4', compatibilityVersion: '2.2.4', builds: [{ ...bad, meta: { appVersion: '2.2.4', compatibilityVersion: '2.2.4', savedOverall: 'PASS' },
    id: '00000000-0000-4000-8000-000000000002', version: 1, createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-11-25T00:00:00.000Z' }] };
  const r2 = (await request('/builds/backup', 'POST', v2)).data;
  assert.deepEqual([r2.revalidated[0].versionChanged, r2.revalidated[0].overallChanged], [true, true]);
  assert.match(r2.revalidated[0].note, /PASS 变为 FAIL/);
});

// ---------- 7 内存频率语义 ----------
test('07 内存：主板非 OC 标称、OC 上限、CPU 控制器与 QVL 分开；4800 不是绝对上限，8000 OC 也不是稳定频率', () => {
  const qvl = [{ sku: 'A', modules: 1, rank: 1, speedMTs: 5600 }, { sku: 'B', modules: 2, rank: 1, speedMTs: 5600 }];
  const board = { memoryMaxMTs: 4800, memoryQvl: qvl };
  const profile = boardMemoryProfile(board);
  assert.equal(profile.standardMTs, 4800);
  assert.equal(profile.basis, 'non-oc-inferred-from-qvl', 'QVL 有 5600：4800 是非 OC 标称，不是绝对上限');
  assert.equal(profile.qvlMaxMTs, 5600);
  const cpu = { cpuMemoryMaxMTs: 5600, cpuMemoryByModules: { 2: 5600, '2x1R': 5600 } };
  const r5600 = memorySpeedCheck(cpu, board, { memoryType: 'DDR5', modules: 2, rank: 1, speedMTs: 5600 }, 'Z');
  assert.equal(r5600.status, 'CONDITIONAL');
  assert.doesNotMatch(r5600.detail, /已知上限 4800/);
  assert.match(r5600.detail, /非 OC 标称 4800/);
  assert.match(r5600.detail, /QVL 有 2 条/);
  assert.equal(r5600.profile.guaranteedMTs, 4800);
  assert.equal(r5600.profile.boardStandardMTs, 4800);
  // 标注了 OC 上限 8000：8000 在 OC 范围内，仍是条件项（超频，不保证），不是 PASS
  const oc = memorySpeedCheck({ cpuMemoryMaxMTs: 5600 }, { memoryMaxMTs: 4800, memoryMaxMTsBasis: 'non-oc', memoryOcMaxMTs: 8000 }, { memoryType: 'DDR5', modules: 2, rank: 1, speedMTs: 8000 });
  assert.equal(oc.status, 'CONDITIONAL');
  assert.match(oc.detail, /超频运行，不保证稳定/);
  assert.equal(oc.profile.boardOcMaxMTs, 8000);
  assert.equal(oc.profile.overclock, true);
  // 口径标注为 OC 时，memoryMaxMTs 不作为规格内频率
  assert.equal(boardMemoryProfile({ memoryMaxMTs: 8000, memoryMaxMTsBasis: 'oc' }).standardMTs, null);
  // 规格内频率不受影响
  assert.equal(memorySpeedCheck({ cpuMemoryMaxMTs: 6400 }, { memoryMaxMTs: 6400 }, { memoryType: 'DDR5', modules: 2, speedMTs: 6000 }).status, 'CONDITIONAL');
});

// ---------- 8 无效功耗规格撤销 ----------
test('08 无效规格撤销：INVALIDATE 补丁与内置规则（AMD 最大功耗 = TDP）都不再把旧值当作已验证最大功耗', () => {
  const apu = { id: 'cpu-5500gt', category: 'CPU', name: 'AMD Ryzen 5 5500GT', manufacturer: 'AMD', specs: { socket: 'AM4', tdpWatts: 65, basePowerWatts: 65, maxPowerWatts: 65 }, datasetUrl: 'https://github.com/buildcores/x' };
  const ruled = invalidateSpecs(apu);
  assert.equal(ruled.specs.maxPowerWatts, undefined, '抄录的 TDP 值被撤销（之后按 PPT 规则估算并标注 estimatedSpecs）');
  assert.equal(ruled.specs.basePowerWatts, 65);
  assert.deepEqual(ruled.invalidatedSpecs.map(e => [e.field, e.value, e.rule]), [['maxPowerWatts', 65, 'amd-tdp-not-ppt']]);
  assert.equal(invalidateSpecs({ ...apu, specs: { ...apu.specs, maxPowerWatts: 88 } }).invalidatedSpecs, undefined, '真实 PPT 不受影响');
  assert.equal(invalidateSpecs({ ...apu, name: 'Intel Core i5-14400', manufacturer: 'Intel' }).invalidatedSpecs, undefined, '规则只针对 AMD 的 TDP / PPT 口径');
  // INVALIDATE 补丁：校验、冲突检测、覆盖层视图、之后的 UPDATE 可重新写入
  const record = { op: 'INVALIDATE', component_id: 'cpu-5500gt', category: 'CPU', field_path: 'specs.maxPowerWatts', old_value: 65, source_url: 'https://www.amd.com/en/products/specifications/processors.html', notes: '65W 是默认 TDP，不是 PPT' };
  assert.deepEqual(validateRecord(record), []);
  assert.ok(validateRecord({ ...record, notes: '' }).some(e => /否定理由/.test(e)));
  assert.ok(validateRecord({ ...record, new_value: 88 }).some(e => /不能写 new_value/.test(e)));
  const dir = tmp('pc225-overlay-');
  try {
    const overlayPath = join(dir, 'overlay.json');
    const applied = applyPatch({ id: 'inv-1', records: [record] }, { catalogItems: [apu], overlayPath });
    assert.equal(applied.applied.length, 1);
    const view = overlayView(loadOverlay(overlayPath));
    const entry = view.invalidated.get('cpu-5500gt').get('maxPowerWatts');
    assert.equal(entry.value, 65); assert.equal(entry.patchId, 'inv-1'); assert.match(entry.reason, /TDP/);
    const patched = invalidateSpecs(apu, view.invalidated.get('cpu-5500gt'));
    assert.equal(patched.specs.maxPowerWatts, undefined);
    assert.equal(patched.invalidatedSpecs[0].patchId, 'inv-1');
    assert.equal(applyPatch({ id: 'inv-2', records: [{ ...record, old_value: 88 }] }, { catalogItems: [apu], overlayPath, dryRun: true }).conflicts.length, 1, 'old_value 不符 → 冲突');
    applyPatch({ id: 'upd-1', records: [{ op: 'UPDATE', component_id: 'cpu-5500gt', category: 'CPU', field_path: 'specs.maxPowerWatts', new_value: 88, source_url: 'https://www.amd.com/x', confidence: 'medium' }] }, { catalogItems: [{ ...apu, specs: { ...apu.specs, maxPowerWatts: undefined } }], overlayPath });
    const after = overlayView(loadOverlay(overlayPath));
    assert.equal(after.updates.get('cpu-5500gt').maxPowerWatts, 88);
    assert.equal(after.invalidated.get('cpu-5500gt').has('maxPowerWatts'), false, '有来源的新值写入后撤销记录清除');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 9 风险驱动替换搜索 ----------
test('09 高端 AI：保留显卡与显存比较 CPU / 机箱 / 散热器 / 电源组合；无法消除时给出真实原因；不为预算使用率升级 CPU', () => {
  const plan = optimizePlans(highEndCatalog(), { budgetCents: 3000000, scenarios: ['ai'], tierRatios: { balanced: 1 } }).plans[0];
  assert.ok(!plan.infeasible);
  assert.equal(pick(plan, 'GPU').name, 'RTX 5090 D 32G', '不为消除待核实项降低显卡档位');
  assert.equal(pick(plan, 'RAM').specs.capacityGB, 64);
  assert.equal(pick(plan, 'CPU').name, 'CPU 8 核（AI 足够）', 'CPU 档位提升对 AI 核心性能收益 <1%：不选更贵的 CPU');
  const rs = plan.riskSearch;
  assert.ok(rs.searchedSlots.includes('CASE'), '局部替换实际执行');
  assert.ok(rs.gpuPreserving, '保留显卡的整机组合比较实际执行');
  assert.ok(rs.gpuPreserving.combinations >= 2);
  assert.ok(rs.gpuPreserving.distinct.cpu >= 2, '比较了不同 CPU');
  const airflow = rs.structural.find(s => s.check === 'caseAirflow');
  assert.ok(airflow, '机箱热负载 >600W 是结构性风险');
  assert.equal(airflow.minTotalWatts, 600 + 88);
  const cable = rs.structural.find(s => s.check === 'gpuCable');
  assert.equal(cable.casesWithData, 0);
  assert.equal(plan.recommendationStatus, 'verification_required', '保留高性能待核实方案，不标为正式推荐');
  assert.ok(plan.notes.some(n => /无法通过换配套硬件消除/.test(n)));
  // 评分本会选 16 核（均衡维度偏好与旗舰显卡匹配的 CPU）；守卫按用途收益改回 8 核，并记录原因
  assert.ok(rs.cpuValueGuard, 'CPU 价值守卫实际触发');
  assert.equal(rs.cpuValueGuard.from, 'CPU 16 核 X3D（AI 收益很小）');
  assert.ok(rs.cpuValueGuard.savedCents >= 150000 && rs.cpuValueGuard.coreChangePercent > -1);
  assert.ok(plan.notes.some(n => /CPU 价值守卫/.test(n)));
  // 守卫只回退一档：便宜 CPU 自身性能不足原 CPU 的 75%（410 → 300 / 540）时不替换
  const weak = highEndCatalog().map(i => (i.name === 'CPU 8 核（AI 足够）' ? { ...i, performance: { gaming: { index: 55 }, blender: { score: 300 } } } : i));
  const weakPlan = optimizePlans(weak, { budgetCents: 3000000, scenarios: ['ai'], tierRatios: { balanced: 1 } }).plans[0];
  assert.equal(weakPlan.riskSearch.cpuValueGuard, undefined);
  // 性能优先策略不受守卫影响（目标就是核心性能最大化）
  const perfPlan = optimizePlans(highEndCatalog(), { budgetCents: 3000000, scenarios: ['ai'], tierRatios: { balanced: 1 }, strategy: 'performance' }).plans[0];
  assert.equal(perfPlan.riskSearch.cpuValueGuard, undefined);
});

// ---------- 10 完整备份往返 ----------
test('10 完整往返：生成方案 → 保存 → 导出 → 导入 → 重新校验 → 再导出；重复导入、损坏 JSON、不兼容版本', async t => {
  const requireWeb = createRequire(new URL('../web/package.json', import.meta.url));
  let esbuild;
  try { esbuild = requireWeb('esbuild'); } catch { t.skip('web 依赖未安装'); return; }
  const compiled = await esbuild.build({ stdin: { contents: "export { planToBuild } from './web/src/domain/plan.ts'; export { toApiInput, fromApi } from './web/src/api/mapping.ts';", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false });
  const { planToBuild, toApiInput, fromApi } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
  const plan = optimizePlans(highEndCatalog(), { budgetCents: 3000000, scenarios: ['ai'], tierRatios: { balanced: 1 } }).plans[0];
  plan.diagnostics = { ...plan.diagnostics, appVersion: APP_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, catalogSnapshotId: 'abcdef0123456789' };
  const local = planToBuild(plan, 3000000, ['ai']);
  local.slots.gpu.locked = true;
  const input = toApiInput(local);
  // 必需附件：数量、单价、价格来源（估算不标为手动报价）
  const acc = input.slots.filter(s => s.part?.origin === 'auto-accessory');
  assert.ok(acc.length > 0, '高负载方案有必需附件（机箱风扇）');
  for (const s of acc) {
    const cost = plan.additionalCosts.find(c => s.id.endsWith(c.id));
    assert.equal(s.part.priceSource, 'estimate');
    assert.equal(s.part.quantity, cost.quantity);
    assert.equal(s.part.priceCents * s.part.quantity, cost.priceCents);
  }
  assert.equal(input.meta.originalBudgetCents, 3000000);
  assert.equal(input.meta.tierBudgetCents, plan.targetCents);
  assert.equal(input.meta.recommendationTier, 'balanced');
  assert.equal(input.meta.recommendationStatus, plan.recommendationStatus);
  assert.equal(input.meta.catalogSnapshotId, 'abcdef0123456789');
  assert.ok(input.meta.costRange.highCents >= input.meta.costRange.lowCents);

  const dirA = tmp('pc225-rt-a-'); const dirB = tmp('pc225-rt-b-');
  t.after(() => { rmSync(dirA, { recursive: true, force: true }); rmSync(dirB, { recursive: true, force: true }); });
  const a = await listen(t, { directory: dirA, catalogDirectory: null });
  const saved = (await a('/builds', 'POST', input)).data;
  assert.equal(saved.totals.totalCents, plan.totalCents, '保存后的合计 = 推荐完整总价（含附件）');
  const exported = (await a('/builds/backup')).data;
  assert.equal(exported.format, 2); assert.equal(exported.kind, 'user-backup'); assert.equal(exported.appVersion, APP_VERSION);
  assert.equal(exported.builds[0].compatibility, undefined, '用户备份不保存计算结论');

  const b = await listen(t, { directory: dirB, catalogDirectory: null });
  const restored = (await b('/builds/backup', 'POST', exported)).data;
  assert.deepEqual([restored.restored, restored.skipped, restored.format], [1, 0, 2]);
  assert.equal(restored.revalidated[0].overallChanged, false);
  const read = (await b('/builds/' + saved.id)).data;
  const keyOf = x => x.slots.map(s => [s.id, s.locked, s.part?.catalogId ?? null, s.part?.quantity ?? null, s.part?.priceCents ?? null, s.part?.priceSource ?? null, s.part?.origin ?? null]);
  assert.deepEqual(keyOf(read), keyOf(saved), '配件 ID、数量、单价、价格来源、锁定状态一致');
  assert.deepEqual([read.budgetCents, read.meta], [saved.budgetCents, saved.meta], '预算语义与版本元数据一致');
  assert.deepEqual(read.compatibility.checks.map(c => [c.id, c.status]), saved.compatibility.checks.map(c => [c.id, c.status]), '风险重新校验结果一致');
  assert.equal(read.compatibility.overall, plan.compatibility.overall, '与推荐结果同一结论');
  assert.equal(read.totals.totalCents, saved.totals.totalCents);
  const again = (await b('/builds/backup')).data;
  assert.deepEqual(again.builds.map(x => normalizeBuild(x)), exported.builds.map(x => normalizeBuild(x)), '再导出内容一致');
  // 前端读回：附件数量 / 单价 / 来源保留
  const back = fromApi(read);
  assert.ok(back.custom.every(c => c.origin !== 'auto-accessory' || (c.priceSource === 'estimate' && c.priceCents === c.unitPriceCents * c.quantity)));
  assert.equal(back.slots.gpu.locked, true);
  assert.equal(back.meta.recommendationTier, 'balanced');

  // 重复导入：全部跳过；损坏 JSON、不兼容版本、错误类型都拒绝
  assert.deepEqual((await b('/builds/backup', 'POST', exported)).data.restored, 0);
  assert.equal((await b('/builds/backup', 'POST', exported)).data.skipped, 1);
  assert.equal((await b('/builds/backup', 'POST', '{"format": 2, "builds": [', true)).status, 400);
  const future = await b('/builds/backup', 'POST', { ...exported, format: 3 });
  assert.equal(future.status, 400); assert.match(future.data.error.message, /格式 3/);
  assert.equal((await b('/builds/backup', 'POST', { ...exported, format: '2' })).status, 400);
  assert.equal((await b('/builds/backup', 'POST', { ...exported, kind: 'unknown' })).status, 400);
});

// ---------- 集成：价格字段 INVALIDATE、已被规则撤销的值、布尔字段校验 ----------
test('11 价格 INVALIDATE：保留原参考价与历史，标为可疑不进推荐；上游回填新值仍需重新核实；用户报价不受影响', () => {
  const [hero] = boards();
  const record = { op: 'INVALIDATE', component_id: hero.id, category: 'MOTHERBOARD', field_path: 'referencePriceCents', old_value: 99900, source_url: 'https://detail.zol.com.cn/2110/2109726/price.shtml', notes: 'ZOL 参考价未对应同款在售商品' };
  assert.deepEqual(validateRecord(record), []);
  assert.ok(validateRecord({ ...record, op: 'UPDATE', new_value: 459900 }).some(e => /只能用 INVALIDATE/.test(e)), '价格不能用 UPDATE 写入');
  const dir = tmp('pc225-price-inv-');
  try {
    const overlayPath = join(dir, 'overlay.json');
    assert.equal(applyPatch({ id: 'price-inv', records: [{ ...record, old_value: 12300 }] }, { catalogItems: [hero], overlayPath, dryRun: true }).conflicts.length, 1, '旧值不符 → 冲突');
    assert.equal(applyPatch({ id: 'price-inv', records: [record] }, { catalogItems: [hero], overlayPath }).applied.length, 1);
    const inv = overlayView(loadOverlay(overlayPath)).invalidated.get(hero.id);
    const after = invalidateSpecs({ ...hero, possiblyStale: false }, inv);
    assert.equal(after.referencePriceCents, 99900, '原参考价保留');
    assert.equal(after.possiblyStale, true);
    assert.equal(priceEvidence(after).level, 'suspect');
    assert.equal(priceEvidence(after).anomaly.reason, 'invalidated');
    const refilled = invalidateSpecs({ ...hero, referencePriceCents: 109900, estimatedPriceCents: 109900 }, inv);
    assert.equal(refilled.possiblyStale, true, 'ZOL 回填新值仍按失效处理，需重新核实');
    assert.equal(refilled.priceInvalidation.valueChanged, true);
    const userPriced = applyPriceMode([after], [{ componentId: hero.id, priceCents: 459900, shippingCents: 0, priceType: 'manual', observedAt: '2026-12-01T00:00:00.000Z', condition: 'new', stockStatus: 'in_stock', confidence: 'medium', sourceUrl: 'https://item.jd.com/1.html' }], { mode: 'manual' })[0];
    assert.equal(userPriced.possiblyStale, false); assert.equal(userPriced.priceEvidence.level, 'user_quote');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('12 INVALIDATE 与内置规则一致时可导入（由补丁记录来源）；布尔字段不按数值校验', () => {
  const apu = invalidateSpecs({ id: 'cpu-x', category: 'CPU', name: 'AMD Ryzen 5 5500GT', manufacturer: 'AMD', specs: { tdpWatts: 65, maxPowerWatts: 65 } });
  const runtime = { ...apu, specs: { ...apu.specs, maxPowerWatts: 88 }, estimatedSpecs: ['maxPowerWatts'] };
  const record = { op: 'INVALIDATE', component_id: 'cpu-x', category: 'CPU', field_path: 'specs.maxPowerWatts', old_value: 65, source_url: 'https://www.amd.com/x', notes: '65W 为默认 TDP' };
  const r = applyPatch({ id: 'inv-rule', records: [record] }, { catalogItems: [runtime], overlayPath: join(tmpdir(), 'unused-overlay.json'), dryRun: true });
  assert.equal(r.applied.length, 1); assert.equal(r.applied[0].alreadyInvalidatedBy, 'rule');
  assert.equal(applyPatch({ id: 'inv-rule2', records: [{ ...record, old_value: 70 }] }, { catalogItems: [runtime], overlayPath: join(tmpdir(), 'unused-overlay.json'), dryRun: true }).conflicts.length, 1);
  assert.deepEqual(validateRecord({ op: 'UPDATE', component_id: 'case-1', category: 'CASE', field_path: 'specs.gpuLengthIncludesFrontFans', new_value: true, source_url: 'https://example.com/case' }), []);
  assert.ok(validateRecord({ op: 'UPDATE', component_id: 'case-1', category: 'CASE', field_path: 'specs.gpuLengthIncludesFrontFans', new_value: 3, source_url: 'https://example.com/case' }).length > 0);
});

// ---------- 方案计算工作线程 ----------
test('13 方案计算在工作线程中运行：结果与当前线程计算一致；参数错误保留状态码；关闭后不阻止退出', async () => {
  const { createPlanRunner } = await import('../src/plan-runner.mjs');
  const worker = createPlanRunner(); const inline = createPlanRunner({ inline: true });
  try {
    const options = { budgetCents: 3000000, scenarios: ['ai'], tierRatios: { balanced: 1 } };
    const [a, b] = await Promise.all([worker.run(highEndCatalog(), options), inline.run(highEndCatalog(), options)]);
    const key = r => r.plans.map(p => [p.id, p.totalCents, p.compatibility?.overall, p.picks.map(x => x.item.id), p.assessment?.blockingChecks, p.riskSearch?.result]);
    assert.deepEqual(key(a), key(b));
    // 两个请求排队顺序完成
    const both = await Promise.all([worker.run(highEndCatalog(), options), worker.run(highEndCatalog(), { ...options, budgetCents: 2000000 })]);
    assert.equal(both.length, 2);
    await assert.rejects(worker.run(highEndCatalog(), { ...options, strategy: 'nope' }), /未知推荐策略/);
  } finally { await worker.close(); }
});
