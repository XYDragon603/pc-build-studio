import type { UpgradeScores } from '../api/client';
import { parseYuan } from './money';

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
