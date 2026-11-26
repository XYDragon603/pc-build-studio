// 数据质量对比（2.2.3 集成）：无补丁（V2.2.2 数据）与有补丁两种运行时目录下，指定 7 款主板 / 5 款机箱的引擎字段完整率，
// 以及推荐候选池内各关键字段的覆盖数。只统计引擎实际读取的字段；补丁中 research.* 证据字段不计入。
// 用法：node scripts/data-quality-compare.mjs <输出.json>
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCatalog } from '../src/catalog.mjs';
import { psuConnectors } from '../src/compat-rules.mjs';
import { coolingCapacity } from '../src/thermal-evidence.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = overlay => createCatalog(`${root}.runtime`, undefined, { patchOverlay: overlay }).all();
const before = load(`${root}no-overlay.json`); const after = load(`${root}data/hardware-patches.json`);
const has = v => v !== undefined && v !== null && !(Array.isArray(v) && !v.length);
const BOARD_FIELDS = ['formFactor', 'memorySlots', 'maxMemoryGB', 'memoryMaxMTs', 'memoryQvl', 'm2Slots', 'm2Links', 'gpuPcieLink', 'fanHeaders', 'biosFlashback', 'rebarSupport'];
const CASE_FIELDS = ['maxGpuLengthMm', 'gpuLengthIncludesFrontFans', 'maxGpuHeightMm', 'gpuCableClearanceMm', 'maxCoolerHeightMm', 'fanMounts', 'includedFans', 'frontIntake', 'maxPsuLengthMm', 'radiatorPositions', 'thermalTests'];
const BOARDS = ['zol-2143402', 'buildcores-6efb715c-74b5-4f50-8948-46069e4e1307', 'zol-1654621', 'zol-1360041', 'zol-1544296', 'buildcores-63e93382-e28d-4b0c-94fe-1c45a9e99e90', 'zol-1414157'];
const CASES = ['zol-1948586', 'zol-1999756', null, 'zol-2155184', 'zol-1948010'];
const xuanwu = after.find(i => i.category === 'CASE' && /玄武MINI U3/.test(i.name))?.id;
CASES[2] = xuanwu;
const byId = list => new Map(list.map(i => [i.id, i]));
const B = byId(before); const A = byId(after);
const completeness = (ids, fields) => ids.filter(Boolean).map(id => {
  const b = B.get(id); const a = A.get(id);
  const row = fields.map(f => ({ field: f, before: has(b?.specs?.[f]), after: has(a?.specs?.[f]), changed: JSON.stringify(b?.specs?.[f] ?? null) !== JSON.stringify(a?.specs?.[f] ?? null) }));
  return { id, name: a?.name, before: `${row.filter(r => r.before).length}/${fields.length}`, after: `${row.filter(r => r.after).length}/${fields.length}`,
    beforePct: +(row.filter(r => r.before).length / fields.length * 100).toFixed(1), afterPct: +(row.filter(r => r.after).length / fields.length * 100).toFixed(1),
    changedFields: row.filter(r => r.changed).map(r => r.field), missingAfter: row.filter(r => !r.after).map(r => r.field) };
});
const pool = list => list.filter(i => i.market === 'cn' && !i.possiblyStale && !i.workstation && !['series-low', 'class-median'].includes(i.estimateBasis) && (i.estimatedPriceCents ?? 0) > 0);
const cov = list => {
  const p = pool(list); const by = c => p.filter(i => i.category === c); const n = (l, f) => l.filter(f).length;
  return {
    ssdPcieLinkEndpoint: n(by('SSD'), i => i.specs.pcieLink), boardM2Links: n(by('MOTHERBOARD'), i => i.specs.m2Links?.length),
    boardMemoryMaxMTs: n(by('MOTHERBOARD'), i => i.specs.memoryMaxMTs), cpuMemoryByModules: n(by('CPU'), i => i.specs.cpuMemoryByModules),
    caseIncludedFans: n(by('CASE'), i => i.specs.includedFans != null), psuLengthMm: n(by('PSU'), i => i.specs.psuLengthMm),
    gpuLengthHeightThickness: n(by('GPU'), i => i.specs.lengthMm && i.specs.heightMm && (i.specs.thicknessMm || i.specs.slotWidth)),
    caseGpuCableClearance: n(by('CASE'), i => i.specs.gpuCableClearanceMm || i.specs.maxGpuHeightMm),
    psuNativeCableRating: n(by('PSU'), i => psuConnectors(i.specs).native16Watts), psuIndependentCables: n(by('PSU'), i => i.specs.independentPcieCables != null),
    coolerVendorRatingWithSource: n(by('COOLER'), i => coolingCapacity(i.specs).level === 'vendor_rating'), coolerMeasured: n(by('COOLER'), i => coolingCapacity(i.specs).level === 'measured'),
    boardFanHeaders: n(by('MOTHERBOARD'), i => i.specs.fanHeaders != null), cpuStockCoolerRetailSkus: n(by('CPU'), i => i.specs.stockCoolerRetailSkus?.length),
    poolSizes: Object.fromEntries(['CPU', 'GPU', 'MOTHERBOARD', 'SSD', 'PSU', 'CASE', 'COOLER'].map(c => [c, by(c).length])),
  };
};
const out = { generatedAt: new Date().toISOString(), method: '引擎字段完整率；研究证据字段（research.*）不计入；同一值重新核实不算变化', boards: completeness(BOARDS, BOARD_FIELDS), cases: completeness(CASES, CASE_FIELDS), boardFields: BOARD_FIELDS, caseFields: CASE_FIELDS, poolCoverage: { before: cov(before), after: cov(after) } };
writeFileSync(process.argv[2], JSON.stringify(out, null, 2) + '\n');
for (const r of [...out.boards, ...out.cases]) console.log(`${r.name?.slice(0, 36).padEnd(36)} ${r.before} → ${r.after}  changed: ${r.changedFields.join(',') || '—'}`);
const b = out.poolCoverage.before; const a = out.poolCoverage.after;
for (const k of Object.keys(b)) if (k !== 'poolSizes') console.log(k.padEnd(30), b[k], '→', a[k]);
console.log('pool', JSON.stringify(a.poolSizes));
