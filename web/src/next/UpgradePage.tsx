import { ArrowLeft, ArrowRight, BarChart3, CalendarClock, Check, Coins, Crosshair, FolderOpen, Gamepad2, Layers, ListChecks, Lock, LockOpen, Monitor, Puzzle, RefreshCw, Server, Sparkles, Tag, Target, Wallet, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type UpgradeComparison, type UpgradeResult, type UpgradeScores } from '../api/client';
import { API_TO_SLOT, fromApi, SLOT_TO_API } from '../api/mapping';
import { SLOT_ICONS } from '../components/icons';
import { buildReducer, type BuildAction } from '../domain/build';
import { catalogToCandidate } from '../domain/catalog';
import { formatYuan } from '../domain/money';
import { accessoryParts, emptyBuild, INTEGRATED_GPU_NAME, STOCK_COOLER_NAME } from '../domain/plan';
import { shortName } from '../domain/planView';
import { SLOTS } from '../domain/slots';
import type { Build, Candidate, SlotId } from '../domain/types';
import { CODE_NAMES, compareUpgrades, coreGain, horizon, outlay, recommendUpgrade, resale, resaleBasis, upgradeHeadline } from '../domain/upgradeEconomics';
import { PartPicker } from './PartPicker';
import { Fold } from './PlanDetail';
import { Thumb } from './Thumb';

const placeholderCandidate = (slot: SlotId, id: string, name: string, spec: string): Candidate => ({
  id, slot, source: 'catalog', name, spec, summarySpec: spec, store: 'other', storeLabel: '', condition: 'new', priceCents: 0, state: 'confirmed', url: null, specs: {},
});
const SCENES: [string, string][] = [['1080p', '1080p 游戏'], ['2k', '2K 游戏'], ['4k', '4K 游戏']];
const CODE_ORDER = ['GPU', 'CPU', 'MOTHERBOARD', 'RAM', 'SSD', 'PSU', 'COOLER', 'CASE'];

type Games = Awaited<ReturnType<typeof api.scenarioBenchmarks>>;
type SavedList = Awaited<ReturnType<typeof api.listBuilds>>;

interface Props {
  pc: Build;
  onPc: (action: BuildAction) => void;
  /** 配置编辑里正在编辑的配置（可直接拿来当原机） */
  current: Build | null;
  /** 把升级后的整机作为一份新配置打开 */
  onApply: (build: Build, label: string) => void;
  onToast: (text: string) => void;
}

const partLabel = (slot: SlotId, b: Build) => {
  const part = b.slots[slot].part;
  return part ? shortName(slot, part) : '';
};

export function UpgradePage({ pc, onPc, current, onApply, onToast }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [budget, setBudget] = useState('3000');
  const [scene, setScene] = useState(() => pc.scenarios.find(s => ['1080p', '2k', '4k'].includes(s)) ?? '2k');
  const [metric, setMetric] = useState('gaming');
  const [targetFps, setTargetFps] = useState('60');
  const [allowMulti, setAllowMulti] = useState(true);
  const [games, setGames] = useState<Games>([]);
  const [saved, setSaved] = useState<SavedList | null>(null);
  const [picker, setPicker] = useState<SlotId | null>(null);
  const pickerDialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ data: UpgradeResult; budgetCents: number; metric: string; fps: number | null } | null>(null);
  const [index, setIndex] = useState(-1);
  const [recommended, setRecommended] = useState(-1);
  const [rate, setRate] = useState<number | null>(null);
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [demand, setDemand] = useState(80);
  const [growth, setGrowth] = useState(10);

  useEffect(() => {
    void api.scenarioBenchmarks().then(rows => setGames(rows.filter(g => g.unit === 'fps-average'))).catch(() => setGames([]));
  }, []);
  useEffect(() => {
    if (picker) pickerDialog.current?.showModal(); else pickerDialog.current?.close();
  }, [picker]);

  const parts: Record<string, string> = {};
  const locked: string[] = [], missing: string[] = [];
  for (const { id, label } of SLOTS) {
    const { part, locked: keep } = pc.slots[id];
    const ref = id === 'gpu' && part?.name === INTEGRATED_GPU_NAME ? 'igpu'
      : id === 'cooler' && part?.name === STOCK_COOLER_NAME ? 'stock' : part?.catalogId;
    if (ref) parts[SLOT_TO_API[id]] = ref; else missing.push(label);
    if (keep) locked.push(SLOT_TO_API[id]);
  }
  const game = metric.startsWith('game-');

  async function analyze() {
    const budgetCents = Math.round(Number(budget) * 100);
    if (!(budgetCents >= 100)) { setError('请填写追加预算'); return; }
    setBusy(true); setError('');
    try {
      const data = await api.upgrades({ compareNew: true, scenario: scene, parts, locked, budgetCents,
        metric: metric === 'blender' ? 'blender' : 'gaming', benchmarkId: game ? metric.slice(5) : undefined });
      const best = recommendUpgrade(data.comparisons, allowMulti, metric !== 'blender');
      setResult({ data, budgetCents, metric, fps: game && Number(targetFps) > 0 ? Number(targetFps) : null });
      setRecommended(best); setIndex(best); setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : '升级分析失败');
    } finally {
      setBusy(false);
    }
  }

  const loadSaved = async (id: string) => {
    if (!id) return;
    try {
      const b = fromApi(await api.getBuild(id));
      onPc({ type: 'load', build: { ...b, id: 'upgrade-pc', serverId: undefined, version: undefined } });
      setResult(null); setStep(1);
      onToast(`已载入“${b.name}”作为原机配置`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : '读取方案失败');
    }
  };

  return (
    <div className="nx-page nx-upgrade">
      <header className="nx-page-head"><h1>{step === 1 ? '旧机升级' : '升级建议'}</h1></header>
      <ol className="nx-steps" aria-label="升级步骤">
        <li className={step === 1 ? 'on' : 'done'}>
          <button type="button" onClick={() => setStep(1)}><span className="nx-step-dot">{step === 2 ? <Check size={18} /> : 1}</span>原机配置</button>
        </li>
        <li className="nx-step-line" aria-hidden><span style={{ width: step === 2 ? '100%' : '55%' }} /></li>
        <li className={step === 2 ? 'on' : ''}>
          <button type="button" disabled={!result} onClick={() => setStep(2)}><span className="nx-step-dot">2</span>升级建议</button>
        </li>
      </ol>

      {step === 1 && <div className="nx-up-setup">
        <section className="nx-panel nx-up-card" aria-labelledby="nx-up-pc">
          <header className="nx-up-card-head">
            <Monitor size={30} aria-hidden />
            <div><h2 id="nx-up-pc">原机配置</h2><p>填写当前电脑的八个主要配件，用于生成针对性的升级建议。勾选“保留”的配件不会被换掉。</p></div>
          </header>
          <div className="nx-up-load">
            <label><FolderOpen size={16} aria-hidden />从我的方案载入
              <select value="" onFocus={() => { if (!saved) void api.listBuilds().then(setSaved).catch(() => setSaved([])); }} onChange={e => void loadSaved(e.target.value)}>
                <option value="">{saved === null ? '选择方案…' : saved.length ? '选择方案…' : '还没有保存的方案'}</option>
                {saved?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {current && SLOTS.some(({ id }) => current.slots[id].part) && <button type="button" className="nx-btn nx-btn-outline" onClick={() => {
              onPc({ type: 'load', build: { ...current, id: 'upgrade-pc', serverId: undefined, version: undefined } });
              setResult(null);
              onToast('已用配置编辑里的配置作为原机');
            }}>用配置编辑里的配置</button>}
          </div>
          <div className="nx-up-rows">
            {SLOTS.map(({ id, label }) => {
              const Icon = SLOT_ICONS[id];
              const { part, locked: keep } = pc.slots[id];
              return <div className="nx-up-row" key={id}>
                <span className="nx-up-row-label"><Icon size={24} strokeWidth={1.6} aria-hidden />{label}</span>
                <button type="button" className={'nx-up-select' + (part ? '' : ' empty')} title={part?.name} onClick={() => setPicker(id)}>
                  <span>{part ? partLabel(id, pc) : '选择配件'}</span><small>{part && part.name !== partLabel(id, pc) ? part.name : ''}</small>
                </button>
                <span className="nx-up-row-tools">
                  {id === 'cooler' && part?.name !== STOCK_COOLER_NAME && <button type="button" className="nx-link" onClick={() => onPc({ type: 'addCandidate', candidate: placeholderCandidate('cooler', 'stock', STOCK_COOLER_NAME, '盒装自带'), priceCents: 0, priceSource: 'manual' })}>原装散热</button>}
                  <button type="button" className={'nx-up-keep' + (keep ? ' on' : '')} disabled={!part} aria-pressed={keep} title={keep ? '保留：升级时不换这件' : '允许更换'} onClick={() => onPc({ type: 'toggleLock', slot: id })}>
                    {keep ? <Lock size={15} /> : <LockOpen size={15} />}保留
                  </button>
                </span>
              </div>;
            })}
          </div>
        </section>

        <section className="nx-panel nx-up-card" aria-labelledby="nx-up-goal">
          <header className="nx-up-card-head">
            <Target size={30} aria-hidden />
            <div><h2 id="nx-up-goal">升级目标</h2><p>设置本次升级的预算与使用目标</p></div>
          </header>
          <form className="nx-up-goals" onSubmit={e => { e.preventDefault(); void analyze(); }}>
            <label className="nx-up-goal"><span><Coins size={22} aria-hidden />追加预算</span>
              <span className="nx-money"><b>¥</b><input type="number" min={1} max={1000000} required value={budget} onChange={e => setBudget(e.target.value)} aria-label="追加预算（元）" /></span>
            </label>
            <label className="nx-up-goal"><span><Gamepad2 size={22} aria-hidden />使用场景</span>
              <select value={scene} onChange={e => setScene(e.target.value)}>{SCENES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </label>
            <label className="nx-up-goal"><span><BarChart3 size={22} aria-hidden />性能依据</span>
              <select value={metric} onChange={e => setMetric(e.target.value)}>
                <option value="gaming">通用游戏指数（不是帧率）</option>
                <option value="blender">Blender 渲染分</option>
                {games.length > 0 && <optgroup label="指定游戏实测（平均 FPS）">{games.map(g => <option key={g.id} value={'game-' + g.id}>{g.title ?? g.game}</option>)}</optgroup>}
              </select>
            </label>
            {game && <label className="nx-up-goal"><span><Crosshair size={22} aria-hidden />目标帧率</span>
              <span className="nx-money"><input type="number" min={1} max={1000} value={targetFps} onChange={e => setTargetFps(e.target.value)} aria-label="目标帧率" /><b>FPS</b></span>
            </label>}
            <label className="nx-up-goal nx-up-switch">
              <span><Puzzle size={22} aria-hidden /><span><strong>允许多件升级</strong><small>可同时换多个配件（如 CPU + 显卡、换平台）</small></span></span>
              <input type="checkbox" role="switch" className="nx-switch" checked={allowMulti} onChange={e => setAllowMulti(e.target.checked)} />
            </label>
            <p className="nx-muted">选游戏只影响显卡对比，CPU 仍用通用游戏指数。没有指定游戏时只显示相对指数，不换算帧率。预算按回收旧件前的付款额筛选。</p>
            {missing.length > 0 && <p className="nx-up-missing">还缺：{missing.join('、')}。核显和盒装散热可分别在显卡列表和散热器行选择。</p>}
            {error && <p role="alert" className="nx-up-missing">{error}</p>}
            <button className="nx-btn nx-btn-primary nx-up-go" disabled={busy || missing.length > 0}><Sparkles size={20} aria-hidden />{busy ? '分析中…' : '分析升级方案'}</button>
          </form>
        </section>
      </div>}

      {step === 2 && result && <Advice
        pc={pc} result={result} index={index} recommended={recommended} allowMulti={allowMulti} onIndex={setIndex}
        rate={rate} setRate={setRate} quotes={quotes} setQuotes={setQuotes}
        demand={demand} setDemand={setDemand} growth={growth} setGrowth={setGrowth}
        onBack={() => setStep(1)} onApply={(choice) => {
          const base = { ...emptyBuild(pc.budgetCents, [scene], `${pc.name && pc.name !== '原机' ? pc.name : '旧机'} · ${upgradeHeadline(Object.keys(choice.changes)).replace(/^建议/, '')}`), slots: pc.slots, custom: pc.custom };
          const replacements = Object.entries(choice.changes).map(([code, item]) => ({ candidate: catalogToCandidate(item, API_TO_SLOT[code]), priceCents: item.estimatedPriceCents! }));
          const next = buildReducer(base, { type: 'applyUpgrade', replacements, accessories: accessoryParts(choice.additionalCosts) });
          if (next === base) { onToast('要换的配件被设为保留，无法应用'); return; }
          onApply(next, choice.label);
        }}
      />}

      <dialog className="nx-up-picker" ref={pickerDialog} aria-label="选择原机配件" onClose={() => setPicker(null)}>
        {picker && <PartPicker key={picker} slot={picker} build={pc} onClose={() => setPicker(null)}
          onPick={item => { onPc({ type: 'addCandidate', candidate: catalogToCandidate(item, picker), priceCents: item.estimatedPriceCents ?? null, priceSource: 'estimate' }); setResult(null); setPicker(null); }}
          onIntegrated={picker === 'gpu' ? () => { onPc({ type: 'addCandidate', candidate: placeholderCandidate('gpu', 'igpu', INTEGRATED_GPU_NAME, '不配独立显卡'), priceCents: 0, priceSource: 'manual' }); setResult(null); setPicker(null); } : undefined}
        />}
      </dialog>
    </div>
  );
}

interface AdviceProps {
  pc: Build;
  result: { data: UpgradeResult; budgetCents: number; metric: string; fps: number | null };
  index: number; recommended: number; allowMulti: boolean; onIndex: (i: number) => void;
  rate: number | null; setRate: (v: number | null) => void;
  quotes: Record<string, string>; setQuotes: (fn: (q: Record<string, string>) => Record<string, string>) => void;
  demand: number; setDemand: (v: number) => void; growth: number; setGrowth: (v: number) => void;
  onBack: () => void; onApply: (choice: UpgradeComparison) => void;
}

function Advice({ pc, result: { data, budgetCents, metric, fps }, index, recommended, allowMulti, onIndex, rate, setRate, quotes, setQuotes, demand, setDemand, growth, setGrowth, onBack, onApply }: AdviceProps) {
  const choice = data.comparisons[index];
  const { scores, prices } = data.current;
  const game = metric.startsWith('game-');
  const offers = resale(prices, quotes, rate);
  const oldName = (code: string) => {
    const slot = API_TO_SLOT[code];
    const part = slot && pc.slots[slot].part;
    return part ? shortName(slot, part) : CODE_NAMES[code] ?? code;
  };
  const rows = data.comparisons.map((r, i) => ({ r, i })).filter(({ r }) => allowMulti || Object.keys(r.changes).length === 1);

  if (!choice) {
    return <section className="nx-panel nx-up-empty">
      <h2>暂未找到可用的升级方案</h2>
      {data.messages.map(m => <p key={m}>{m}</p>)}
      <p>可以提高追加预算、取消部分“保留”、打开“允许多件升级”，或检查原机配件是否有性能数据。</p>
      <button type="button" className="nx-btn nx-btn-outline" onClick={onBack}><ArrowLeft size={16} />修改原机配置与目标</button>
    </section>;
  }

  const codes = CODE_ORDER.filter(c => choice.changes[c]);
  const main = codes[0];
  const released = Object.keys(choice.changes);
  const cost = outlay(choice.totalCents, released, offers);
  const after: UpgradeScores = { ...scores, ...Object.fromEntries(choice.gains.map(g => [g.slot, g.value])) };
  const p1After = choice.gains.find(g => g.slot === 'GPU')?.p1Fps ?? scores.p1Fps;
  const fresh = data.rebuild && outlay(data.rebuild.totalCents, Object.keys(prices), offers);
  const mainGain = choice.gains.find(g => g.slot === main) ?? choice.gains[0];
  const unit = metric === 'blender' ? '渲染分' : '游戏指数';
  const blocked = choice.blocked;
  const warn = choice.warnings;
  const checkNames = warn.map(w => w.split(' · ')[0]).slice(0, 3).join('、') + (warn.length > 3 ? ' 等' : '');

  return <>
    <div className="nx-up-advice">
      <div className="nx-up-main">
        <section className="nx-up-hero" aria-label="升级结论">
          <div>
            <h2>{index === recommended || blocked ? upgradeHeadline(codes, blocked) : upgradeHeadline(codes).replace(/^建议/, '所选方案：')}</h2>
            <div className="nx-up-chips">
              {codes.map(code => <span key={code} className="nx-up-chip-row">
                {codes.length > 1 && <small>{CODE_NAMES[code]}</small>}
                <span className="nx-up-chip old" title={pc.slots[API_TO_SLOT[code]]?.part?.name}>{oldName(code)}</span><ArrowRight size={20} aria-hidden />
                <span className="nx-up-chip new" title={choice.changes[code].name}>{shortName(API_TO_SLOT[code], choice.changes[code])}</span>
              </span>)}
            </div>
            <p className="nx-muted">{choice.label} · {choice.kind}{index === recommended ? (blocked ? ' · 各方案都有关键待核实项，按提升挑出' : ' · 首推') : ''}{choice.extrasAdded.length > 0 && ' · 另含 ' + choice.extrasAdded.map(x => x.name).join('、')}</p>
          </div>
          <Thumb slot={API_TO_SLOT[main]} src={choice.changes[main].imageUrl} size="xl" />
        </section>

        <section className="nx-up-stats" aria-label="费用">
          <div><span><Tag size={20} aria-hidden />新件目录参考价</span><strong>{formatYuan(cost.gross)}</strong><small>含新增附件；预算剩余 {formatYuan(budgetCents - cost.gross)}</small></div>
          <div><span><RefreshCw size={20} aria-hidden />旧件估价</span><strong>{cost.credit ? formatYuan(cost.credit) : '—'}</strong><small>{resaleBasis(released, quotes, offers, rate)}{cost.unknown > 0 && cost.credit > 0 ? `，${cost.unknown} 件未计` : ''}</small></div>
          <div><span><Wallet size={20} aria-hidden />预计净支出</span><strong className="nx-up-net">{formatYuan(cost.net)}</strong><small>先付减旧件估价</small></div>
        </section>

        <div className={'nx-up-status ' + (blocked ? 'fail' : warn.length ? 'unknown' : 'ok')} role="status">
          {blocked ? <X size={20} aria-hidden /> : warn.length ? <ListChecks size={20} aria-hidden /> : <Check size={20} aria-hidden />}
          {blocked ? <span><b>关键规格待核实，暂不能直接应用</b> · 共 {warn.length} 项核对：{checkNames}</span>
            : warn.length ? <span><b>装机前核对 {warn.length} 项</b> · {checkNames}</span>
            : <span><b>兼容性已确认</b> · 原机其余配件可直接沿用</span>}
          {warn.length > 0 && <details><summary>查看</summary>{warn.map((w, i) => <p key={i}>{w}</p>)}</details>}
        </div>
        {data.messages.map(m => <p className="nx-up-note" key={m}>{m}</p>)}
        {choice.cheaperIndex != null && <p className="nx-up-note">第 {choice.cheaperIndex + 1} 项「{data.comparisons[choice.cheaperIndex].label}」对比指标不低，先付少 {formatYuan(choice.totalCents - data.comparisons[choice.cheaperIndex].totalCents)}。
          <button type="button" className="nx-link" onClick={() => onIndex(choice.cheaperIndex!)}>查看更省方案</button></p>}
        {index !== recommended && data.comparisons[recommended] && <p className="nx-up-note">与首推「{data.comparisons[recommended].label}」相比：{compareUpgrades(choice, data.comparisons[recommended])}。<button type="button" className="nx-link" onClick={() => onIndex(recommended)}>回到首推</button></p>}

        <section className="nx-panel nx-up-compare" aria-labelledby="nx-up-compare">
          <h2 id="nx-up-compare"><BarChart3 size={22} aria-hidden />同预算对比</h2>
          <div className="nx-up-compare-body">
            <div className="nx-up-bars">
              <Bars title={game ? '显卡 · 平均 FPS（同组实测）' : `显卡 · ${unit}`} unit={game ? 'FPS' : ''} target={game ? fps : null}
                rows={[['原机', scores.GPU], ['本方案', after.GPU], ['同预算新机', data.rebuild?.scores.GPU]]} />
              <Bars title={`CPU · ${metric === 'blender' ? '渲染分' : '游戏指数'}`} unit="" target={null}
                rows={[['原机', scores.CPU], ['本方案', after.CPU], ['同预算新机', data.rebuild?.scores.CPU]]} />
            </div>
            <div className="nx-up-gain">
              <span><ArrowRight size={18} aria-hidden style={{ transform: 'rotate(-45deg)' }} />{CODE_NAMES[mainGain?.slot ?? ''] ?? ''}预计提升</span>
              <strong>{mainGain?.percent != null ? (mainGain.percent >= 0 ? '+' : '') + Math.round(mainGain.percent) + '%' : '—'}</strong>
              <small>{mainGain?.percent == null ? (mainGain?.unit === 'GB' ? `容量 ${mainGain.old ?? '—'} → ${mainGain.value} GB` : '原机没有可比成绩') : `${mainGain.old} → ${mainGain.value} ${mainGain.unit}`}</small>
            </div>
          </div>
          {game && [scores.p1Fps, p1After, data.rebuild?.scores.p1Fps].some(v => v != null) && <p className="nx-up-p1">
            P1 低帧（第 1 百分位）：原机 {scores.p1Fps ?? '—'} · 本方案 {p1After ?? '—'} · 同预算新机 {data.rebuild?.scores.p1Fps ?? '—'} FPS。可辅助判断卡顿风险，首推和够用年限仍按平均帧。
          </p>}
          <p className="nx-muted">
            {game ? '橙线为你填的目标帧率，✓ 表示达到；' : '指数是相对性能，不是帧率；'}
            同预算新机按相同付款预算独立配齐{data.rebuild ? `（${data.rebuild.scenario} 均衡档，先付 ${formatYuan(data.rebuild.totalCents)}${fresh && fresh.credit ? `，按拆卖全部旧件计净支出 ${formatYuan(fresh.net)}` : ''}${data.rebuild.pending ? '，有待核实项' : ''}）` : '，本次没有可对照的新机'}。
            {data.historical && '所选游戏为历史版本测试。'}不同测试平台的分数不能直接换算为整机提速。
          </p>
        </section>
      </div>

      <aside className="nx-up-side">
        <div className="nx-folds">
          <Fold icon={<Monitor size={20} aria-hidden />} title="原机配置">
            {SLOTS.map(({ id, label }) => <div key={id} className="nx-up-kv"><span>{label}</span><span title={pc.slots[id].part?.name}>{partLabel(id, pc) || '—'}{pc.slots[id].locked && ' · 保留'}</span></div>)}
            <button type="button" className="nx-link" onClick={onBack}>修改原机配置与目标</button>
          </Fold>
          <Fold icon={<Layers size={20} aria-hidden />} title={allowMulti ? '多件升级方案' : '单件升级方案'} extra={`${rows.length} 个`}>
            {rows.map(({ r, i }) => {
              const g = coreGain(r);
              return <button type="button" key={i} className={'nx-up-option' + (i === index ? ' on' : '')} aria-pressed={i === index} onClick={() => onIndex(i)}>
                <span><b>{r.label}</b> · {r.kind}{i === recommended && <em>首推</em>}{r.blocked && <em className="warn">待核实</em>}{r.cheaperIndex != null && <em className="muted">有更省</em>}</span>
                <span>{formatYuan(r.totalCents)} · {g != null ? '+' + Math.round(g) + '%' : r.gains.some(x => x.unit === 'GB') ? '容量' : '无原机对照'}</span>
              </button>;
            })}
            <p className="nx-muted">百分比为 CPU、显卡中提升较小的一项，相对原机。首推按它取最大，相同时取更便宜；排除关键规格待核实和有更省且不差替代的方案。{metric !== 'blender' && '游戏场景先在换显卡的方案里挑（CPU 和显卡的百分比不能直接比较）；原机 CPU 很弱时，请对照“同预算对比”里的 CPU 指数自行判断。'}</p>
          </Fold>
          <Fold icon={<Coins size={20} aria-hidden />} title="旧件估价依据" extra={rate == null ? '手填' : '模拟 ' + rate + '%'}>
            <p>默认不抵扣。可逐件填回收报价（留用填 0），或按目录价比例模拟。手填优先。升级只卖换下的配件；同预算新机按原机全部拆卖。估价与公开促销价、订单实付价无关，不写入价格库。</p>
            <button type="button" className="nx-btn nx-btn-outline" onClick={() => setRate(rate == null ? 30 : null)}>{rate == null ? '按目录价比例模拟' : '关闭模拟，仅用手填'}</button>
            {rate != null && <label className="nx-up-range">回收比例 {rate}%<input type="range" min="0" max="100" value={rate} onChange={e => setRate(+e.target.value)} /></label>}
            {Object.entries(prices).sort(([a], [b]) => Number(!released.includes(a)) - Number(!released.includes(b))).map(([code, price]) => <div className="nx-up-quote" key={code}>
              <span>{oldName(code)}{released.includes(code) && <em>换下</em>}<small>目录参考 {price == null ? '缺价' : formatYuan(price)} → {offers[code] == null ? (quotes[code] ? '金额无效' : '未计') : formatYuan(offers[code]!)}</small></span>
              <input type="number" min="0" max="1000000" step="0.01" placeholder={rate == null ? '报价（元）' : '模拟'} aria-label={oldName(code) + ' 回收报价'} value={quotes[code] ?? ''} onChange={e => setQuotes(q => ({ ...q, [code]: e.target.value }))} />
            </div>)}
          </Fold>
          <Fold icon={<CalendarClock size={20} aria-hidden />} title="预计够用年限">
            {(['原机', '本方案', '同预算新机'] as const).map(label => {
              const values = label === '原机' ? scores : label === '本方案' ? after : data.rebuild?.scores;
              const text = !values ? '无对照' : (label === '本方案' && blocked) || (label === '同预算新机' && data.rebuild?.blocked) ? '待核实'
                : data.historical ? '历史测试，不推算' : horizon(scores, values, demand, growth, game && fps ? fps : undefined);
              return <div key={label} className="nx-up-kv"><span>{label}</span><b>{text}</b></div>;
            })}
            <label className="nx-up-range">{game ? 'CPU ' : ''}当前需求 = 原机性能的 {demand}%<input type="range" min="50" max="200" step="5" value={demand} onChange={e => setDemand(+e.target.value)} /></label>
            <label className="nx-up-range">每年增长 {growth}%<input type="range" min="0" max="50" value={growth} onChange={e => setGrowth(+e.target.value)} /></label>
            <p className="nx-muted">需求逐年复合增长，取 CPU、显卡先低于门槛的时间，最多 10 年。{game && fps ? `显卡门槛为目标 ${fps} FPS。` : ''}只反映性能余量，不预测故障、软件兼容或容量用尽。</p>
          </Fold>
          {data.rebuild && <Fold icon={<Server size={20} aria-hidden />} title="同预算新机明细" extra={formatYuan(data.rebuild.totalCents)}>
            {data.rebuild.picks.map(p => <div className="nx-up-kv" key={p.slot}><span title={p.name}>{API_TO_SLOT[p.slot] ? shortName(API_TO_SLOT[p.slot], { name: p.name, specs: {} }) : p.name}</span><span>{formatYuan(p.priceCents)}</span></div>)}
            {data.rebuild.stockCooler && <p>使用盒装散热器</p>}
            <p className="nx-muted">不沿用原机配件，不含外设。仅供对照，购买前请在“方案推荐”里核实。</p>
          </Fold>}
        </div>
        <button type="button" className="nx-btn nx-btn-primary nx-up-go" disabled={blocked} title={blocked ? '关键规格待核实，暂不能直接应用' : undefined} onClick={() => onApply(choice)}>
          <ListChecks size={20} aria-hidden />查看升级清单<ArrowRight size={18} aria-hidden />
        </button>
        <p className="nx-muted nx-up-apply-note">在配置编辑里打开一份换好配件的新配置，原机配置保持不变。</p>
      </aside>
    </div>
  </>;
}

function Bars({ title, unit, rows, target }: { title: string; unit: string; target: number | null; rows: [string, number | undefined][] }): ReactNode {
  const max = Math.max(1, target ?? 0, ...rows.map(([, v]) => v ?? 0)) * 1.08;
  return <div className="nx-up-barset">
    <h3>{title}{target ? ` · 目标 ${target} FPS（橙线）` : ''}</h3>
    {rows.map(([label, value]) => <div key={label} className="nx-up-bar">
      <span>{label}</span>
      <span className="nx-up-track">
        <span className={'nx-up-fill' + (label === '本方案' ? ' strong' : '')} style={{ width: value ? `${(value / max) * 100}%` : 0 }} />
        {target && <span className="nx-up-target" style={{ left: `${(target / max) * 100}%` }} title={`目标 ${target} FPS`} />}
      </span>
      <b>{value != null ? Math.round(value) + (unit ? ' ' + unit : '') : '—'}{target && value != null ? (value >= target ? ' ✓' : '') : ''}</b>
    </div>)}
  </div>;
}
