// 价格证据治理（2.2.5）。
//
// 2.2.4 的问题：
//   1. 疑似旧价 / 异常低价只对 CPU、内存、电源、SSD（estimateGroup）和显卡（同芯片）检查；主板、散热器、机箱没有任何检查，
//      ROG MAXIMUS Z890 HERO 的 ZOL 参考价 ¥999（同芯片组 ATX 中位 ¥2,799，比同品牌更低端的 TUF Z890-PLUS ¥2,299 还便宜一半以上）
//      作为 medium 可信度进入自动推荐，11 套方案选中。
//   2. 条目的 sourceUrl 是产品规格页（如华硕官网 spec 页），价格来自 ZOL 参考价（zolUrl），但方案里只有一个 url 字段，
//      规格来源与报价来源混在一起；“价格观察时间”只是抓取时间，不是真实报价时间。
//
// 本模块：
//   - priceEvidence(item)：区分规格来源、价格来源、参考价 / 估算价 / 用户报价 / 已核实报价、价格观察时间与真实报价时间，
//     并给出证据等级。等级只由“价格是什么、从哪里来”决定，观察时间更新不会提升等级。
//   - flagPriceAnomalies(items)：主板按两个独立信号同时成立才判为可疑（不使用型号黑名单）：
//       a. 同芯片组、同板型参考价中位数（≥4 个样本）的 60% 以下；
//       b. 规格全面不低于同品牌、同芯片组、同板型的另一型号（供电相数、M.2、内存槽、PCIe 代数，至少一项更高），价格却不到它的 60%。
//     只满足 a 的入门板、只满足 b 的不同板型（ITX 价格本就更高）都不标记。机箱、散热器价格离散度本来就大，没有可比的规格序列，不做此判断。
//   可疑价格保留原始参考价与历史，只标记 possiblyStale + priceAnomaly，自动推荐不再使用（api.forPlans），用户仍可手动选用。

const median = values => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const BOARD_RANK = { 'MINI-ITX': 1, 'MICRO ATX': 2, ATX: 3, EATX: 4 };
const BRAND = { 华硕: 'asus', 微星: 'msi', 技嘉: 'gigabyte', 华擎: 'asrock', 七彩虹: 'colorful', 铭瑄: 'maxsun', 映泰: 'biostar', 精粤: 'jingyue', 昂达: 'onda', 梅捷: 'soyo' };
export function brandOf(item) {
  const m = norm(item.manufacturer);
  if (m) return BRAND[item.manufacturer] ?? m;
  const prefix = Object.keys(BRAND).find(k => String(item.name ?? '').startsWith(k));
  if (prefix) return BRAND[prefix];
  return norm(String(item.name ?? '').split(/\s+/)[0]) || null;
}

const ANOMALY_RATIO = 0.6;
const MIN_PEERS = 4;
const boardFeatures = s => ({ vrmPhases: s.vrmPhases, m2Slots: s.m2Slots, memorySlots: s.memorySlots, pcieGen: s.pcieGen });

/** 主板异常低价：同芯片组同板型中位数 + 同品牌规格序列，两个信号都成立才标记 */
export function flagPriceAnomalies(items) {
  const usable = i => i.category === 'MOTHERBOARD' && i.estimateBasis === 'reference' && i.estimatedPriceCents > 0 && i.specs?.chipset && BOARD_RANK[i.specs.formFactor];
  const groups = new Map();
  for (const i of items) {
    if (!usable(i)) continue;
    const k = `${norm(i.specs.chipset)}:${i.specs.formFactor}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const flagged = new Map();
  for (const [group, list] of groups) {
    if (list.length < MIN_PEERS) continue;
    const peerMedian = median(list.map(i => i.estimatedPriceCents));
    for (const i of list) {
      if (i.estimatedPriceCents >= peerMedian * ANOMALY_RATIO) continue;
      const brand = brandOf(i);
      const fi = boardFeatures(i.specs);
      const dominated = list.find(j => {
        if (j === i || brandOf(j) !== brand || !(i.estimatedPriceCents < j.estimatedPriceCents * ANOMALY_RATIO)) return false;
        const fj = boardFeatures(j.specs);
        const keys = Object.keys(fi).filter(k => fi[k] != null && fj[k] != null);
        return keys.length >= 2 && keys.every(k => fi[k] >= fj[k]) && keys.some(k => fi[k] > fj[k]);
      });
      if (!dominated) continue;
      flagged.set(i.id, {
        reason: 'below-peer-median-and-brand-line',
        detail: `参考价 ¥${i.estimatedPriceCents / 100} 低于同芯片组同板型（${group}，${list.length} 个样本）中位数 ¥${peerMedian / 100} 的 ${ANOMALY_RATIO * 100}%，且规格不低于同品牌“${dominated.name}”（¥${dominated.estimatedPriceCents / 100}）却不到其价格的 ${ANOMALY_RATIO * 100}%；判为可疑价格（可能是配件 / 二手 / 错误条目），不进入自动推荐。`,
        peerGroup: group, peerCount: list.length, peerMedianCents: peerMedian, ratio: +(i.estimatedPriceCents / peerMedian).toFixed(2),
        brandReference: { id: dominated.id, name: dominated.name, priceCents: dominated.estimatedPriceCents },
      });
    }
  }
  if (!flagged.size) return items;
  return items.map(i => (flagged.has(i.id) ? { ...i, possiblyStale: true, priceAnomaly: flagged.get(i.id) } : i));
}

// 证据等级（高 → 低）。只由价格本身的性质决定；observedAt / quotedAt 只作说明，不参与等级。
export const PRICE_EVIDENCE_LEVELS = ['verified_quote', 'paid_order', 'user_quote', 'reference', 'estimate', 'suspect', 'none'];
const ESTIMATE_BASES = new Set(['spec-median', 'chip-median', 'model', 'class-median', 'series-low']);

/** 规格页：与条目规格来源同一 URL，或厂商官网的产品 / 规格页（不是销售页） */
export function isSpecPageUrl(url, item = {}) {
  if (!url) return false;
  if (item.sourceUrl && url === item.sourceUrl && item.dataSource !== 'zol') return true;
  try {
    const u = new URL(url);
    if (/^(www\.)?huntkey\.cn$/i.test(u.hostname) && u.pathname.startsWith('/product/')) return true;
    if (/^(detail|product)\.zol\.com\.cn$/i.test(u.hostname)) return true;
    return /(^|\.)(xfx|jginyue|huntkey|asus|rog\.asus|msi|gigabyte|asrock|amd|intel|nvidia|colorful|maxsun|deepcool|thermalright|coolermaster|corsair|seasonic|lian-li|nzxt)\.com(\.cn)?$/i.test(u.hostname)
      && !/(shop|store|buy)/i.test(u.hostname + u.pathname);
  } catch { return false; }
}

/**
 * 条目的价格证据：
 *   specSourceUrl     产品规格来源（不能作为报价来源）
 *   priceSourceUrl    价格来源页面（ZOL 参考价页 / 用户填写的商品页）；没有时为 null
 *   priceKind         verified_quote（用户记录的已核实报价，有真实报价时间与非规格页链接）/ user_quote（用户手动价）/
 *                     reference（ZOL 参考价，非实时报价）/ estimate（同规格 / 同类估算）/ none
 *   level             证据等级；可疑价格为 suspect（无论来源）
 *   observedAt        价格被观察（抓取 / 录入）的时间；quotedAt 真实报价时间（只有已核实报价才有）
 */
export function priceEvidence(item) {
  const record = item.priceRecord ?? null;
  const specSourceUrl = item.sourceUrl ?? null;
  let priceKind = 'none'; let priceSourceUrl = null; let priceSourceType = null; let observedAt = null; let quotedAt = null; const notes = [];
  if (record) {
    const url = record.sourceUrl ?? null;
    const specUrl = isSpecPageUrl(url, item);
    if (record.priceType === 'paid') {
      priceKind = 'paid_order';
      notes.push(record.sourceName + '，历史交易，不代表现货或当前售价');
    } else if (record.priceType === 'verified' && record.quotedAt && url && !specUrl) { priceKind = 'verified_quote'; quotedAt = record.quotedAt; }
    else {
      priceKind = 'user_quote';
      if (record.priceType === 'verified') notes.push(specUrl ? '记录的链接是产品规格页，不是销售报价，按用户手动价处理' : '缺少真实报价时间或商品链接，按用户手动价处理');
    }
    priceSourceUrl = specUrl ? null : url; priceSourceType = record.priceType === 'paid' ? record.platform : 'user'; observedAt = record.observedAt ?? null;
  } else if (item.estimateBasis === 'reference' && item.referencePriceCents > 0) {
    priceKind = 'reference'; priceSourceType = 'zol-reference'; priceSourceUrl = item.zolUrl ?? (item.dataSource === 'zol' ? item.sourceUrl : null); observedAt = item.priceObservedAt ?? null;
    notes.push('ZOL 参考价，不是实时商城报价');
  } else if (ESTIMATE_BASES.has(item.estimateBasis)) {
    priceKind = 'estimate'; priceSourceType = 'derived'; notes.push(`按 ${item.estimateBasis}（${item.estimateSamples ?? '?'} 个样本）估算，不是该型号的报价`);
  }
  // 异常判断针对目录参考价；用户自己录入的价格不沿用目录价的异常标记
  const suspect = !record && Boolean(item.possiblyStale || item.priceAnomaly || item.priceInvalidation);
  if (suspect && item.priceInvalidation) notes.push(item.priceInvalidation.detail);
  if (suspect && item.priceAnomaly) notes.push(item.priceAnomaly.detail);
  if (suspect && !item.priceInvalidation && !item.priceAnomaly) notes.push('同规格中明显偏低，可能是旧价或错误条目');
  return {
    level: suspect ? 'suspect' : priceKind, priceKind, suspect,
    specSourceUrl, priceSourceUrl, priceSourceType,
    observedAt, quotedAt,
    anomaly: record ? null : item.priceInvalidation ? { reason: 'invalidated', patchId: item.priceInvalidation.patchId, invalidatedValue: item.priceInvalidation.value, currentValue: item.priceInvalidation.currentValue, sourceUrl: item.priceInvalidation.sourceUrl }
      : item.priceAnomaly ?? (item.possiblyStale ? { reason: 'stale-reference' } : null),
    notes,
  };
}

/** 自动推荐可用的价格证据（与 api.forPlans 一致）：已核实 / 用户 / 参考价 / 规格估算；可疑、系列起价、同类粗估不用 */
export const PLAN_ELIGIBLE_LEVELS = new Set(['verified_quote', 'paid_order', 'user_quote', 'reference', 'estimate']);
