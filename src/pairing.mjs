// CPU 与显卡搭配评估（2.3.0）：在同一档预算内，说明当前 CPU / 显卡的取舍和“换件收益”。
//
// 已有的推荐只给出最终组合与综合评分，用户看不到：
//   1. 这个用途更依赖 CPU 还是显卡（1080p 电竞、2K 游戏、剪辑差别很大）；
//   2. 把钱从显卡挪到 CPU（或反过来）会得到什么、失去什么；
//   3. 比较所用的跑分是否同一测试条件——CPU 游戏指数是 1080p 汇总图，显卡指数是 2560×1440 相对性能，
//      剪辑用 Blender Open Data 的 CPU / GPU 渲染分，二者都不是同一台整机在同一条件下的实测。
// 本模块只读推荐引擎已有的候选（本档预算内、已通过兼容检查的完整组合），不改变选择结果。
import { CPU_BALANCE, SCORING_PROFILES } from './scoring-profiles.mjs';

const pct = (a, b) => (a != null && b != null && b !== 0 ? +((a / b - 1) * 100).toFixed(1) : null);
const yuan = cents => `¥${Math.round(cents / 100).toLocaleString('zh-CN')}`;

/** 本用途的 CPU / 显卡指标、名称与测试条件 */
export function pairingMetrics(profile) {
  const gaming = profile.cpuMetric === 'gaming';
  return {
    cpu: gaming
      ? { get: i => i.performance?.gaming?.index ?? null, label: 'CPU 游戏指数', basis: 'TechSpot 1080p 游戏汇总图（9850X3D = 100，配旗舰显卡测得）' }
      : { get: i => i.performance?.blender?.score ?? null, label: 'CPU 多核分', basis: 'Blender Open Data CPU 渲染中位数' },
    gpu: profile.gpuMetric === 'gaming'
      ? { get: i => i?.performance?.gaming?.index ?? null, label: '显卡游戏指数', basis: 'TechPowerUp 2560×1440 相对性能（RTX 5080 Slim OC = 100）' }
      : profile.gpuMetric === 'creator' || profile.gpuMetric === 'ai'
        ? { get: i => i?.performance?.blender?.score ?? null, label: '显卡渲染分', basis: 'Blender Open Data GPU 渲染中位数（OptiX / CUDA / HIP）' }
        : null,
  };
}

/** 本用途更依赖哪一侧：按评分权重给出一句说明 */
export function useCaseEmphasis(key) {
  const p = SCORING_PROFILES[key];
  if (!p) return null;
  const cpu = p.weights.cpu; const gpu = p.weights.gpu;
  const text = {
    '1080p': '1080p 电竞帧率高，CPU 更容易成为瓶颈：评分中 CPU 权重较高，显卡够用后优先保证 CPU',
    '2k': '2K 游戏主要吃显卡：评分以显卡为主，CPU 只需不拖后腿',
    '4k': '4K / 光追几乎全靠显卡：CPU 只需达到搭配下限',
    creator: '剪辑 / 设计以 CPU 多核（编码、特效）为主，显卡负责硬件编解码与 GPU 渲染',
    ai: 'AI 以显卡显存和算力为主，CPU 影响很小',
    office: '办公只看 CPU 与核显',
  }[key] ?? '';
  return { key, label: p.label, cpuWeight: +cpu.toFixed(3), gpuWeight: +gpu.toFixed(3), lean: cpu > gpu ? 'cpu' : gpu > cpu ? 'gpu' : 'even', text };
}

/** 游戏用途的 CPU / 显卡搭配：CPU 游戏指数相对“按显卡档次建议的下限” */
export function balanceStatus(profile, cpu, gpu, key = null) {
  if (profile.cpuMetric !== 'gaming' || !gpu) return null;
  const c = cpu?.performance?.gaming?.index; const g = gpu?.performance?.gaming?.index;
  if (c == null || g == null) return { status: 'unknown', detail: `${c == null ? 'CPU' : '显卡'}缺少游戏指数，无法判断是否匹配` };
  const need = Math.round(CPU_BALANCE.base + CPU_BALANCE.perGpu * g);
  const margin = Math.round(c - need);
  const status = margin < -8 ? 'cpu-limited' : margin > 25 ? 'cpu-surplus' : 'matched';
  const detail = status === 'cpu-limited' ? `CPU 游戏指数 ${c} 低于显卡（指数 ${g}）建议的 ${need}，高帧率时 CPU 可能拖后腿`
    : status === 'cpu-surplus' ? (key === '1080p'
      ? `CPU 游戏指数 ${c} 高于显卡（指数 ${g}）建议的 ${need}：1080p 高帧率主要受 CPU 限制，偏重 CPU 是有意的`
      : `CPU 游戏指数 ${c} 明显高于显卡（指数 ${g}）建议的 ${need}，同预算可考虑把预算挪给显卡`)
      : `CPU 游戏指数 ${c} 与显卡（指数 ${g}）建议的 ${need} 相当，搭配均衡`;
  return { status, cpuIndex: c, gpuIndex: g, recommendedCpuIndex: need, margin, detail };
}

/** 跑分依据：是否同条件、是否换算 / 估算、是否缺失 */
export function evidenceFor(profile, build) {
  const m = pairingMetrics(profile);
  const notes = [];
  const missing = [];
  const cpuV = m.cpu.get(build.cpu); const gpuV = m.gpu ? m.gpu.get(build.gpu) : null;
  if (cpuV == null) missing.push(m.cpu.label);
  if (m.gpu && build.gpu && gpuV == null) missing.push(m.gpu.label);
  for (const [part, perf] of [['CPU', build.cpu?.performance?.gaming], ['显卡', build.gpu?.performance?.gaming]]) {
    if (profile.cpuMetric === 'gaming' && perf?.label) notes.push(`${part}游戏指数为${perf.label === 'estimated' ? '估算' : perf.label === 'converted' ? '换算' : perf.label}值（非原图读数）`);
  }
  const sameCondition = Boolean(build.benchmark);
  if (!sameCondition && m.gpu && build.gpu) {
    notes.unshift(profile.cpuMetric === 'gaming'
      ? '缺少同条件跑分：CPU 指数来自 1080p CPU 榜、显卡指数来自 2K 显卡榜，不是同一整机实测；换件收益为代理估算'
      : '缺少同条件跑分：CPU 与显卡分别来自 Blender CPU / GPU 渲染测试，不代表剪辑软件实际导出时间；换件收益为代理估算');
  }
  if (missing.length) notes.unshift(`缺少${missing.join('、')}，这一侧的换件收益无法量化`);
  return { sameCondition, proxy: !sameCondition, missing, cpuBasis: m.cpu.basis, gpuBasis: m.gpu?.basis ?? null, benchmark: build.benchmark ? { id: build.benchmark.id, title: build.benchmark.title ?? null } : null, notes };
}

/**
 * 搭配评估。best：已选出的整机；pool：本档预算内的完整候选（已通过兼容检查）；objective：当前策略的目标函数。
 * 返回 null 表示用途不涉及独显（办公 / 核显方案）。
 */
/**
 * 阻断项是否是目录层面的数据缺口（2.3.0 散热与机箱复核）：换任何同类配件都无法消除时，说明原因，避免误以为是这件配件本身的问题。
 * gaps：{ coolers, measuredCoolerMaxW, cases, casesWithCableData }（由推荐引擎按本次候选目录统计）
 */
export function gapNote(check, alt, gaps) {
  if (!gaps) return '';
  if (check === 'cpuCooling') {
    const w = alt.cpu?.specs?.maxPowerWatts;
    if (!(gaps.measuredCoolerMaxW >= w)) return `目录 ${gaps.coolers} 款散热器没有覆盖 ${w ?? '该'}W 的实测（厂商标称只按 ≤200W 采用），换任何散热器都无法确认，只能按降功耗方案运行`;
  }
  if (check === 'gpuCable' && gaps.casesWithCableData === 0) return `目录 ${gaps.cases} 款机箱都没有公布 16pin 供电线空间，属于数据缺口，需实测侧板空间`;
  if (check === 'caseAirflow' && gaps.casesWithSystemTest === 0) return `目录机箱都没有整机持续温度实测，>600W 负载只能靠实测确认`;
  return '';
}

export function assessPairing({ best, pool, profile, key, objective, finalists = null, gaps = null }) {
  if (!best?.cpu || !best.gpu || best.igpu) return null;
  const m = pairingMetrics(profile);
  if (!m.gpu) return null;
  const cur = { cpu: m.cpu.get(best.cpu), gpu: m.gpu.get(best.gpu) };
  const describe = b => ({ cpu: b.cpu.name, gpu: b.gpu.name, cpuMetric: m.cpu.get(b.cpu), gpuMetric: m.gpu.get(b.gpu), totalCents: b.total });
  // 每个 CPU × 显卡组合只取当前策略下最好的一套（其余配件随之确定），排除当前组合
  const byPair = new Map();
  for (const b of pool) {
    if (!b.gpu || b.igpu || (b.cpu.id === best.cpu.id && b.gpu.id === best.gpu.id)) continue;
    const k = `${b.cpu.id}|${b.gpu.id}`;
    const prev = byPair.get(k);
    if (!prev || objective(b) > objective(prev)) byPair.set(k, b);
  }
  const pairs = [...byPair.values()];
  const comparable = b => m.cpu.get(b.cpu) != null && m.gpu.get(b.gpu) != null && cur.cpu != null && cur.gpu != null;
  const pickBest = list => list.reduce((a, b) => (!a || objective(b) > objective(a) ? b : a), null);
  const directions = [
    ['cpu-up-gpu-down', '偏重 CPU（显卡降档）', b => comparable(b) && m.cpu.get(b.cpu) > cur.cpu && m.gpu.get(b.gpu) < cur.gpu],
    ['gpu-up-cpu-down', '偏重显卡（CPU 降档）', b => comparable(b) && m.gpu.get(b.gpu) > cur.gpu && m.cpu.get(b.cpu) < cur.cpu],
    ['cpu-up-same-gpu', '同一显卡换更强 CPU', b => comparable(b) && b.gpu.id === best.gpu.id && m.cpu.get(b.cpu) > cur.cpu],
    ['gpu-up-same-cpu', '同一 CPU 换更强显卡', b => comparable(b) && b.cpu.id === best.cpu.id && m.gpu.get(b.gpu) > cur.gpu],
  ];
  const coreOf = b => b.core?.value ?? 0;
  const alternatives = directions.map(([id, label, test]) => {
    const alt = pickBest(pairs.filter(test));
    if (!alt) return null;
    const coreChange = pct(coreOf(alt), coreOf(best));
    const scoreChange = +(alt.score.total - best.score.total).toFixed(1);
    const delta = alt.total - best.total;
    const newBlocks = alt.risk.blockingChecks.filter(c => !best.risk.blockingChecks.includes(c));
    // 未选原因按影响大小排序：新增关键待核实项 → 核心性能下降 → 综合评分下降 → 成本
    const higher = objective(alt) > objective(best);
    const gapText = newBlocks.map(c => gapNote(c, alt, gaps)).filter(Boolean).join('；');
    const why = newBlocks.length ? `会新增关键待核实项（${newBlocks.join('、')}），推荐优先选不增加安全风险的组合${gapText ? `。${gapText}` : ''}`
      : higher ? (finalists && !finalists.has(alt)
        ? '未进入最终比较：跨档不回退规则要求不低于下一档已选的显卡指标（剪辑另要求内存容量不降）'
        : '当前策略目标更高，但最终被安全优先或 CPU 价值守卫等规则替换')
        : coreChange != null && coreChange < 0 ? `按 ${profile.label} 用途核心性能 ${coreChange}%`
          : scoreChange < 0 ? `综合评分低 ${Math.abs(scoreChange)} 分`
            : `${delta > 0 ? `多花 ${yuan(delta)}` : '其他配件取舍'}，当前策略的性价比更低`;
    return { id, label, ...describe(alt), deltaCents: delta, cpuChangePercent: pct(m.cpu.get(alt.cpu), cur.cpu), gpuChangePercent: pct(m.gpu.get(alt.gpu), cur.gpu),
      coreChangePercent: coreChange, scoreChange, newBlockingChecks: newBlocks, why,
      summary: `${label}：${alt.cpu.name} + ${alt.gpu.name}，总价${delta >= 0 ? '多' : '少'} ${yuan(Math.abs(delta))}；${m.cpu.label} ${fmt(pct(m.cpu.get(alt.cpu), cur.cpu))}、${m.gpu.label} ${fmt(pct(m.gpu.get(alt.gpu), cur.gpu))}，核心性能 ${fmt(coreChange)}${newBlocks.length ? `；新增待核实：${newBlocks.join('、')}` : ''}。未选原因：${why}` };
  }).filter(Boolean);
  const evidence = evidenceFor(profile, best);
  const emphasis = useCaseEmphasis(key);
  const balance = balanceStatus(profile, best.cpu, best.gpu, key);
  const summary = [emphasis?.text, balance?.detail, evidence.proxy ? '换件收益按代理指标估算' : '有同测试组实测'].filter(Boolean).join('；');
  return { useCase: emphasis, current: { ...describe(best), cpuLabel: m.cpu.label, gpuLabel: m.gpu.label }, balance, alternatives, evidence, pairsCompared: pairs.length, summary };
}

const fmt = v => (v == null ? '无法比较' : `${v > 0 ? '+' : ''}${v}%`);
