// 数据流核对（2.2.3 集成）：研究补丁 → 覆盖层 → 运行时目录 → 兼容检查 / 附件成本。
// 每项用代表性整机分别在“无补丁（V2.2.2 数据）”与“有补丁”两种目录下执行正式 evaluateBuild / accessoryCost，比较结果。
// 用法：node scripts/verify-data-flow.mjs <输出.json>
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCatalog } from '../src/catalog.mjs';
import { evaluateBuild } from '../src/compat-rules.mjs';
import { accessoryCost } from '../src/accessories.mjs';
import { loadOverlay, overlayView } from '../src/data-patches.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const overlayPath = `${root}data/hardware-patches.json`;
const before = new Map(createCatalog(`${root}.runtime`, undefined, { patchOverlay: `${root}no-overlay.json` }).all().map(i => [i.id, i]));
const after = new Map(createCatalog(`${root}.runtime`, undefined, { patchOverlay: overlayPath }).all().map(i => [i.id, i]));
const view = overlayView(loadOverlay(overlayPath));
const find = (map, re, cat) => [...map.values()].find(i => i.category === cat && re.test(i.name));
const parts = (map, ids) => Object.fromEntries(Object.entries(ids).map(([slot, id]) => [slot, id ? { name: map.get(id)?.name, specs: map.get(id)?.specs } : null]));
const check = (map, ids, id, opts = {}) => evaluateBuild(parts(map, ids), opts).find(c => c.id === id);
const pick = c => (c ? { status: c.status, blocking: c.blocking, detail: c.detail, evidence: c.evidence?.level ?? c.evidence?.effectiveLimitMm ?? null } : null);
const fields = (id, keys) => keys.map(k => ({ field: k, before: before.get(id)?.specs?.[k] ?? null, after: after.get(id)?.specs?.[k] ?? null, patched: view.updates.get(id)?.[k] !== undefined }));

const ram6400 = find(after, /DDR5.*6400|6400.*DDR5/, 'RAM')?.id;
const ids = { b850m: 'zol-2143402', b860m: 'buildcores-6efb715c-74b5-4f50-8948-46069e4e1307', b650me: 'buildcores-63e93382-e28d-4b0c-94fe-1c45a9e99e90', k15: 'zol-1948586', gx750a: 'zol-1999756', ax1100g: 'zol-2034255', ag400: 'zol-1980549', ag500: 'zol-1980547',
  r9600x: 'zol-2018967', u250kf: 'zol-2179677', u270k: 'zol-2162063', r7800x3d: 'zol-1440585', evo: 'zol-2112239', m8: 'zol-1948010', d5090: 'zol-2120074', r7500f: 'zol-1796349' };
const items = [];
const item = (key, title, ids2, checkId, keys, extra = {}) => {
  const b = pick(check(before, ids2, checkId, extra.opts)); const a = pick(check(after, ids2, checkId, extra.opts));
  items.push({ key, title, componentFields: keys, build: Object.fromEntries(Object.entries(ids2).map(([k, v]) => [k, v ? after.get(v)?.name ?? `（目录中没有 ${v}）` : null])), check: checkId, before: b, after: a, changed: JSON.stringify(b) !== JSON.stringify(a), ...extra.more });
};

item('colorful-b850m-m2', '七彩虹 B850M 插槽数据是否被读取', { CPU: ids.r9600x, MOTHERBOARD: ids.b850m, SSD: ids.evo }, 'ssdPcie', fields(ids.b850m, ['m2Slots', 'm2Links']).concat(fields(ids.evo, ['pcieLink'])));
item('gigabyte-b860m-memory', '技嘉 B860M 内存频率', { CPU: ids.u250kf, MOTHERBOARD: ids.b860m, RAM: ram6400 }, 'memorySpeed', fields(ids.b860m, ['memoryMaxMTs', 'fanHeaders']));
item('msi-b650m-e', '微星 PRO B650M-E 型号与板型', { MOTHERBOARD: ids.b650me, CASE: ids.m8, CPU: ids.r7500f }, 'boardFit', fields(ids.b650me, ['formFactor', 'm2Slots', 'm2Links', 'memoryMaxMTs', 'fanHeaders']));
{
  const k15a = view.added.find(i => /K15A/.test(i.name));
  items.push({ key: 'greatwall-k15-versions', title: '长城 K15 不同版本区分', componentFields: fields(ids.k15, ['maxGpuLengthMm', 'expansionSlots', 'maxRadiatorMm', 'fanMounts']),
    k15: { id: ids.k15, name: after.get(ids.k15)?.name, patched: view.updates.has(ids.k15), market: after.get(ids.k15)?.market },
    k15a: k15a ? { id: k15a.id, name: k15a.name, market: after.get(k15a.id)?.market, inPlanPool: false, specs: k15a.specs } : null,
    result: k15a && !view.updates.has(ids.k15) ? 'K15A 作为独立新条目（unverified，未进入推荐）；无后缀 K15 未被 K15A 参数覆盖' : '未区分' });
}
item('huntkey-gx750a-length', '航嘉 GX750A 尺寸定义', { CPU: ids.u250kf, GPU: ids.d5090, CASE: ids.gx750a, MOTHERBOARD: ids.b860m }, 'gpuLength', fields(ids.gx750a, ['maxGpuLengthMm', 'gpuLengthIncludesFrontFans', 'frontIntake', 'gpuCableClearanceMm']));
item('huntkey-ax1100g-cable', '航嘉 AX1100G 原厂线材功率', { GPU: ids.d5090, PSU: ids.ax1100g, CPU: ids.u250kf }, 'gpuPower', fields(ids.ax1100g, ['native16PinCableWatts', 'connectorPowerRating', 'native12v2x6', 'independentPcieCables']));
item('cooling-evidence-ag400', '散热依据进入检查：AG400 V5 晴雪厂商标称 220W（7800X3D 162W）', { CPU: ids.r7800x3d, COOLER: ids.ag400 }, 'cpuCooling', fields(ids.ag400, ['vendorCoolingWatts', 'coolingEvidence']));
item('cooling-evidence-270k', '散热依据：270K Plus 250W + AG500（厂商 240W，>200W 不采用）', { CPU: ids.u270k, COOLER: ids.ag500 }, 'cpuCooling', fields(ids.ag500, ['vendorCoolingWatts', 'thermalTests']));
{
  const gx = after.get(ids.gx750a); const b860 = after.get(ids.b860m);
  const acc = accessoryCost({ cpuW: 159, gpuW: 600, pc: gx.specs, psu: {}, board: b860.specs, cooler: after.get(ids.ag500).specs });
  const accBefore = accessoryCost({ cpuW: 159, gpuW: 600, pc: before.get(ids.gx750a).specs, psu: {}, board: before.get(ids.b860m).specs, cooler: before.get(ids.ag500).specs });
  items.push({ key: 'accessories', title: '风扇及必要附件进入完整成本（B860M 风扇接口来自补丁）', before: { requiredCents: accBefore.requiredCents, rangeCents: accBefore.rangeCents, items: accBefore.required.map(r => `${r.id}×${r.quantity} ${r.priceSource}`) },
    after: { requiredCents: acc.requiredCents, rangeCents: acc.rangeCents, items: acc.required.map(r => `${r.id}×${r.quantity} ${r.priceSource}${r.candidateModels ? ` 候选 ${r.candidateModels.map(m => m.sku).join('/')}` : ''}`), boardFanHeaders: b860.specs.fanHeaders } });
}
const out = { generatedAt: new Date().toISOString(), overlay: { path: 'data/hardware-patches.json', patches: loadOverlay(overlayPath).patches.map(p => ({ id: p.id, records: p.applied.length })), updatedComponents: view.updates.size, addedComponents: view.added.length }, items };
writeFileSync(process.argv[2], JSON.stringify(out, null, 2) + '\n');
for (const i of items) console.log(`${i.changed ?? '-'} | ${i.title} | ${i.before?.status ?? JSON.stringify(i.before)?.slice(0, 80) ?? ''} → ${i.after?.status ?? JSON.stringify(i.after)?.slice(0, 120) ?? i.result}\n    ${(i.after?.detail ?? i.result ?? '').slice(0, 220)}`);
