// 方案卡片（V2 界面）用到的纯展示逻辑：配件简称、兼容状态胶囊、帧率与目标对比。
import type { Check } from './compat';

type Item = { name: string; specs?: object };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const EFFICIENCY: [RegExp, string][] = [
  [/titanium|钛金/i, '钛金'], [/platinum|白金/i, '白金'], [/gold|金牌/i, '金牌'], [/silver|银牌/i, '银牌'], [/bronze|铜牌/i, '铜牌'], [/80\s*\+?\s*plus|80\+|白牌/i, '白牌'],
];

/** 卡片上的配件简称（例如“RTX 5060 Ti 16GB”“R5 7500F”“32GB DDR5 6000”）。识别不了就返回完整名称。 */
export function shortName(slot: string, item: Item): string {
  const s = (item.specs ?? {}) as Record<string, unknown>;
  const name = item.name;
  if (slot === 'cpu') {
    const ryzen = name.match(/(?:Ryzen|锐龙)\s*(\d)\s*(?:PRO\s*)?([0-9]{4,5}[A-Z0-9]*)/i);
    if (ryzen) return `R${ryzen[1]} ${ryzen[2].toUpperCase()}`;
    const core = name.match(/\b(i[3579])[-\s]?(\d{4,5}[A-Z]*)/i);
    if (core) return `${core[1].toLowerCase()}-${core[2].toUpperCase()}`;
    const ultra = name.match(/Ultra\s*(\d)\s*(\d{3}[A-Z]*)/i);
    if (ultra) return `Ultra ${ultra[1]} ${ultra[2].toUpperCase()}`;
    return name;
  }
  if (slot === 'gpu') {
    // 先从名称取具体型号（芯片字段有时只写到系列，如“RX 9000”），取不到再用芯片字段
    const m = name.match(/\b(RTX|GTX|RX|Arc\s*[AB])\s*-?\s*(\d{3,4})\s*(Ti\s*SUPER|Ti|SUPER|XTX|XT|GRE|D)?(?![\w])/i);
    const SUFFIX: Record<string, string> = { tisuper: 'Ti SUPER', ti: 'Ti', super: 'SUPER', xtx: 'XTX', xt: 'XT', gre: 'GRE', d: 'D' };
    const family = m?.[1].replace(/\s+/g, '').toUpperCase().replace(/^ARC/, 'Arc ');
    const fromName = m ? [family!.startsWith('Arc') ? family + m[2] : `${family} ${m[2]}`, m[3] ? SUFFIX[m[3].replace(/\s+/g, '').toLowerCase()] : null].filter(Boolean).join(' ') : '';
    const chip = fromName || (typeof s.chipset === 'string' ? s.chipset.replace(/^(NVIDIA\s+|AMD\s+)?(GeForce|Radeon)\s+/i, '').replace(/^Intel\s+/i, '').trim() : '');
    const gb = num(s.capacityGB);
    return chip ? `${chip}${gb ? ` ${gb}GB` : ''}` : name;
  }
  if (slot === 'ram') {
    const gb = num(s.capacityGB), type = typeof s.memoryType === 'string' ? s.memoryType : '', speed = num(s.speedMTs);
    return gb ? [`${gb}GB`, type, speed].filter(Boolean).join(' ') : name;
  }
  if (slot === 'ssd') {
    const gb = num(s.capacityGB);
    if (!gb) return name;
    const size = gb >= 1000 ? `${+(gb / 1000).toFixed(1)}TB` : `${gb}GB`;
    const nvme = /nvme/i.test(String(s.m2Protocol ?? '')) || /nvme/i.test(String(s.interface ?? '')) || /nvme/i.test(name);
    return `${size}${nvme ? ' NVMe' : /sata/i.test(String(s.interface ?? '')) ? ' SATA' : ''}`;
  }
  if (slot === 'psu') {
    const w = num(s.ratedWatts);
    if (!w) return name;
    const eff = EFFICIENCY.find(([re]) => re.test(String(s.efficiency ?? '')))?.[1];
    return `${w}W${eff ? ` ${eff}` : ''}`;
  }
  return name;
}

export type PillState = 'ok' | 'cond' | 'unknown' | 'fail';

const bare = (label: string) => label.replace(/(待核实|不兼容|（需满足条件）)$/, '');

/**
 * 装机时顺手完成的常规设置（开 XMP / EXPO、开 ReBAR、PCIe 链路降速提示）：卡片上不单独算“需满足条件”，
 * 在胶囊下方注明，详情里照常列出。BIOS 更新要下单前和商家确认，不算常规设置。
 */
export const ROUTINE_CHECKS = new Set(['memorySpeed', 'rebar', 'pcie', 'ssdPcie']);

/** 兼容状态四种用语：✓ 已确认 · ! 需满足条件 · ? 待核实 · ✗ 不兼容 */
export function compatPill(checks: Check[]): { state: PillState; text: string; routine: string[] } {
  const pick = (list: Check[]) => bare(list[0].label) + (list.length > 1 ? `等 ${list.length} 项` : '');
  const routine = checks.filter(c => c.status === 'CONDITIONAL' && ROUTINE_CHECKS.has(c.id)).map(c => bare(c.label));
  const fail = checks.filter(c => c.level === 'error');
  if (fail.length) return { state: 'fail', text: `不兼容 · ${pick(fail)}`, routine };
  const critical = checks.filter(c => (c.status === 'UNKNOWN' && c.critical) || (c.id === 'power' && c.level === 'warn'));
  if (critical.length) return { state: 'unknown', text: `待核实 · ${pick(critical)}`, routine };
  const cond = checks.filter(c => c.status === 'CONDITIONAL' && !ROUTINE_CHECKS.has(c.id));
  if (cond.length) return { state: 'cond', text: `需满足条件 · ${pick(cond)}`, routine };
  const unknown = checks.filter(c => c.status === 'UNKNOWN');
  if (unknown.length) return { state: 'unknown', text: `待核实 · ${pick(unknown)}`, routine };
  return { state: 'ok', text: '兼容性已确认', routine };
}

/** 没有填目标帧率时的默认目标：电竞 / 高刷场景 144，其余 60 */
export function defaultTargetFps(task: string | undefined): number {
  return task === 'esports' || task === 'highRefresh2k' ? 144 : 60;
}

/** 帧率与目标对比：进度条按目标帧率计（超过目标即满格） */
export function fpsAgainstTarget(fps: number, target: number): { percent: number; met: boolean; gap: number } {
  return { percent: Math.max(0, Math.min(100, Math.round((fps / target) * 100))), met: fps >= target, gap: Math.max(0, Math.round(target - fps)) };
}

/** 已保存方案的价格口径：全是目录估算时叫“目录参考价”，含手填 / 核实 / 历史价时如实说明 */
export function savedPriceLabel(sources: (string | undefined)[]): string {
  const real = sources.filter(s => s && s !== 'placeholder');
  if (!real.length || real.every(s => s === 'estimate' || s === 'demo')) return '目录参考价';
  if (real.every(s => s === 'manual' || s === 'verified' || s === 'historical')) return '我的价格 / 实付价';
  return '目录参考价与我的价格混合';
}
