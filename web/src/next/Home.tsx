import { FrameSamples, OnlineGameComparison, OnlineGameSamples } from './OnlineGameSamples';
import { ChevronDown, Database, FileClock, Gamepad2, LayoutGrid, List, Loader2, Monitor, Settings, ShieldAlert, SlidersHorizontal, Sparkles, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type PlanResult, type PriceMode, type RecommendationStrategy } from '../api/client';
import { formatYuan } from '../domain/money';
import { PURPOSES, purposeScenario, type Purpose } from '../domain/purposes';
import type { Build } from '../domain/types';
import { PlanCard } from './PlanCard';
import { PlanDetail } from './PlanDetail';
import type { SlotId } from '../domain/types';
import { defaultTargetFps } from '../domain/planView';

const MIN = 2000;
const MAX = 30000;

export type { Purpose };

export interface PlanGeneration {
  budgetCents: number;
  scenarios: string[];
  /** 这次是否顺带配了外设（显示器、键盘、鼠标） */
  peripherals?: boolean;
  /** 严格预算：每档不得超过本档目标预算，放不下就说明无解 */
  strict?: boolean;
  /** 每档允许超出本档目标的比例；null 不限，0 即严格预算 */
  maxOverPercent?: number | null;
  /** 价格模式：参考估算 / 优先我的价格；是否接受二手、翻新、拆机价 */
  priceMode?: PriceMode;
  allowUsed?: boolean;
  allowModified?: boolean;
  strategy?: RecommendationStrategy;
  workload?: { task?: string; game?: string; targetFps?: number; material?: string; quality?: string; minVramGB?: number; minRamGB?: number; minSsdGB?: number; model?: string; benchmarkId?: string };
  plans: PlanResult[];
}

interface Props {
  budgetYuan: number;
  purpose: Purpose;
  quiet: boolean;
  onBudget: (yuan: number) => void;
  onPurpose: (p: Purpose) => void;
  onQuiet: (q: boolean) => void;
  generation: PlanGeneration | null;
  onPlans: (generation: PlanGeneration) => void;
  onChoose: (plan: PlanResult, generation: PlanGeneration, slot?: SlotId) => void;
  onSavePlan: (plan: PlanResult, generation: PlanGeneration) => Promise<void>;
  onExportPlan: (plan: PlanResult, generation: PlanGeneration) => void;
  draft: Build | null;
  onResume: () => void;
}

export function scenariosOf(purpose: Purpose, quiet: boolean): string[] {
  return [purposeScenario(purpose), ...(quiet ? ['quiet'] : [])];
}

export function Home({ budgetYuan, purpose, quiet, onBudget, onPurpose, onQuiet, generation, onPlans, onChoose, onSavePlan, onExportPlan, draft, onResume }: Props) {
  const [detailId, setDetailId] = useState<PlanResult['id'] | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(String(budgetYuan));
  const [withPeripherals, setWithPeripherals] = useState(generation?.peripherals ?? false);
  const [overPercent, setOverPercent] = useState<number | null>(generation?.maxOverPercent ?? (generation?.strict ? 0 : null));
  const [advanced, setAdvanced] = useState(false);
  const [layout, setLayout] = useState<'card' | 'list'>(() => (localStorage.getItem('nx-plan-layout') === 'list' ? 'list' : 'card'));
  useEffect(() => { localStorage.setItem('nx-plan-layout', layout); }, [layout]);
  const [priceMode, setPriceMode] = useState<PriceMode>(generation?.priceMode ?? 'estimate');
  const [allowUsed, setAllowUsed] = useState(generation?.allowUsed ?? false);
  const [strategy, setStrategy] = useState<RecommendationStrategy>(generation?.strategy ?? 'balanced');
  const [minVram, setMinVram] = useState(String(generation?.workload?.minVramGB ?? ''));
  const [minRam, setMinRam] = useState(String(generation?.workload?.minRamGB ?? ''));
  const [minSsd, setMinSsd] = useState(String(generation?.workload?.minSsdGB ?? ''));
  const [allowModified, setAllowModified] = useState(generation?.allowModified ?? false);
  const [model, setModel] = useState(generation?.workload?.model ?? '');
  const [benchmarkId, setBenchmarkId] = useState(generation?.workload?.benchmarkId ?? '');
  const [benchmarks, setBenchmarks] = useState<Awaited<ReturnType<typeof api.scenarioBenchmarks>>>([]);
  useEffect(() => {
    let active = true;
    void api.scenarioBenchmarks().then(rows => { if (active) setBenchmarks(rows); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const [task, setTask] = useState(generation?.workload?.task ?? '');
  const [game, setGame] = useState(generation?.workload?.game ?? '');
  const [fps, setFps] = useState(String(generation?.workload?.targetFps ?? ''));
  const [material, setMaterial] = useState(generation?.workload?.material ?? '4K');
  const [quality, setQuality] = useState(generation?.workload?.quality ?? '中等');
  const tasks: Record<string, [string, string][]> = { '1080p': [['esports', '电竞网游（高帧率）'], ['aaa1080p', '3A 大作']], game: [['raster', '2K 光栅（通用）'], ['highRefresh2k', '2K 高刷电竞']], '4k': [['raster4k', '4K 光栅'], ['rayTracing', '4K 光追'], ['native4k', '原生渲染'], ['upscaling', '超分辨率'], ['frameGeneration', '帧生成']], creator: [['premiere', 'Premiere Pro'], ['resolve', '达芬奇'], ['capcut', '剪映'], ['blender', 'Blender 渲染']], ai: [['llm', 'LLM 推理'], ['comfyui', 'ComfyUI'], ['aiImage', 'AI 图像生成'], ['aiVideo', 'AI 视频生成'], ['videoEnhancement', 'AI 视频增强'], ['training', '训练'], ['finetuning', '微调']], office: [['office', '办公学习']] };
  const selectedTask = tasks[purpose].some(([id]) => id === task) ? task : tasks[purpose][0][0];
  const matchingBenchmarks = benchmarks.filter(b => b.task === selectedTask);
  const selectedBenchmark = matchingBenchmarks.find(b => b.id === benchmarkId);
  const showFps = purpose === '1080p' || selectedBenchmark?.unit === 'fps-average';
  const workload = { task: selectedTask, ...(selectedBenchmark ? { benchmarkId: selectedBenchmark.id } : {}), ...(purpose === '1080p' ? { game: selectedBenchmark?.game ?? game, quality: selectedBenchmark?.quality ?? quality } : {}), ...(showFps && Number(fps) > 0 ? { targetFps: Number(fps) } : {}), ...(purpose === 'creator' ? { material } : {}), ...(purpose === 'ai' ? { model: selectedBenchmark?.model ?? model, ...(Number(minVram) > 0 ? { minVramGB: Number(minVram) } : {}) } : {}), ...(Number(minRam) > 0 ? { minRamGB: Number(minRam) } : {}), ...(Number(minSsd) > 0 ? { minSsdGB: Number(minSsd) } : {}) };

  const textBudget = (value: string) => {
    const n = Math.round(Number(value.replace(/[^\d]/g, '')));
    return Number.isFinite(n) && n > 0 ? Math.min(MAX, Math.max(MIN, n)) : budgetYuan;
  };
  const commitText = (value: string) => {
    const v = textBudget(value);
    onBudget(v);
    setText(String(v));
    return v;
  };

  const scenarios = scenariosOf(purpose, quiet);
  const current = generation?.budgetCents === textBudget(text) * 100 && generation.scenarios.join(',') === scenarios.join(',')
    && !!generation.peripherals === withPeripherals && (generation.maxOverPercent ?? (generation.strict ? 0 : null)) === overPercent
    && (generation.priceMode ?? 'estimate') === priceMode && !!generation.allowUsed === (priceMode !== 'estimate' && allowUsed)
    && (generation.strategy ?? 'balanced') === strategy && !!generation.allowModified === allowModified && (!generation.workload || JSON.stringify(generation.workload) === JSON.stringify(workload)) ? generation : null;
  const fullPlans = current?.plans.filter(p => !p.infeasible && p.picks.length + Number(p.igpu) + Number(p.stockCooler) === 8) ?? [];
  const lowest = fullPlans.length ? Math.min(...fullPlans.map(p => p.totalCents)) : null;

  const generate = async () => {
    const budgetCents = commitText(text) * 100;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setError(null);
    try {
      const used = priceMode !== 'estimate' && allowUsed;
      const plans = await api.plans({ budgetCents, scenarios, peripherals: withPeripherals ? ['MONITOR', 'KEYBOARD', 'MOUSE'] : [], maxOverPercent: overPercent, priceMode, allowUsed: used, allowModified, strategy, workload }, request.signal);
      if (request.signal.aborted) return;
      onPlans({ budgetCents, scenarios, peripherals: withPeripherals, strict: overPercent === 0, maxOverPercent: overPercent, priceMode, allowUsed: used, allowModified, plans, strategy, workload });
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : '生成方案失败');
    } finally {
      if (pending.current === request) { pending.current = null; setLoading(false); }
    }
  };

  const detailPlan = current && !loading && detailId ? current.plans.find(p => p.id === detailId && !p.infeasible) : undefined;
  if (current && detailPlan) {
    return <PlanDetail plan={detailPlan} budgetCents={current.budgetCents} scenarios={current.scenarios} priceMode={current.priceMode ?? 'estimate'}
      targetFps={current.workload?.targetFps} task={current.workload?.task} onBack={() => setDetailId(null)}
      onEdit={(plan, slot) => onChoose(plan, current, slot)} onSave={plan => onSavePlan(plan, current)} onExport={plan => onExportPlan(plan, current)} />;
  }

  const budgetNow = textBudget(text);
  const usedAllowed = priceMode !== 'estimate';
  return (
    <div className="nx-page nx-home">
      <header className="nx-page-head">
        <h1>方案推荐</h1>
        {draft && <button type="button" className="nx-btn nx-btn-outline nx-head-action" onClick={onResume} title={draft.name}><FileClock size={17} /> 继续草稿</button>}
      </header>
      <form className="nx-panel nx-ask2" onSubmit={e => { e.preventDefault(); void generate(); }}>
        <div className="nx-ask-row">
          <label className="nx-field" htmlFor="nx-budget">
            <span><Database size={17} aria-hidden />预算</span>
            <span className="nx-money">¥ <input id="nx-budget" inputMode="numeric" value={text} onChange={e => setText(e.target.value.replace(/[^\d]/g, ''))} onBlur={e => commitText(e.target.value)} /></span>
          </label>
          <label className="nx-field" htmlFor="nx-purpose">
            <span><Gamepad2 size={17} aria-hidden />使用场景</span>
            <select id="nx-purpose" value={purpose} title={PURPOSES.find(p => p.id === purpose)?.hint} onChange={e => { onPurpose(e.target.value as Purpose); setTask(''); setBenchmarkId(''); setFps(''); }}>
              {PURPOSES.map(p => <option key={p.id} value={p.id} title={p.hint}>{p.label}</option>)}
            </select>
          </label>
          <label className="nx-field" htmlFor="nx-peripherals" title="显示器、键盘、鼠标计入整机总预算">
            <span><Monitor size={17} aria-hidden />外设</span>
            <select id="nx-peripherals" value={withPeripherals ? 'all' : 'none'} onChange={e => setWithPeripherals(e.target.value === 'all')}>
              <option value="none">不含外设</option>
              <option value="all">含显示器、键盘、鼠标</option>
            </select>
          </label>
          <button type="button" className={`nx-btn nx-adv-toggle${advanced ? ' on' : ''}`} aria-expanded={advanced} aria-controls="nx-advanced" onClick={() => setAdvanced(v => !v)}>
            <SlidersHorizontal size={18} aria-hidden />高级选项<ChevronDown size={16} className={advanced ? 'rot' : ''} />
          </button>
          <div className="nx-ask-actions">
            {loading && <button type="button" className="nx-btn nx-btn-outline" onClick={() => pending.current?.abort()}>取消</button>}
            <button type="submit" className="nx-btn nx-btn-primary nx-btn-lg" disabled={loading}>
              {loading ? <Loader2 className="spin" /> : null}生成方案
            </button>
          </div>
        </div>

        {advanced && <div id="nx-advanced" className="nx-advanced">
          <div className="nx-adv-main">
            <span className="nx-adv-title"><Settings size={20} aria-hidden />高级选项</span>
            <div className="nx-field" role="group" aria-labelledby="nx-strategy-label">
              <span id="nx-strategy-label">推荐策略</span>
              <div className="nx-segment">
                {([['balanced', '均衡优先'], ['performance', '性能优先'], ['value', '省钱优先']] as const).map(([id, label]) =>
                  <button type="button" key={id} className={strategy === id ? 'on' : ''} aria-pressed={strategy === id} onClick={() => setStrategy(id)}>{label}</button>)}
              </div>
            </div>
            <label className="nx-field" title="每一档最多超出本档目标的比例。“不超预算”时放不下就说明最低可行预算，而不是给一个超支方案">
              <span>允许超预算</span>
              <select value={overPercent ?? ''} onChange={e => setOverPercent(e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">不限</option>
                <option value="0">不超预算</option>
                {[5, 10, 20].map(v => <option key={v} value={v}>{v}%</option>)}
              </select>
            </label>
            <label className="nx-field nx-switch-field" title={usedAllowed ? '把你录入的二手、翻新、拆机价也纳入；默认只用全新和库存新品' : '二手价来自你录入的价格：先把价格模式改为“优先我的价格”或“订单实付优先”'}>
              <span>允许二手配件</span>
              <input type="checkbox" role="switch" className="nx-switch" disabled={!usedAllowed} checked={usedAllowed && allowUsed} onChange={e => setAllowUsed(e.target.checked)} />
            </label>
            <p className="nx-limit-chip" title="均衡档的上限；省钱档、加强档按各自目标（预算的 80% / 120%）计算">
              {overPercent === null ? '不限上限' : <>均衡档最多 <strong>{formatYuan(Math.floor(budgetNow * 100 * (1 + overPercent / 100)))}</strong></>}
            </p>
          </div>

          <div className="nx-adv-more">
            <label className="nx-field">细分任务<select value={selectedTask} onChange={e => { setTask(e.target.value); setBenchmarkId(''); setFps(''); }}>{tasks[purpose].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            {matchingBenchmarks.length > 0 && <label className="nx-field">对照实测<select value={selectedBenchmark?.id ?? ''} onChange={e => { setBenchmarkId(e.target.value); setFps(''); }}>
              <option value="">通用性能参考</option>
              {matchingBenchmarks.map(b => <option key={b.id} value={b.id}>{b.title ?? b.game ?? b.id}</option>)}
            </select></label>}
            {purpose === '1080p' && <>
              <label className="nx-field">具体游戏<input value={selectedBenchmark?.game ?? game} readOnly={Boolean(selectedBenchmark?.game)} onChange={e => setGame(e.target.value)} maxLength={100} placeholder="例如 CS2" /></label>
              <label className="nx-field">画质<select value={selectedBenchmark?.quality ?? quality} disabled={Boolean(selectedBenchmark?.quality)} onChange={e => setQuality(e.target.value)}>{Array.from(new Set(['低', '中等', '高', '最高', ...(selectedBenchmark?.quality ? [selectedBenchmark.quality] : [])])).map(v => <option key={v}>{v}</option>)}</select></label>
            </>}
            {showFps && <label className="nx-field">目标帧率<input type="number" min={1} max={1000} value={fps} onChange={e => setFps(e.target.value)} placeholder={`默认 ${defaultTargetFps(selectedTask)}`} /></label>}
            {purpose === 'ai' && <>
              <label className="nx-field">模型<input value={selectedBenchmark?.model ?? model} readOnly={Boolean(selectedBenchmark?.model)} maxLength={100} onChange={e => setModel(e.target.value)} /></label>
              <label className="nx-field">最低显存 GB<input type="number" min={1} max={512} value={minVram} onChange={e => setMinVram(e.target.value)} /></label>
            </>}
            {purpose === 'creator' && <label className="nx-field">素材规格<select value={material} onChange={e => setMaterial(e.target.value)}>{['1080p', '4K', '8K'].map(v => <option key={v}>{v}</option>)}</select></label>}
            <label className="nx-field">最低内存<select value={minRam} onChange={e => setMinRam(e.target.value)}>
              <option value="">按用途默认</option>{[16, 24, 32, 48, 64, 96, 128].map(gb => <option key={gb} value={gb}>{gb}GB</option>)}
            </select></label>
            <label className="nx-field" title="默认按用途：办公 / 1080p 512GB，2K / 4K / 剪辑 / AI 1TB；预算够时会考虑更大容量。容量不足的方案会明确标出。">最低硬盘<select value={minSsd} onChange={e => setMinSsd(e.target.value)}>
              <option value="">按用途默认</option>{[['512', '512GB'], ['1000', '1TB'], ['2000', '2TB'], ['4000', '4TB']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
            <label className="nx-field" htmlFor="nx-price-mode" title="参考估算：用中关村参考价和估算价（非实时）。优先我的价格：配件有你在“价格与规格”里录入的价格时用你的，没有的仍用参考估算。">价格模式
              <select id="nx-price-mode" value={priceMode} onChange={e => setPriceMode(e.target.value as PriceMode)}>
                <option value="estimate">目录参考价</option>
                <option value="manual">优先我的价格</option>
                <option value="paid">近 30 天订单实付优先</option>
              </select>
            </label>
            <label className="nx-toggle"><VolumeX size={17} aria-hidden /> 安静优先<input type="checkbox" role="switch" checked={quiet} onChange={e => onQuiet(e.target.checked)} /></label>
            <label className="nx-toggle" title="允许非原厂改装（如 4090 48GB 涡轮）和工程样品参与推荐。这类商品没有原厂保修，稳定性、功耗与规格需要自行核实。默认关闭。">
              <ShieldAlert size={17} aria-hidden /> 允许改装商品<input type="checkbox" role="switch" checked={allowModified} onChange={e => setAllowModified(e.target.checked)} />
            </label>
          </div>
          {!!selectedBenchmark?.frameSamples?.length && <FrameSamples rows={selectedBenchmark.frameSamples} conditions={selectedBenchmark.conditions} sourceUrl={selectedBenchmark.sourceUrl} />}
          {priceMode === 'paid' && <p className="nx-muted">按最近 30 天内最新成交单价估算，缺少成交记录时用目录参考价。历史实付不保证现价。</p>}
          <div className="nx-ask-hints" aria-live="polite">
            <p><strong>{STRATEGY_HINTS[strategy][0]}</strong>：{STRATEGY_HINTS[strategy][1]}</p>
            {TASK_HINTS[selectedTask] && <p><strong>{tasks[purpose].find(([id]) => id === selectedTask)?.[1]}</strong>：{TASK_HINTS[selectedTask]}</p>}
            {matchingBenchmarks.length > 0 && <p><strong>对照实测</strong>：{selectedBenchmark ? `按“${selectedBenchmark.title ?? selectedBenchmark.game ?? selectedBenchmark.id}”的同条件实测比较显卡，没有这项实测的显卡不参与比较；方案卡片显示预计帧率。` : '“通用性能参考”用综合性能指数比较；选一项实测后改按该测试的实测成绩比较（只收录了少数游戏和软件），方案卡片才会显示预计帧率。'}</p>}
            {(purpose === '1080p' || purpose === 'game') && <OnlineGameComparison />}
            {purpose === 'game' && <OnlineGameSamples />}
            <details className="nx-ask-help"><summary>这些选项是什么意思？</summary><dl>{OPTION_HELP.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></details>
          </div>
        </div>}
      </form>
      {error && <p className="nx-error" role="alert">{error}</p>}

      <section className="nx-plans">
        {current && !loading ? (
          <>
            <div className="nx-plans-head">
              <h2>三档方案</h2>
              <span className="nx-muted">{PRICE_LABELS[current.priceMode ?? 'estimate']}</span>
              {lowest !== null && lowest > current.budgetCents && <p className="nx-warning" role="status">本次最低的完整方案约 {formatYuan(lowest)}，超预算 {formatYuan(lowest - current.budgetCents)}。</p>}
              <div className="nx-view-toggle" role="group" aria-label="显示方式">
                <button type="button" className={layout === 'card' ? 'on' : ''} aria-pressed={layout === 'card'} onClick={() => setLayout('card')}><LayoutGrid size={17} aria-hidden />卡片</button>
                <button type="button" className={layout === 'list' ? 'on' : ''} aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={17} aria-hidden />列表</button>
              </div>
            </div>
            <div className={layout === 'list' ? 'nx-plan-list' : `nx-plan-grid n${current.plans.length}`}>
              {current.plans.map(p => <PlanCard key={p.id} plan={p} layout={layout} budgetCents={current.budgetCents} scenarios={current.scenarios}
                targetFps={current.workload?.targetFps} task={current.workload?.task} onChoose={selected => onChoose(selected, current)}
                onDetail={selected => { setDetailId(selected.id); document.querySelector('.nx-main')?.scrollTo?.(0, 0); }} />)}
            </div>
          </>
        ) : (
          <div className="nx-plans-empty">
            {loading ? <Loader2 className="spin" size={36} /> : <Sparkles size={36} />}
            <strong>{loading ? '正在挑配件…' : generation ? '预算、用途或选项已变更，请重新生成方案' : '填好预算和使用场景，点“生成方案”'}</strong>
          </div>
        )}
      </section>
    </div>
  );
}

/** 方案区标题旁的价格口径 */
const PRICE_LABELS: Record<PriceMode, string> = { estimate: '目录参考价（非实时）', manual: '优先你录入的价格，其余为目录参考价', paid: '优先近 30 天订单实付价，其余为目录参考价' };

/** 推荐策略：[名称, 说明]。三种策略在同一档预算内排序方式不同，档位（省钱 / 推荐 / 进阶）决定目标金额 */
const STRATEGY_HINTS: Record<RecommendationStrategy, [string, string]> = {
  value: ['性价比优先', '满足用途要求后尽量省钱，不为用满预算而升级配件；结果常常会剩钱'],
  balanced: ['均衡推荐', '默认。在本档预算内兼顾性能、配件品质和价格；需要先核实安全项（如 16pin 供电线空间）的更强组合不会优先'],
  performance: ['预算内性能优先', '先把钱花在这个用途最看重的部件上（游戏看显卡和 CPU，剪辑看 CPU 多核，AI 看显存），更接近用满预算，也更可能带“需核实”的项目'],
};

/** 细分任务：会调整 CPU / 显卡的侧重或容量要求；没有同条件实测时只是偏好权重 */
const TASK_HINTS: Record<string, string> = {
  esports: '帧率优先，CPU 更容易成为瓶颈，推荐会更重视 CPU',
  aaa1080p: '画面负载更重，推荐会把更多预算放在显卡上（偏好权重，不是实测）',
  raster: '按 2K 综合光栅性能比较，以显卡为主，CPU 不拖后腿即可',
  highRefresh2k: '2K 高刷新率游戏，CPU 权重提高，适合竞技类游戏（偏好权重，不是实测）',
  raster4k: '按 4K 光栅性能比较，几乎全看显卡',
  rayTracing: '光追更吃显卡；有同条件实测时按实测比较',
  native4k: '不开超分的原生 4K，显卡要求最高',
  upscaling: '开 DLSS / FSR 超分，显卡压力比原生 4K 小',
  frameGeneration: '开帧生成，显示帧数更高，但延迟与画质需自行权衡',
  premiere: '以 CPU 多核和显卡硬件编解码为主',
  resolve: '达芬奇更依赖显卡，推荐会把更多预算放到显卡',
  capcut: '剪映以硬件编解码为主，中端配置即可',
  blender: '按 Blender 渲染能力比较',
  llm: '大模型推理主要看显存大小，其次是显卡算力',
  comfyui: 'AI 绘图，显存 ≥12GB 更从容',
  aiImage: 'AI 绘图，显存 ≥12GB 更从容',
  aiVideo: 'AI 视频生成，显存和内存要求很高',
  videoEnhancement: '视频增强 / 插帧，显卡算力为主',
  training: '训练需要大显存和大内存',
  finetuning: '微调需要大显存和大内存',
  office: '办公学习，核显即可',
};

/** 选项说明（首页“这些选项是什么意思？”） */
const OPTION_HELP: [string, string][] = [
  ['整机预算', '输入的总预算。结果给三档：省钱版约 80%、推荐版 100%、进阶版约 120%，便于比较多花或少花钱的差别。'],
  ['使用场景 / 细分任务', '决定推荐看重哪些部件。细分任务会调整 CPU 与显卡的侧重、内存和显存要求。'],
  ['推荐策略', '同一档预算内怎么挑：性价比优先（省钱）、均衡推荐（默认）、预算内性能优先（尽量把钱花在核心性能上）。'],
  ['对照实测', '只有收录了同条件实测的游戏 / 软件才有选项。选中后按该测试的实测成绩比较显卡，没有实测的显卡不参与。'],
  ['最低内存 / 最低硬盘', '容量下限。达不到时方案会写明缺口；“按用途默认”时用各用途的建议值。'],
  ['安静优先', '更看重噪音，散热器和电源要求更高，总价可能上升。'],
  ['顺带配外设', '把显示器、键盘、鼠标也算进预算。'],
  ['允许超预算', '每一档最多超出本档目标的比例。“不超预算”时每档都不超过本档目标，放不下时说明最低可行预算，而不是给出超支方案。'],
  ['价格模式', '目录参考价：中关村参考价和估算价（非实时）。优先我的价格：用你在“价格与规格”录入的价格（可含公开促销价）。近 30 天订单实付优先：用导入的订单成交价。'],
  ['允许二手配件', '只在使用你录入的价格时有效：把你录入的二手、翻新、拆机价也纳入。'],
  ['允许改装商品', '让非原厂改装卡、工程样品参与推荐；没有原厂保修，默认关闭。'],
  ['为什么会剩钱', '性价比和均衡策略不会为了花完预算而加钱；更强的组合若需要核实安全项（多为目录缺资料）或收益很小就不选。想用满预算请选“预算内性能优先”。'],
];
