// 统一兼容性结果（2.2.5）。
//
// 2.2.4 的根因：calculateBuild 同时输出两套互不相关的结果——
//   旧字段（compatibility.bios / power / gpuPowerConnector / …）由 builds.mjs 里另一套简化规则计算：
//     bios 固定写 'unknown'；power 只用 CPU + 显卡峰值 + 75W；gpuPowerConnector 只看 psu.native16Pin（电源只公布原生线材额定、
//     ATX 3.x 接口字段时仍是 warning）；
//   新字段（compatibility.overall / checks）由 compat-rules.evaluateBuild 计算（推荐页、配置页使用）。
// 同一套配置在推荐页显示 gpuPower PASS，在保存 / 导出的旧字段里却是 warning。
//
// 现在只有一个标准结果：evaluateBuild 的检查列表 + overallStatus。旧字段全部由标准检查派生（legacyFields），
// 推荐、配置编辑、保存、导出、导入、报告汇总都从同一个函数得到结果，旧字段只为兼容旧格式保留，不再独立计算。
import { evaluateBuild, overallStatus, powerEstimate, riskSummary } from './compat-rules.mjs';
import { COMPATIBILITY_VERSION } from './version.mjs';

const LEGACY_STATUS = { PASS: 'pass', FAIL: 'conflict', CONDITIONAL: 'conditional', UNKNOWN: 'unknown', NOT_APPLICABLE: 'not_applicable' };
const legacyStatus = check => (check ? LEGACY_STATUS[check.status] ?? 'unknown' : 'not_applicable');

/**
 * 标准兼容性结果。parts：{ CPU, GPU, … } 每项 { name, specs, mpn? } 或 null；opts 同 evaluateBuild。
 * 返回 { version, overall, checks, risk, legacy }，legacy 为旧字段（由 checks 派生）。
 */
export function standardCompatibility(parts, opts = {}) {
  const checks = evaluateBuild(parts, opts);
  return { version: COMPATIBILITY_VERSION, overall: overallStatus(checks), checks, risk: riskSummary(checks), legacy: legacyFields(checks, parts, opts) };
}

/** 旧字段（format 1 时代的 compatibility.*）由标准检查派生：status 与标准状态一一对应，并附 standardStatus 与检查 ID */
export function legacyFields(checks, parts = {}, { igpu = false } = {}) {
  const by = id => checks.find(c => c.id === id);
  const s = slot => parts[slot]?.specs ?? null;
  const ref = (id, extra = {}) => { const c = by(id); return { status: legacyStatus(c), standardStatus: c?.status ?? 'NOT_APPLICABLE', checkId: id, ...extra }; };
  const p = s('CPU') ? powerEstimate(s('CPU'), igpu ? null : s('GPU'), { igpu }) : null;
  const gpu = igpu ? null : s('GPU');
  const pc = s('CASE'); const cooler = s('COOLER');
  return {
    cpuSocket: legacyStatus(by('socket')),
    memoryType: legacyStatus(by('memoryType')),
    bios: legacyStatus(by('bios')),
    power: ref('psuWatts', { estimatedLoadWatts: p?.load ?? null, recommendedWatts: p?.recommended ?? null, calculatedWatts: p?.calculated ?? null, policyFloorWatts: p?.policyFloor ?? null,
      ratedWatts: s('PSU')?.ratedWatts ?? null, gpuRecommendedWatts: p?.manufacturer ?? null }),
    gpuClearance: ref('gpuLength', { sizeMm: gpu?.lengthMm ?? null, limitMm: pc?.maxGpuLengthMm ?? null }),
    coolerClearance: ref('coolerHeight', { sizeMm: cooler?.heightMm ?? null, limitMm: pc?.maxCoolerHeightMm ?? null }),
    radiatorClearance: ref('radiator', { sizeMm: cooler?.radiatorSizeMm ?? null, limitMm: pc?.maxRadiatorMm ?? null }),
    boardFit: ref('boardFit', { formFactor: s('MOTHERBOARD')?.formFactor ?? null, maxFormFactor: pc?.maxBoardFormFactor ?? null }),
    gpuPowerConnector: ref('gpuPower', { required: gpu?.gpuPowerConnector ?? null, detail: by('gpuPower')?.detail ?? null }),
  };
}

/** 旧字段与标准检查是否一致（导出 / 测试用的自检） */
export function legacyConsistent(compatibility) {
  const pairs = [['cpuSocket', 'socket'], ['memoryType', 'memoryType'], ['bios', 'bios'], ['power', 'psuWatts'], ['gpuClearance', 'gpuLength'],
    ['coolerClearance', 'coolerHeight'], ['radiatorClearance', 'radiator'], ['boardFit', 'boardFit'], ['gpuPowerConnector', 'gpuPower']];
  const mismatches = [];
  for (const [legacy, id] of pairs) {
    const field = compatibility[legacy];
    const status = typeof field === 'string' ? field : field?.status;
    const check = compatibility.checks?.find(c => c.id === id);
    if (status !== legacyStatus(check)) mismatches.push({ legacy, checkId: id, legacyStatus: status, standardStatus: check?.status ?? 'NOT_APPLICABLE' });
  }
  return mismatches;
}
