import type { UpgradeComparison, UpgradeScores } from '../api/client';
import { formatYuan, parseYuan } from './money';

export function resale(prices: Record<string, number | null>, quotes: Record<string,string>, rate: number | null) {
  return Object.fromEntries(Object.entries(prices).map(([slot, price]) => {
    const text = quotes[slot]?.trim();
    const manual = text ? parseYuan(text) : null;
    const amount = text ? (manual != null && manual <= 100000000 ? manual : null)
      : price != null && rate != null && rate >= 0 && rate <= 100 ? Math.round(price * rate / 100) : null;
    return [slot, amount];
  })) as Record<string, number | null>;
}

export function outlay(gross: number, released: string[], offers: Record<string, number | null>) {
  let credit = 0, unknown = 0;
  for (const slot of new Set(released)) {
    if (!Object.hasOwn(offers, slot)) continue; // 核显和原装散热器无独立回收价
    const value = offers[slot];
    if (value == null) unknown++;
    else credit += value;
  }
  return { gross, credit, unknown, net: gross - credit };
}

// 每年的性能需求按固定比例复合增长，任一核心先低于需求即到达边界。
export function horizon(base: UpgradeScores, next: UpgradeScores, demand: number, growth: number, fps?: number) {
  const cpuTarget = (base.CPU ?? 0) * demand / 100;
  const gpuTarget = fps ?? (base.GPU ?? 0) * demand / 100;
  if (!(cpuTarget > 0 && gpuTarget > 0 && next.CPU && next.GPU && growth >= 0)) return '数据不足';
  const cpu = next.CPU / cpuTarget, gpu = next.GPU / gpuTarget;
  const limit = cpu === gpu ? '双项' : cpu < gpu ? 'CPU' : '显卡';
  const ratio = Math.min(cpu,gpu);
  if (ratio < 1) return limit + '未达标';
  if (!growth) return '需求不变时达标';
  const years = Math.log(ratio) / Math.log1p(growth / 100);
  return (years >= 10 ? '≥10 年' : years < 1 ? '不足 1 年' : '约 ' + years.toFixed(1) + ' 年') + ' · ' + limit;
}


const CODE_ORDER = ['CPU', 'GPU', 'MOTHERBOARD', 'RAM', 'SSD', 'PSU', 'COOLER', 'CASE'];
export const CODE_NAMES: Record<string, string> = {
  CPU: 'CPU', GPU: '显卡', MOTHERBOARD: '主板', RAM: '内存', SSD: '硬盘', PSU: '电源', COOLER: '散热器', CASE: '机箱',
};

/** 选中方案相对基准的差价与各项指标变化（提升比例按两者的实际值重算，不直接相减百分比） */
export function compareUpgrades(selected: UpgradeComparison, reference: UpgradeComparison) {
  const delta = selected.totalCents - reference.totalCents;
  const costs = delta === 0 ? '费用相同' : (delta > 0 ? '多花 ' : '节省 ') + formatYuan(Math.abs(delta));
  const details = ['CPU','GPU','RAM','SSD'].flatMap((slot,i) => {
    const a = selected.gains.find(g => g.slot === slot);
    const b = reference.gains.find(g => g.slot === slot);
    const from = b?.value ?? a?.old;
    const to = a?.value ?? b?.old;
    if (from === to) return [];
    const name = ['CPU','显卡','内存','硬盘'][i];
    if (!from || !to) return [name + '缺少可比数据'];
    const gap = i < 2 ? ((to / from - 1) * 100).toFixed(1) + '%' : (to - from) + 'GB';
    return [name + (i < 2 ? ' ' + (a ?? b)?.unit : '') + ' ' + (to > from ? '+' : '') + gap];
  });
  return [costs, ...details].join('，');
}

/** 结论标题：只换一件写“建议只换显卡”，多件按 CPU、显卡、主板…的顺序连起来 */
export function upgradeHeadline(codes: string[], blocked = false) {
  const names = CODE_ORDER.filter(c => codes.includes(c)).map(c => CODE_NAMES[c]);
  if (!names.length) return '暂不建议升级';
  const what = names.length === 1 ? '只换' + names[0] : '换 ' + names.join(' + ');
  return (blocked ? '待核实：' : '建议') + what;
}

/** CPU / 显卡中提升较小的一项（百分比）；两项都没有可比原值时为 null */
export function coreGain(row: UpgradeComparison): number | null {
  const values = row.gains.filter(g => (g.slot === 'CPU' || g.slot === 'GPU') && g.percent != null).map(g => g.percent!);
  return values.length ? Math.min(...values) : null;
}

/**
 * 首推方案：优先不含关键待核实项、且没有“更省且不差”替代的行；关闭多件升级时只看单件。
 * 按 CPU、显卡中较小的提升比较，取最大；相同时取先付更少。都没有可比提升时取第一项单换显卡，再退到第一项。
 * 全部方案都有关键待核实项时，在这些方案里按同一规则挑（界面会标“待核实”，不能直接应用）。
 * 游戏场景（preferGpu）先在换显卡的方案里挑：CPU 和显卡的提升百分比不能直接比较，游戏帧率主要取决于显卡。
 */
export function recommendUpgrade(rows: UpgradeComparison[], allowMulti: boolean, preferGpu = false): number {
  const usable = rows.map((r, i) => ({ r, i })).filter(({ r }) => allowMulti || Object.keys(r.changes).length === 1);
  const ready = usable.filter(({ r }) => !r.blocked);
  const safe = ready.length ? ready : usable;
  const withGpu = safe.filter(({ r }) => r.changes.GPU);
  const group = preferGpu && withGpu.length ? withGpu : safe;
  const pool = group.filter(({ r }) => r.cheaperIndex == null);
  const scored = (pool.length ? pool : group).filter(({ r }) => coreGain(r) != null)
    .sort((a, b) => coreGain(b.r)! - coreGain(a.r)! || a.r.totalCents - b.r.totalCents);
  if (scored.length) return scored[0].i;
  const gpu = group.find(({ r }) => r.changes.GPU && Object.keys(r.changes).length === 1);
  return (gpu ?? group[0])?.i ?? -1;
}

/** 旧件估价的依据：手填、按目录价比例模拟、两者混合，或未填（不抵扣） */
export function resaleBasis(released: string[], quotes: Record<string, string>, offers: Record<string, number | null>, rate: number | null) {
  let manual = 0, simulated = 0;
  for (const slot of released) {
    if (offers[slot] == null) continue;
    if (quotes[slot]?.trim()) manual++; else if (rate != null) simulated++;
  }
  if (manual && simulated) return '手填 + 按目录价 ' + rate + '% 模拟';
  if (manual) return '手填报价';
  if (simulated) return '按目录价 ' + rate + '% 模拟';
  return '未填，不抵扣';
}
