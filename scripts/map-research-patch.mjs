// 研究补丁映射（2.2.3 集成）：把数据研究方（Codex）的 VERIFIED_HARDWARE_PATCH / NEW_COMPONENTS 记录
// 映射为 docs/DATA_PATCH_SCHEMA.json 的导入格式，并输出逐条映射报告。不写目录、不写覆盖层（导入由 import-data-patch.mjs 完成）。
//
// 映射规则（全部显式，未列出的 research.* 字段只作为证据保留，不写入引擎字段）：
//   operation → op；source_type：manufacturer_* → manufacturer（manual / datasheet → datasheet），independent_benchmark → third-party-test
//   hardware_revision：研究方的版本描述是说明文字（如“官方 ATX 3.1 全模组页面”），不是目录名称中的标识，
//     已由研究方绑定到具体 component_id，移入 notes，不作为导入时的版本匹配条件
//   specs.pcie8IndependentCables → specs.independentPcieCables（引擎字段名）
//   specs.gpuConnectorStandard "12V-2x6" → specs.native12v2x6 = true；"12VHPWR" → specs.native12vhpwr = true
//   research.fanHeaders → specs.fanHeaders（接口个数：标签数 / count 之和）
//   research.memorySpeedProfiles（主板）→ specs.memoryMaxMTs = 官方非超频列表的最高值（nonOcListedMTs / jedecListedMTs）；只有超频档时不映射
//   research.memorySpeedProfiles（CPU）→ specs.cpuMemoryByModules（2x1R / 2x2R / 4x1R / 4x2R，及按条数取保守值）
//   research.m2AdvertisedLinkProfiles → specs.m2Links（插槽来源未公布：source = null，未编号插槽 id 为“未编号#n”）；缺通道数的不映射
//   research.linkProfiles（SSD）→ specs.pcieLink：取带宽最高的一种接口模式（同带宽取通道多者），不合并多种模式
//   research.boxedCoolerIncluded = false → specs.stockCoolerIncluded = false
//   specs.officialInstallManualUrl 等纯来源字段 → 证据，不写入
// 用法：node scripts/map-research-patch.mjs <VERIFIED_HARDWARE_PATCH.json> <NEW_COMPONENTS.json> <输出补丁.json> <输出映射报告.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { PATCHABLE_FIELDS } from '../src/data-patches.mjs';

const SOURCE_TYPE = { manufacturer_spec: 'manufacturer', manufacturer_support: 'manufacturer', manufacturer_store: 'manufacturer', manufacturer_manual: 'datasheet', manufacturer_datasheet: 'datasheet', independent_benchmark: 'third-party-test', retailer_page: 'retailer', catalog_reference: 'other' };
const EVIDENCE_ONLY = new Set(['specs.officialInstallManualUrl']);

function mapRecord(r) {
  const base = { op: r.operation, component_id: r.component_id ?? null, category: r.category, manufacturer_model: r.manufacturer_model ?? null, manufacturer_sku: r.manufacturer_sku ?? null,
    old_value: r.old_value, unit: r.unit ?? null, source_url: r.source_url, source_type: SOURCE_TYPE[r.source_type] ?? 'other', observed_at: r.observed_at ?? null, verified_at: r.verified_at ?? null,
    confidence: r.confidence, verification_status: r.verification_status,
    notes: [r.notes, r.hardware_revision ? `研究方版本说明：${r.hardware_revision}` : null, `研究来源 ID ${r.source_id ?? '—'}；原字段 ${r.field_path}`].filter(Boolean).join('；') };
  const f = r.field_path; const v = r.new_value;
  if (EVIDENCE_ONLY.has(f)) return { skip: 'evidence-only（来源链接，不是规格值）' };
  if (f === 'specs.pcie8IndependentCables') return { rec: { ...base, field_path: 'specs.independentPcieCables', new_value: v } };
  if (f === 'specs.gpuConnectorStandard') {
    if (/12V-?2X6/i.test(v)) return { rec: { ...base, field_path: 'specs.native12v2x6', old_value: undefined, new_value: true } };
    if (/12VHPWR/i.test(v)) return { rec: { ...base, field_path: 'specs.native12vhpwr', old_value: undefined, new_value: true } };
    return { skip: `未知接口标准 ${v}` };
  }
  if (f === 'research.fanHeaders' && Array.isArray(v)) {
    const n = v.reduce((s, h) => s + (h.labels?.length ?? h.count ?? 1), 0);
    return { rec: { ...base, field_path: 'specs.fanHeaders', old_value: undefined, new_value: n, unit: '个' } };
  }
  if (f === 'research.memorySpeedProfiles' && v && typeof v === 'object') {
    if (r.category === 'MOTHERBOARD') {
      const list = v.nonOcListedMTs ?? v.jedecListedMTs;
      if (!Array.isArray(list) || !list.length) return { skip: '只有超频 / 宣传档，没有官方非超频频率列表' };
      return { rec: { ...base, field_path: 'specs.memoryMaxMTs', old_value: undefined, new_value: Math.max(...list), unit: 'MT/s' } };
    }
    if (r.category === 'CPU' && v.two1R) {
      const by = { '2x1R': v.two1R, '2x2R': v.two2R, '4x1R': v.four1R, '4x2R': v.four2R, 2: Math.min(v.two1R, v.two2R ?? v.two1R), 4: Math.min(v.four1R ?? v.two1R, v.four2R ?? v.four1R ?? v.two1R) };
      return { rec: { ...base, field_path: 'specs.cpuMemoryByModules', old_value: undefined, new_value: by, unit: 'MT/s' } };
    }
    return { skip: '内存配置档结构无法映射' };
  }
  if (f === 'research.m2AdvertisedLinkProfiles' && Array.isArray(v)) {
    if (v.some(p => !p.lanes)) return { skip: 'M.2 配置缺少通道数，不能计算链路' };
    let k = 0;
    const links = v.flatMap(p => Array.from({ length: p.count ?? 1 }, () => ({ slot: `未编号#${++k}`, source: null, protocol: p.protocol ?? 'NVME', gen: p.gen, lanes: p.lanes })));
    return { rec: { ...base, field_path: 'specs.m2Links', old_value: undefined, new_value: links } };
  }
  if (f === 'research.linkProfiles' && Array.isArray(v) && v.length) {
    const best = [...v].sort((a, b) => b.gen * b.lanes - a.gen * a.lanes || b.lanes - a.lanes)[0];
    return { rec: { ...base, field_path: 'specs.pcieLink', old_value: undefined, new_value: { gen: best.gen, lanes: best.lanes }, notes: `${base.notes}；${v.length > 1 ? `多种接口模式（${v.map(p => `${p.gen}.0×${p.lanes}`).join(' / ')}），取带宽最高者，不合并` : ''}` } };
  }
  // 厂商标称散热功率必须连同来源写入 coolingEvidence，证据模型才会采用（标称只用于 ≤200W）
  if (f === 'specs.vendorCoolingWatts') return { rec: { ...base, field_path: f, new_value: v }, extra: [{ ...base, field_path: 'specs.coolingEvidence', old_value: undefined, new_value: { kind: 'vendor-rated', sourceUrl: r.source_url, confidence: 'medium' } }] };
  if (f === 'research.boxedCoolerIncluded' && v === false) return { rec: { ...base, field_path: 'specs.stockCoolerIncluded', new_value: false } };
  if (f.startsWith('research.')) return { skip: 'research-only（引擎没有对应字段，作为证据保留）' };
  const field = f.slice(6);
  if (!PATCHABLE_FIELDS.has(field)) return { skip: `引擎不支持的字段 ${field}` };
  return { rec: { ...base, field_path: f, new_value: v } };
}

const [patchFile, newFile, outPatch, outReport, correctionsFile] = process.argv.slice(2);
const idFix = new Map((correctionsFile ? JSON.parse(readFileSync(correctionsFile, 'utf8')).corrections : []).map(c => [c.from, c]));
if (!outReport) { console.error('用法见文件头'); process.exit(2); }
const patch = JSON.parse(readFileSync(patchFile, 'utf8'));
const added = JSON.parse(readFileSync(newFile, 'utf8'));
const report = { mapped: [], skipped: [], queued: [], newComponents: [] };
const records = [];
for (const raw of patch.records) {
  const fix = idFix.get(raw.component_id);
  if (fix?.queue) { report.queued.push({ field_path: raw.field_path, component_id: raw.component_id, model: raw.manufacturer_model, reason: `component_id 绑定错误：${fix.evidence}` }); continue; }
  const r = fix ? { ...raw, component_id: fix.to } : raw;
  const m = mapRecord(r);
  if (m.rec && fix) { m.rec.hardware_revision = fix.requiresRevision; m.rec.notes += `；集成改绑：${raw.component_id} → ${fix.to}（${fix.evidence}）`; }
  if (m.rec) { records.push(m.rec, ...(m.extra ?? [])); report.mapped.push({ from: r.field_path, to: [m.rec, ...(m.extra ?? [])].map(x => x.field_path).join(' + '), component_id: r.component_id, model: r.manufacturer_model }); }
  else report.skipped.push({ field_path: r.field_path, component_id: r.component_id, model: r.manufacturer_model, reason: m.skip });
}
for (const c of added.records) {
  if (!['CPU', 'GPU', 'MOTHERBOARD', 'RAM', 'SSD', 'PSU', 'CASE', 'COOLER'].includes(c.category)) {
    report.newComponents.push({ model: c.manufacturer_model, sku: c.manufacturer_sku, category: c.category, imported: false, reason: `目录没有 ${c.category} 类别；作为附件候选型号记录（无已核实报价）` });
    continue;
  }
  let n = 0;
  for (const r of c.fields) {
    const m = mapRecord({ ...r, operation: 'ADD', component_id: null });
    if (m.rec) { records.push({ ...m.rec, op: 'ADD', component_id: null, manufacturer_model: c.manufacturer_model, manufacturer_sku: c.manufacturer_sku }); n++; }
    else report.skipped.push({ field_path: r.field_path, model: c.manufacturer_model, reason: m.skip });
  }
  report.newComponents.push({ model: c.manufacturer_model, sku: c.manufacturer_sku, category: c.category, imported: true, fields: n, note: c.requires_local_listing_verification ? '需本地商品与报价核实：无价格，不进入自动推荐' : '' });
}
writeFileSync(outPatch, JSON.stringify({ id: 'codex-v2.2.3-research-3b0a634', source: 'codex/v2.2.3-research @ 3b0a634 reports/v2.2.3-research', records }, null, 2) + '\n');
report.summary = { input: patch.records.length, newComponentRecords: added.records.length, mapped: report.mapped.length, skipped: report.skipped.length, queued: report.queued.length, skippedByReason: report.skipped.reduce((m, s) => { const k = s.reason.split('（')[0]; m[k] = (m[k] ?? 0) + 1; return m; }, {}) };
writeFileSync(outReport, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report.summary));
