import { randomUUID } from 'node:crypto';
import { hardwareDetails } from './hardware-specs.mjs';
import { isDeepStrictEqual } from 'node:util';
import { ApiError, invalid } from './api-error.mjs';
import { standardCompatibility } from './compatibility-result.mjs';
import { APP_VERSION, BACKUP_FORMAT, COMPATIBILITY_VERSION, ENGINE_VERSION } from './version.mjs';

export const slotTypes = [
  { id: 'CPU', label: '处理器' }, { id: 'GPU', label: '显卡' },
  { id: 'MOTHERBOARD', label: '主板' }, { id: 'RAM', label: '内存' },
  { id: 'SSD', label: '固态硬盘' }, { id: 'PSU', label: '电源' },
  { id: 'CASE', label: '机箱' }, { id: 'COOLER', label: '散热器' },
];

/** 外设：可选槽位（不要求出现），单独计价，不参与兼容性与“还差几件” */
export const peripheralTypes = [
  { id: 'MONITOR', label: '显示器' }, { id: 'KEYBOARD', label: '键盘' }, { id: 'MOUSE', label: '鼠标' },
];
const peripheralIds = new Set(peripheralTypes.map(type => type.id));

const examples = {
  CPU: ['AMD Ryzen 7 9700X', 145000, { socket: 'AM5' }, 'AM5 · 盒装'],
  MOTHERBOARD: ['B650M WIFI', 79900, { socket: 'AM5', memoryType: 'DDR5' }, 'AM5 · DDR5'],
  RAM: ['DDR5 6000 32GB', 49900, { memoryType: 'DDR5' }, '16GB × 2'],
  SSD: ['NVMe SSD 1TB', 39900],
  PSU: ['650W 金牌全模组', 39900, { ratedWatts: 650 }],
  CASE: ['mATX 静音机箱', 24900],
  COOLER: ['双塔风冷散热器', 14900],
};

export function buildTemplate(preset) {
  const demo = preset === 'demo';
  return {
    name: demo ? '2K 游戏主机' : '新建装机方案',
    budgetCents: demo ? 800000 : 0,
    scenarios: demo ? ['2k', 'quiet'] : [],
    slots: slotTypes.map(({ id, label }) => {
      const sample = demo ? examples[id] : null;
      return { id, label, locked: demo && id === 'CPU', part: sample ? {
        model: sample[0], spec: sample[3] ?? '', priceCents: sample[1], quantity: 1, priceSource: 'demo',
        note: '', url: null, specs: sample[2] ?? {},
      } : null };
    }),
  };
}

function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(field + ' 必须为对象');
  return value;
}

function string(value, field, max, optional = false) {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw invalid(field + ' 必须为长度符合要求的字符串');
  }
  return value.trim();
}

function integer(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalid(field + ' 必须为 ' + min + ' 到 ' + max + ' 之间的整数');
  }
  return value;
}

function partUrl(value) {
  if (value == null || value === '') return null;
  try {
    const url = new URL(string(value, 'part.url', 2048));
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    return url.href;
  } catch {
    throw invalid('part.url 必须为 HTTPS 商品链接');
  }
}

function normalizePart(value) {
  if (value === null) return null;
  const part = object(value, 'part');
  const inputSpecs = object(part.specs ?? {}, 'part.specs');
  const specs = {};
  try { Object.assign(specs, hardwareDetails(inputSpecs)); } catch (error) { throw invalid(error.message); }
  // 板型（主板 formFactor、机箱 maxBoardFormFactor）与显卡供电口按大写保存
  for (const field of ['socket', 'memoryType', 'formFactor', 'maxBoardFormFactor', 'gpuPowerConnector']) {
    if (inputSpecs[field] != null) specs[field] = string(inputSpecs[field], 'part.specs.' + field, 32).toUpperCase();
  }
  if (inputSpecs.native16Pin != null) {
    if (typeof inputSpecs.native16Pin !== 'boolean') throw invalid('part.specs.native16Pin 必须为布尔值');
    specs.native16Pin = inputSpecs.native16Pin;
  }
  // 尺寸为整数毫米：显卡长度、散热器高度，以及机箱的显卡限长、散热器限高
  for (const field of ['maxPowerWatts', 'ratedWatts', 'recommendedPsuWatts', 'lengthMm', 'heightMm', 'maxGpuLengthMm', 'maxCoolerHeightMm', 'radiatorSizeMm', 'maxRadiatorMm']) {
    if (inputSpecs[field] != null) specs[field] = integer(inputSpecs[field], 'part.specs.' + field, 1, 5000);
  }
  // 兼容性规则（compat-rules.mjs）用到的字段：类型、范围都校验，不认识的字段丢弃
  for (const field of ['chipset']) {
    if (inputSpecs[field] != null) specs[field] = string(inputSpecs[field], 'part.specs.' + field, 64).toUpperCase();
  }
  for (const field of ['integratedGraphics', 'atxVersion', 'interface']) {
    if (inputSpecs[field] != null) specs[field] = string(inputSpecs[field], 'part.specs.' + field, 80, true);
  }
  for (const field of ['pcie8Count', 'pcie6Count', 'pin16Count', 'memorySlots', 'm2Slots', 'pcieGen', 'vrmPhases', 'modules']) {
    if (inputSpecs[field] != null) specs[field] = integer(inputSpecs[field], 'part.specs.' + field, 0, 64);
  }
  for (const field of ['maxMemoryGB', 'capacityGB', 'speedMTs', 'boardPowerWatts']) {
    if (inputSpecs[field] != null) specs[field] = integer(inputSpecs[field], 'part.specs.' + field, 1, 100000);
  }
  for (const field of ['videoOutputs', 'needsResizableBar']) {
    if (inputSpecs[field] != null) {
      if (typeof inputSpecs[field] !== 'boolean') throw invalid('part.specs.' + field + ' 必须为布尔值');
      specs[field] = inputSpecs[field];
    }
  }
  if (inputSpecs.rail12vAmps != null) {
    if (typeof inputSpecs.rail12vAmps !== 'number' || !(inputSpecs.rail12vAmps > 0 && inputSpecs.rail12vAmps < 1000)) throw invalid('part.specs.rail12vAmps 无效');
    specs.rail12vAmps = inputSpecs.rail12vAmps;
  }
  if (inputSpecs.rail12vSplitAmps != null) {
    if (!Array.isArray(inputSpecs.rail12vSplitAmps) || inputSpecs.rail12vSplitAmps.length > 4 || !inputSpecs.rail12vSplitAmps.every(a => typeof a === 'number' && a > 0 && a < 1000)) throw invalid('part.specs.rail12vSplitAmps 无效');
    specs.rail12vSplitAmps = inputSpecs.rail12vSplitAmps;
  }
  if (inputSpecs.powerPins != null) {
    const p = object(inputSpecs.powerPins, 'part.specs.powerPins');
    const pins = {};
    for (const k of ['pin6', 'pin8', 'pin16']) if (p[k] != null) pins[k] = integer(p[k], 'part.specs.powerPins.' + k, 0, 4);
    if (p.none != null) { if (typeof p.none !== 'boolean') throw invalid('part.specs.powerPins.none 必须为布尔值'); pins.none = p.none; }
    specs.powerPins = pins;
  }
  if (inputSpecs.sockets != null) {
    if (!Array.isArray(inputSpecs.sockets) || inputSpecs.sockets.length > 30 || !inputSpecs.sockets.every(x => typeof x === 'string' && x.length <= 20)) throw invalid('part.specs.sockets 无效');
    specs.sockets = inputSpecs.sockets.map(x => x.trim().toUpperCase());
  }
  const priceSource = part.priceSource ?? 'manual';
  // estimate：按目录参考价估算，计入合计但界面单独标注；placeholder（2.2.5）：核显 / 原装散热这类不需购买的占位项，不是用户报价
  if (!PRICE_SOURCES.includes(priceSource)) throw invalid('part.priceSource 必须为 manual、demo、estimate、verified、historical 或 placeholder');
  const origin = part.origin ?? null;
  if (origin != null && !PART_ORIGINS.includes(origin)) throw invalid('part.origin 无效');
  const catalogId = part.catalogId == null || part.catalogId === '' ? null : string(part.catalogId, 'part.catalogId', 120);
  if (catalogId && !/^[a-z0-9-]+$/.test(catalogId)) throw invalid('part.catalogId 格式无效');
  return {
    model: string(part.model, 'part.model', 160),
    // 展示用的简短规格，例如“AM5 · 盒装”；不参与兼容性计算
    spec: string(part.spec ?? '', 'part.spec', 120, true),
    priceCents: part.priceCents == null ? null : integer(part.priceCents, 'part.priceCents', 0, 100000000),
    quantity: integer(part.quantity ?? 1, 'part.quantity', 1, 99),
    priceSource,
    catalogId,
    note: string(part.note ?? '', 'part.note', 1000, true),
    url: partUrl(part.url),
    specs,
    ...(origin ? { origin } : {}),
    ...(part.priceRangeCents != null ? { priceRangeCents: priceRange(part.priceRangeCents) } : {}),
    ...(part.priceEvidence != null ? { priceEvidence: normalizePriceEvidence(part.priceEvidence) } : {}),
  };
}

// 2.2.5：价格来源与配件来源。auto-accessory = 推荐生成的必需附件（估算单价 × 数量），user = 用户手动添加，catalog = 目录配件，placeholder = 核显 / 原装散热占位
const PRICE_SOURCES = ['manual', 'demo', 'estimate', 'verified', 'historical', 'placeholder'];
const PART_ORIGINS = ['catalog', 'auto-accessory', 'user', 'placeholder'];
const EVIDENCE_LEVELS = ['verified_quote', 'paid_order', 'user_quote', 'reference', 'estimate', 'suspect', 'none'];

function priceRange(value) {
  if (!Array.isArray(value) || value.length !== 2) throw invalid('part.priceRangeCents 必须为 [下限, 上限]');
  const [lo, hi] = value.map((v, i) => integer(v, `part.priceRangeCents[${i}]`, 0, 100000000));
  if (lo > hi) throw invalid('part.priceRangeCents 下限不能大于上限');
  return [lo, hi];
}

function httpsOrNull(value, field) {
  if (value == null || value === '') return null;
  try {
    const u = new URL(string(value, field, 2048));
    if (u.protocol !== 'https:') throw new Error();
    return u.href;
  } catch { throw invalid(field + ' 必须为 HTTPS 链接'); }
}

function timeOrNull(value, field) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) throw invalid(field + ' 不是有效时间');
  return new Date(value).toISOString();
}

/** 价格证据（规格来源与报价来源分开；等级由价格性质决定，不由时间决定） */
function normalizePriceEvidence(value) {
  const e = object(value, 'part.priceEvidence');
  if (!EVIDENCE_LEVELS.includes(e.level)) throw invalid('part.priceEvidence.level 无效');
  if (e.priceKind != null && !EVIDENCE_LEVELS.includes(e.priceKind)) throw invalid('part.priceEvidence.priceKind 无效');
  if (e.notes != null && !Array.isArray(e.notes)) throw invalid('part.priceEvidence.notes 必须为数组');
  const notes = (e.notes ?? []).slice(0, 6).map((n, i) => string(n, `part.priceEvidence.notes[${i}]`, 400, true));
  return { level: e.level, priceKind: e.priceKind ?? e.level, suspect: e.suspect === true,
    specSourceUrl: httpsOrNull(e.specSourceUrl, 'part.priceEvidence.specSourceUrl'), priceSourceUrl: httpsOrNull(e.priceSourceUrl, 'part.priceEvidence.priceSourceUrl'),
    priceSourceType: e.priceSourceType == null ? null : string(e.priceSourceType, 'part.priceEvidence.priceSourceType', 40),
    observedAt: timeOrNull(e.observedAt, 'part.priceEvidence.observedAt'), quotedAt: timeOrNull(e.quotedAt, 'part.priceEvidence.quotedAt'), notes };
}

const META_STRINGS = ['appVersion', 'engineVersion', 'compatibilityVersion', 'catalogSnapshotId', 'recommendationTier', 'recommendationStrategy', 'recommendationStatus', 'savedOverall', 'source'];
const META_CENTS = ['originalBudgetCents', 'tierBudgetCents'];
function smallJson(value, field, max) {
  if (value == null) return null;
  object(value, field);
  const text = JSON.stringify(value);
  if (text.length > max) throw invalid(field + ' 超过大小上限');
  return JSON.parse(text);
}

/** 方案元数据（2.2.5，可选）：生成时的版本、数据快照、预算语义、策略、约束、成本区间、性能依据、推荐状态 */
export function normalizeMeta(value) {
  if (value == null) return null;
  const m = object(value, 'meta');
  const out = {};
  for (const k of META_STRINGS) if (m[k] != null) out[k] = string(m[k], 'meta.' + k, 64);
  for (const k of META_CENTS) if (m[k] != null) out[k] = integer(m[k], 'meta.' + k, 0, 100000000);
  if (m.generatedAt != null) out.generatedAt = timeOrNull(m.generatedAt, 'meta.generatedAt');
  if (m.costRange != null) {
    const r = object(m.costRange, 'meta.costRange');
    out.costRange = { lowCents: integer(r.lowCents, 'meta.costRange.lowCents', 0, 100000000), highCents: integer(r.highCents, 'meta.costRange.highCents', 0, 100000000) };
    if (out.costRange.lowCents > out.costRange.highCents) throw invalid('meta.costRange 下限不能大于上限');
  }
  if (m.userConstraints != null) out.userConstraints = smallJson(m.userConstraints, 'meta.userConstraints', 4000);
  if (m.performanceEvidence != null) out.performanceEvidence = smallJson(m.performanceEvidence, 'meta.performanceEvidence', 2000);
  return Object.keys(out).length ? out : null;
}

export function normalizeBuild(input) {
  object(input, '配置');
  if (!Array.isArray(input.slots) || input.slots.length < 8 || input.slots.length > 40) {
    throw invalid('slots 必须包含 8 个标准槽位，最多 40 个槽位');
  }
  const slots = input.slots.map(value => {
    const slot = object(value, 'slot');
    const id = string(slot.id, 'slot.id', 64);
    const standard = slotTypes.find(type => type.id === id) ?? peripheralTypes.find(type => type.id === id);
    if (!standard && !/^custom-[a-z0-9][a-z0-9-]{0,56}$/.test(id)) {
      throw invalid('自定义槽位 ID 必须以 custom- 开头，并仅使用小写字母、数字和连字符');
    }
    if (typeof slot.locked !== 'boolean') throw invalid('slot.locked 必须为布尔值');
    const part = normalizePart(slot.part);
    if (slot.locked && !part) throw invalid('空槽位不能锁定');
    return { id, label: standard?.label ?? string(slot.label, 'slot.label', 50), locked: slot.locked, part };
  });
  const ids = new Set(slots.map(slot => slot.id));
  if (ids.size !== slots.length || !slotTypes.every(type => ids.has(type.id))) {
    throw invalid('标准槽位必须各出现一次，其他槽位 ID 不能重复');
  }
  const scenarios = input.scenarios ?? [];
  if (!Array.isArray(scenarios) || scenarios.length > 8
    || !scenarios.every(key => typeof key === 'string' && /^[a-z0-9][a-z0-9-]{0,31}$/.test(key))
    || new Set(scenarios).size !== scenarios.length) {
    throw invalid('scenarios 必须为最多 8 个不重复的小写标识');
  }
  const meta = normalizeMeta(input.meta);
  return { name: string(input.name, 'name', 80),
    budgetCents: integer(input.budgetCents, 'budgetCents', 0, 100000000), scenarios, slots, ...(meta ? { meta } : {}) };
}

/** 配件尺寸与机箱限值比较；任一缺失为 unknown */
const BOARD_RANK = { 'MINI-ITX': 1, 'MICRO ATX': 2, ATX: 3, EATX: 4 };

/** 主板板型不大于机箱支持的最大板型即可安装；无法识别的板型为 unknown */
export function boardFit(board, maxBoard) {
  const size = BOARD_RANK[board];
  const limit = BOARD_RANK[maxBoard];
  if (!size || !limit) return { status: 'unknown', formFactor: board ?? null, maxFormFactor: maxBoard ?? null };
  return { status: size <= limit ? 'pass' : 'conflict', formFactor: board, maxFormFactor: maxBoard };
}

export function clearance(sizeMm, limitMm) {
  if (!sizeMm || !limitMm) return { status: 'unknown', sizeMm: sizeMm ?? null, limitMm: limitMm ?? null };
  return { status: sizeMm <= limitMm ? 'pass' : 'conflict', sizeMm, limitMm };
}

/** 配置页用占位配件表示“用核显”“用原装散热”（名称与前端 domain/plan.ts 一致） */
const IGPU_MODEL = '使用 CPU 核显';
const STOCK_COOLER_MODEL = 'CPU 原装散热器';

/** 标准兼容性结果（与推荐页、配置页同一规则与同一参数：核显 / 原装散热占位、安静优先） */
export function buildCompatibility(build) {
  const lookup = Object.fromEntries(build.slots.map(slot => [slot.id, slot.part]));
  const igpu = lookup.GPU?.model === IGPU_MODEL;
  const stockCooler = lookup.COOLER?.model === STOCK_COOLER_MODEL;
  const parts = Object.fromEntries(slotTypes.map(({ id }) => [id, lookup[id] && !(id === 'GPU' && igpu) && !(id === 'COOLER' && stockCooler)
    ? { name: lookup[id].model, specs: lookup[id].specs } : null]));
  return standardCompatibility(parts, { igpu, stockCooler, workload: { quiet: (build.scenarios ?? []).includes('quiet') } });
}

/** 重新校验记录：保存时的版本 / 结论与当前运行结果比较；旧备份（无元数据）一律按当前规则重新校验，不沿用保存的结论 */
function revalidation(build, overall) {
  const saved = build.meta ?? null;
  const savedWith = saved && (saved.compatibilityVersion || saved.appVersion)
    ? { appVersion: saved.appVersion ?? null, compatibilityVersion: saved.compatibilityVersion ?? null, catalogSnapshotId: saved.catalogSnapshotId ?? null, overall: saved.savedOverall ?? null } : null;
  const versionChanged = !savedWith || savedWith.compatibilityVersion !== COMPATIBILITY_VERSION;
  const overallChanged = savedWith?.overall != null && savedWith.overall !== overall;
  let note;
  if (!savedWith) note = '保存时没有记录版本（format 1 或 2.2.4 以前的方案），已按当前规则重新校验；不沿用备份中保存的结论';
  else if (versionChanged) note = `保存时兼容性规则 ${savedWith.compatibilityVersion ?? '未知'}，当前 ${COMPATIBILITY_VERSION}，已重新校验${overallChanged ? `：结论由 ${savedWith.overall} 变为 ${overall}` : ''}`;
  else if (overallChanged) note = `规则版本相同，但配件规格或数据变化：结论由 ${savedWith.overall} 变为 ${overall}`;
  else note = '规则版本相同，结论未变';
  return { current: { appVersion: APP_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, overall }, savedWith, versionChanged, overallChanged, note };
}

export function calculateBuild(build) {
  const parts = build.slots.filter(slot => slot.part).map(slot => slot.part);
  const cost = slots => slots.reduce((sum, slot) => sum + (slot.part?.priceCents ?? 0) * (slot.part?.quantity ?? 0), 0);
  // 主机合计（含自定义槽位）与预算比较；外设单独计价
  const totalCents = cost(build.slots.filter(slot => !peripheralIds.has(slot.id)));
  const peripheralCents = cost(build.slots.filter(slot => peripheralIds.has(slot.id)));
  const lookup = Object.fromEntries(build.slots.map(slot => [slot.id, slot.part]));
  // 2.2.5：只有一个标准结果；旧字段由标准检查派生（compatibility-result.mjs），不再用另一套规则独立计算
  const standard = buildCompatibility(build);
  return {
    ...build,
    totals: { totalCents, peripheralCents, grandTotalCents: totalCents + peripheralCents, remainingCents: build.budgetCents - totalCents - peripheralCents,
      unknownPriceCount: parts.filter(part => part.priceCents === null).length,
      filledStandardSlots: slotTypes.filter(type => lookup[type.id]).length },
    compatibility: {
      version: COMPATIBILITY_VERSION,
      // 旧字段（format 1 兼容）：由下方标准检查派生，status 与 standardStatus 一一对应
      legacyDerivedFrom: 'checks',
      ...standard.legacy,
      // 标准结果：五种状态的逐项检查与整机结论（与自动推荐、配置页相同）
      overall: standard.overall,
      checks: standard.checks,
      risk: standard.risk,
      revalidation: revalidation(build, standard.overall),
    },
  };
}

function assertVersion(build, version) {
  integer(version, 'version', 1, Number.MAX_SAFE_INTEGER);
  if (build.version !== version) throw new ApiError(409, 'VERSION_CONFLICT', '配置已更新，请重新载入后保存');
}

function buildId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    throw invalid('方案 ID 无效');
  }
  return value;
}

function timestamp(value) {
  if (typeof value !== 'string' || value.length > 32 || !Number.isFinite(Date.parse(value))) {
    throw invalid('方案时间无效');
  }
  return new Date(value).toISOString();
}

export function normalizeDraft(input) {
  const build = normalizeBuild(input.build);
  if (input.serverId == null && input.version == null) return { build };
  return { build, serverId: buildId(input.serverId), version: integer(input.version, 'version', 1, Number.MAX_SAFE_INTEGER) };
}

export class BuildRepository {
  constructor(store) {
    this.store = store;
    this.pending = Promise.resolve();
  }

  read() {
    return this.store.read('builds.json', {});
  }

  mutate(change) {
    const operation = this.pending.then(() => this.store.withLock('builds.lock', async () => {
      const builds = await this.read();
      const result = change(builds);
      await this.store.write('builds.json', builds);
      return result;
    }));
    this.pending = operation.catch(() => {});
    return operation;
  }

  async list() {
    const builds = Object.values(await this.read());
    return builds.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(build => {
      const { id, name, version, createdAt, updatedAt, budgetCents, totals } = calculateBuild(build);
      return { id, name, version, createdAt, updatedAt, budgetCents, totals };
    });
  }

  async get(id) {
    return calculateBuild(this.find(await this.read(), id));
  }

  /**
   * 用户备份（format 2）：版本元数据 + 方案原始内容（不含计算出的兼容结论：导入后一律按当前规则重新校验）。
   * kind 区分用户保存的备份（user-backup）与开发审核导出（audit-export，含当时的兼容结论快照，仅供审阅）。
   */
  async backup(runtime = {}) {
    return { format: BACKUP_FORMAT, kind: 'user-backup', exportedAt: new Date().toISOString(), appVersion: APP_VERSION, engineVersion: ENGINE_VERSION,
      compatibilityVersion: COMPATIBILITY_VERSION, catalogSnapshotId: runtime.catalogSnapshotId ?? null, builds: Object.values(await this.read()) };
  }

  restore(input) {
    // format 1（2.2.4 及以前）与 2 都接受；更新的格式拒绝（不猜测字段含义）；备份中的 totals / compatibility 一律忽略并重新计算
    if (!Number.isSafeInteger(input.format) || input.format < 1) throw invalid('方案备份文件格式无效');
    if (input.format > BACKUP_FORMAT) throw invalid(`备份格式 ${input.format} 比当前程序支持的 ${BACKUP_FORMAT} 新，请先升级程序`);
    if (input.format === 2 && input.kind != null && !['user-backup', 'audit-export'].includes(input.kind)) throw invalid('备份类型无效');
    if (!Array.isArray(input.builds) || input.builds.length > 200) {
      throw invalid('方案备份文件格式无效');
    }
    const incoming = new Map();
    for (const entry of input.builds) {
      object(entry, '方案');
      const id = buildId(entry.id);
      if (incoming.has(id)) throw invalid('备份中有重复的方案 ID');
      const version = integer(entry.version, 'version', 1, Number.MAX_SAFE_INTEGER);
      const createdAt = timestamp(entry.createdAt);
      const updatedAt = timestamp(entry.updatedAt);
      incoming.set(id, { ...normalizeBuild(entry), id, version, createdAt, updatedAt });
    }
    return this.mutate(builds => {
      const additions = [...incoming].filter(([id]) => !Object.hasOwn(builds, id));
      if (Object.keys(builds).length + additions.length > 200) {
        throw new ApiError(409, 'BUILD_LIMIT', '恢复后会超过本机 200 份方案的上限');
      }
      for (const [id, entry] of additions) builds[id] = entry;
      const restored = additions.map(([, entry]) => calculateBuild(entry));
      return { restored: additions.length, skipped: incoming.size - additions.length, format: input.format,
        kind: input.kind ?? (input.format === 1 ? 'legacy-format-1' : 'user-backup'),
        sourceVersions: { appVersion: input.appVersion ?? null, compatibilityVersion: input.compatibilityVersion ?? null, catalogSnapshotId: input.catalogSnapshotId ?? null },
        revalidated: restored.map(b => ({ id: b.id, name: b.name, overall: b.compatibility.overall, versionChanged: b.compatibility.revalidation.versionChanged,
          overallChanged: b.compatibility.revalidation.overallChanged, note: b.compatibility.revalidation.note })) };
    });
  }

  find(builds, id) {
    if (!Object.hasOwn(builds, id)) throw new ApiError(404, 'BUILD_NOT_FOUND', '没有找到这份配置');
    return builds[id];
  }

  create(input) {
    object(input, '配置');
    const { preset = 'empty' } = input;
    if (!['empty', 'demo'].includes(preset)) throw invalid('preset 必须为 empty 或 demo');
    const defaults = buildTemplate(preset);
    const normalized = normalizeBuild({ ...defaults, ...input });
    return this.mutate(builds => {
      if (Object.keys(builds).length >= 200) throw new ApiError(409, 'BUILD_LIMIT', '本机最多保存 200 份配置');
      const id = randomUUID();
      const date = new Date().toISOString();
      const build = { ...normalized, id, version: 1, createdAt: date, updatedAt: date };
      builds[id] = build;
      return calculateBuild(build);
    });
  }

  replace(id, input) {
    const next = normalizeBuild(input);
    return this.mutate(builds => {
      const previous = this.find(builds, id);
      assertVersion(previous, input.version);
      const slots = new Map(next.slots.map(slot => [slot.id, slot]));
      for (const slot of previous.slots.filter(slot => slot.locked)) {
        const replacement = slots.get(slot.id);
        if (!replacement || slot.label !== replacement.label || !isDeepStrictEqual(normalizePart(slot.part), replacement.part)) {
          throw new ApiError(409, 'SLOT_LOCKED', '请先解锁槽位 ' + slot.label + ' 再编辑或移除');
        }
      }
      const build = { ...previous, ...next, version: previous.version + 1, updatedAt: new Date().toISOString() };
      builds[id] = build;
      return calculateBuild(build);
    });
  }

  remove(id, version) {
    return this.mutate(builds => {
      const build = this.find(builds, id);
      assertVersion(build, version);
      delete builds[id];
    });
  }
}
