import { ramSummary } from './ram-capacity.mjs';
import { readFileSync } from 'node:fs';
import { boardFormat, hardwareDetails } from './hardware-specs.mjs';
import { normalizeBuild, buildTemplate } from './builds.mjs';
import { fieldProvenance } from './spec-provenance.mjs';
const corrections = JSON.parse(readFileSync(new URL('../data/hardware-corrections.json', import.meta.url), 'utf8'));
const byId = new Map(corrections.records.map(record => [record.id, record]));
// 2.2.1：同时按厂商料号（manufacturer SKU / mpn）关联。2.2.0 只按目录 ID 匹配，
// A21 机箱、5060 Ti WINDFORCE 两条修正的 ID 在运行时目录中不存在，修正从未生效。
const byMpn = new Map(corrections.records.flatMap(record => (record.mpn ?? []).map(sku => [sku.toUpperCase(), record])));
/**
 * 2.2.2：同一认证型号可能有多个硬件版本（如长城 GW-ATX1300BL 旧版与 G13MG ATX3.1、技嘉 PG5 Rev 1.0 / 2.0），
 * 接口规格不同。修正记录带 requiresRevision（版本标识，如 "G13MG"、料号 "5194268"、"REV 2.0"）时，
 * 只有目录条目的名称 / 料号中能找到其中之一才应用；否则不合并，记入 skippedCorrections。
 */
export function revisionMatches(record, item) {
  if (!record?.requiresRevision?.length) return true;
  const text = [item.name, item.mpn, ...(item.partNumbers ?? []), ...(item.aliases ?? []), item.specs?.hardwareRevision].filter(Boolean).join(' ').toUpperCase().replace(/s+/g, ' ');
  return record.requiresRevision.some(token => text.includes(String(token).toUpperCase()));
}
export function correctHardware(item, overrides = {}) {
  const candidate = byId.get(item.id) ?? byId.get(item.zolId) ?? (item.mpn ? byMpn.get(String(item.mpn).toUpperCase()) : undefined);
  const correction = candidate && revisionMatches(candidate, item) ? candidate : undefined;
  const skipped = candidate && !correction ? [{ id: candidate.id, reason: `修正记录要求硬件版本 ${candidate.requiresRevision.join(' / ')}，目录条目无法确认是同一版本，不合并规格` }] : null;
  let specs = { ...item.specs, ...correction?.specs, ...overrides[item.id]?.specs };
  // 2.3.0：温度测试是追加的证据，不覆盖目录或修正记录中已有的测试
  const tests = [item.specs, correction?.specs, overrides[item.id]?.specs].flatMap(s => s?.thermalTests ?? []);
  if (tests.length) specs.thermalTests = tests;
  if (item.category === 'RAM' && (correction?.specs?.capacityGB || overrides[item.id]?.specs?.capacityGB)) {
    delete specs.capacityConflict;
  }
  // Platform ceiling is a general rule, not a model-specific recommendation.
  if (item.category === 'MOTHERBOARD' && /^(?:AMD\s*)?A520$/i.test(specs.chipset ?? '')) {
    specs.pcieGen = 3;
    if (specs.gpuPcieLink) specs.gpuPcieLink = { ...specs.gpuPcieLink, gen: Math.min(specs.gpuPcieLink.gen, 3) };
    if (specs.m2Links) specs.m2Links = specs.m2Links.map(l => ({ ...l, gen: Math.min(l.gen, 3) }));
  }
  const evidence = [...(specs.specEvidence ?? []), ...(correction ? [{ sourceUrl: correction.sourceUrl, verifiedOn: corrections.verifiedOn, kind: 'manufacturer-spec', note: correction.reason }] : []), ...(overrides[item.id] ? [overrides[item.id].measurement
    ? { kind: 'user-measurement', method: overrides[item.id].measurement.method, measuredAt: overrides[item.id].measurement.measuredAt, note: overrides[item.id].note }
    : { sourceUrl: overrides[item.id].sourceUrl, kind: 'manual', note: overrides[item.id].note, verifiedOn: overrides[item.id].updatedAt }] : [])];
  if (evidence.length) specs.specEvidence = evidence;
  const summary = item.category === 'RAM' && item.rawParams && specs.capacityGB ? ramSummary(specs)
    : item.category === 'CASE' ? [specs.supportedBoardFormats?.join('/'), `显卡限长 ${specs.maxGpuLengthMm ?? '?'}mm`, `散热限高 ${specs.maxCoolerHeightMm ?? '?'}mm`, `冷排 ≤${specs.maxRadiatorMm ?? '?'}mm`].filter(Boolean).join(' · ')
    : item.category === 'MOTHERBOARD' ? [specs.socket, specs.chipset, specs.memoryType, boardFormat(specs.formFactor), specs.pcieGen ? `PCIe ${specs.pcieGen}.0` : null].filter(Boolean).join(' · ') : item.summary;
  const provenance = correction || overrides[item.id]
    ? fieldProvenance({ ...item, specs }, correction, overrides[item.id], corrections.verifiedOn).filter(p => ['verified', 'user-recorded'].includes(p.verification_status))
    : undefined;
  return { ...item, specs, summary, ...(correction ? { specCorrection: correction } : {}), ...(skipped ? { skippedCorrections: skipped } : {}), ...(provenance ? { fieldProvenance: provenance } : {}) };
}
export function normalizeSpecOverride(input) {
  if (!input?.specs || typeof input.specs !== 'object' || Array.isArray(input.specs)) throw new Error('specs 必须是对象');
  if (!Object.keys(input.specs).length) throw new Error('请填写要修正的规格');
  // 2.3.0：来源二选一：HTTPS 资料链接，或本机实测（写明测量方法与日期，没有链接）。本机实测只代表用户自己的这一件配件
  let sourceUrl = null; let measurement = null;
  if (input.measurement != null) {
    const method = String(input.measurement.method ?? '').trim();
    if (method.length < 4) throw new Error('本机实测需要写明测量方法（如“卷尺量侧板内侧到显卡挡板”）');
    const at = Date.parse(input.measurement.measuredAt);
    if (!Number.isFinite(at) || at > Date.now() + 86400000) throw new Error('本机实测需要有效的测量日期');
    measurement = { by: 'user', method: method.slice(0, 300), measuredAt: new Date(at).toISOString() };
  } else {
    let url;
    try { url = new URL(input.sourceUrl); } catch { throw new Error('修正规格必须带 HTTPS 来源链接，或选择本机实测'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('修正规格必须带 HTTPS 来源链接，或选择本机实测');
    sourceUrl = url.href;
  }
  // 温度测试的来源跟随本次修正：本机实测写入方法与日期（不带链接），资料链接写入 sourceUrl
  if (input.specs.thermalTests != null) {
    if (!Array.isArray(input.specs.thermalTests) || !input.specs.thermalTests.length || input.specs.thermalTests.length > 8) throw new Error('温度测试需要 1 至 8 项');
    input = { ...input, specs: { ...input.specs, thermalTests: input.specs.thermalTests.map(t => {
      const { sourceUrl: _url, source: _source, method: _method, measuredAt: _at, ...rest } = t ?? {};
      return { ...rest, kind: 'measured', ...(measurement ? { source: 'user-measurement', method: measurement.method, measuredAt: measurement.measuredAt } : { sourceUrl }) };
    }) } };
  }
  const allowed = new Set([...Object.keys(hardwareDetails(input.specs)), 'formFactor', 'maxBoardFormFactor', 'pcieGen', 'maxGpuLengthMm', 'maxCoolerHeightMm', 'maxRadiatorMm', 'sockets', 'socket', 'memoryType', 'chipset', 'ratedWatts', 'maxPowerWatts', 'm2Slots', 'heightMm', 'lengthMm', 'boardPowerWatts', 'maxMemoryGB', 'speedMTs']);
  for (const key of Object.keys(input.specs)) if (!allowed.has(key)) throw new Error(`不支持修正字段 ${key}`);
  for (const [key, value] of Object.entries(input.specs)) {
    if (['includedFans', 'expansionSlots', 'heatPipes', 'independentPcieCables', 'requiredFanCostCents'].includes(key) &&
        (!Number.isSafeInteger(value) || value < 0 || (key !== 'requiredFanCostCents' && value > 64))) throw new Error(key + ' 需要非负整数');
    if (/(Mm|Watts)$/.test(key) && (!Number.isFinite(value) || value <= 0 || value > 5000)) throw new Error(key + ' 需要 0 至 5000 之间的正数');
  }
  const template = buildTemplate();
  template.slots[0].part = { model: '规格校验', priceCents: 0, specs: input.specs };
  const validated = normalizeBuild(template).slots[0].part.specs;
  return { specs: validated, sourceUrl, ...(measurement ? { measurement } : {}), note: String(input.note ?? '').slice(0, 1000), updatedAt: new Date().toISOString() };
}
