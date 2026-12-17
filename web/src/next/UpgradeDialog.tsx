import { UpgradeEconomics } from './UpgradeEconomics';
import { outlay, resale } from '../domain/upgradeEconomics';
import { useRef, useState, type Dispatch } from 'react';
import { api, type UpgradeResult, type UpgradeComparison } from '../api/client';
import { API_TO_SLOT, SLOT_TO_API } from '../api/mapping';
import type { BuildAction } from '../domain/build';
import type { Build } from '../domain/types';
import { catalogToCandidate } from '../domain/catalog';
import { accessoryParts, INTEGRATED_GPU_NAME, STOCK_COOLER_NAME } from '../domain/plan';
import { SLOTS } from '../domain/slots';
import { formatYuan } from '../domain/money';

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

export function UpgradeDialog({ build, dispatch }: { build: Build; dispatch: Dispatch<BuildAction> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [budget, setBudget] = useState('2000');
  const [metric, setMetric] = useState('gaming');
  const [games, setGames] = useState<Awaited<ReturnType<typeof api.scenarioBenchmarks>>>([]);
  const [index, setIndex] = useState(0);
  const [baseIndex, setBaseIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [response, setResponse] = useState<{ key: string; data: UpgradeResult }>();
  const parts: Record<string, string> = {};
  const locked: string[] = [], missing: string[] = [];
  for (const { id, label } of SLOTS) {
    const { part, locked: keep } = build.slots[id];
    const code = SLOT_TO_API[id];
    const ref = id === 'gpu' && part?.name === INTEGRATED_GPU_NAME ? 'igpu'
      : id === 'cooler' && part?.name === STOCK_COOLER_NAME ? 'stock' : part?.catalogId;
    if (ref) parts[code] = ref;
    else missing.push(label);
    if (keep) locked.push(code);
  }
  const [rate, setRate] = useState<number | null>(null);
  const [quotes, setQuotes] = useState<Record<string,string>>({});
  const request = { compareNew: true, scenario: build.scenarios.find(s => ['1080p','2k','4k'].includes(s)), parts, locked, budgetCents: Math.round(Number(budget) * 100),
    metric: metric === 'blender' ? 'blender' : 'gaming', benchmarkId: metric.startsWith('game-') ? metric.slice(5) : undefined };
  const key = JSON.stringify(request);
  const result = response?.key === key ? response.data : undefined;
  const slotQuotes = Object.fromEntries(Object.entries(parts).map(([slot,id]) => [slot, quotes[id] ?? '']));
  const offers = resale(result?.current.prices ?? {}, slotQuotes, rate);
  const choice = result?.comparisons[index];
  const baseline = result?.comparisons[baseIndex];
  const slotName = (code: string) => SLOTS.find(s => s.id === API_TO_SLOT[code])?.label ?? code;
  async function search() {
    setIndex(0); setBaseIndex(0); setBusy(true); setError(''); setResponse(undefined);
    try {
      const data = await api.upgrades(request);
      const rows = data.comparisons;
      const single = rows.findIndex(r => !r.blocked && r.changes.GPU && Object.keys(r.changes).length === 1);
      const anchor = single >= 0 ? single : 0;
      const pair = rows.findIndex(r => !r.blocked && r.cheaperIndex == null && r.changes.CPU && r.changes.GPU);
      const bundle = rows.findIndex(r => !r.blocked && r.cheaperIndex == null && Object.keys(r.changes).length > 1);
      setBaseIndex(anchor);
      setIndex(pair >= 0 ? pair : bundle >= 0 ? bundle : anchor);
      setResponse({ key, data });
    }
    catch (e) { setError(e instanceof Error ? e.message : '升级分析失败'); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="nx-btn nx-btn-outline" onClick={() => {
      dialog.current?.showModal(); setError(''); setResponse(undefined);
      void api.scenarioBenchmarks().then(rows => setGames(rows.filter(g => g.unit === 'fps-average'))).catch(() => setError('游戏列表暂不可用，仍可使用通用指数。'));
    }}>老电脑升级</button>
    <dialog className="nx-upgrade-dialog" ref={dialog} aria-label="老电脑升级">
      <header className="nx-section-head"><h2>老电脑升级</h2><button type="button" className="nx-btn nx-btn-outline" onClick={() => dialog.current?.close()}>关闭</button></header>
      <p>比较单件、平台和多件联动升级。预算按回收前的付款额筛选。升级保留锁定件，新机独立配齐，默认拆卖全部旧件。</p>
      <form onSubmit={e => { e.preventDefault(); void search(); }}>
        <label>新增预算（元）<input required type="number" min="1" max="1000000" value={budget} onChange={e => setBudget(e.target.value)} /></label>
        <label>性能依据<select value={metric} onChange={e => setMetric(e.target.value)}>
          <option value="gaming">通用游戏指数</option><option value="blender">Blender 渲染分</option>
          {games.map(g => <option key={g.id} value={'game-' + g.id}>{g.title ?? g.game}</option>)}
        </select></label>
        <button className="nx-btn nx-btn-primary" disabled={busy || !!missing.length}>{busy ? '分析中…' : '比较升级方案'}</button>
      </form>
      {missing.length > 0 && <p>请先在配置清单中从配件库补齐{missing.join('、')}。</p>}
      <p className="nx-muted">选游戏仅影响显卡对比。CPU 比较通用指数，已有可比成绩时仅列提升至少 10% 的 CPU 或显卡。内存和硬盘比较整套容量。不同测试平台的分数不能直接换算为整机提速。</p>
      {error && <p role="alert">{error}</p>}
      {result?.messages.map(m => <p key={m}>{m}</p>)}
      {result && !result.comparisons.length && <p>暂未找到升级方案。请检查预算、锁定件和当前性能数据。</p>}
      {result && <UpgradeEconomics result={result} choice={choice} budget={request.budgetCents} metric={metric}
        offers={offers} quotes={slotQuotes} rate={rate} setRate={setRate}
        setQuote={(slot,text) => setQuotes(prev => ({...prev,[parts[slot]]: text}))}
        name={slot => build.slots[API_TO_SLOT[slot]].part?.name ?? slotName(slot)} />}
      {result && choice && baseline && <>
        <div className="nx-upgrade-row">
          <strong>共 {result.comparisons.length} 个方案</strong>
          <label>对比基准 <select value={baseIndex} onChange={e => setBaseIndex(Number(e.target.value))}>
            {result.comparisons.map((r, i) => <option key={i} value={i}>{i+1}. {r.label} · {formatYuan(r.totalCents)}</option>)}
          </select></label>
        </div>
        <div className="nx-upgrade-scroll">
          <table className="nx-samples" aria-label="升级支出与相对原机提升">
            <thead><tr><th>方案 · 点击查看</th><th>先付</th><th>净支出</th><th>先付差价</th><th>CPU</th><th>显卡</th><th>容量变化</th></tr></thead>
            <tbody>{result.comparisons.map((r, i) => {
              const cost = outlay(r.totalCents, Object.keys(r.changes), offers);
              const delta = r.totalCents - baseline.totalCents;
              const gain = (key: string) => {
                const g = r.gains.find(x => x.slot === key);
                return !g ? '—' : g.percent == null ? '无基线' : '+' + g.percent + '%';
              };
              return <tr key={i} className={choice === r ? 'nx-selected' : ''}>
                <td><button type="button" aria-pressed={choice === r} onClick={() => setIndex(i)}>{i+1}. {r.label} · {r.kind}</button>{r.blocked && <small>待核实</small>}{r.cheaperIndex != null && <small>先付更少</small>}</td>
                <td>{formatYuan(r.totalCents)}</td><td>{formatYuan(cost.net)}{cost.unknown > 0 && <small>缺报价</small>}</td>
                <td>{i === baseIndex ? '基准' : (delta > 0 ? '+' : delta < 0 ? '−' : '') + formatYuan(Math.abs(delta))}</td>
                <td>{gain('CPU')}</td><td>{gain('GPU')}</td>
                <td>{r.gains.filter(g => g.unit === 'GB').map(g => slotName(g.slot) + ' ' + g.value + 'GB').join(' / ') || '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className="nx-muted">提升比例均相对原机，差价及省钱提示按回收前付款额比较。双核心方案按 CPU 和显卡中较小的相对提升比较，核显改独显时只比较新显卡成绩。</p>
        <article className="nx-panel">
          <div className="nx-upgrade-row"><strong>{choice.label} · 更换 {Object.keys(choice.changes).length} 件</strong><strong>预算剩余 {formatYuan(request.budgetCents - choice.totalCents)}</strong></div>
          {choice.cheaperIndex != null && <p>第 {choice.cheaperIndex + 1} 项的对比指标不低，先付金额少 {formatYuan(choice.totalCents - result.comparisons[choice.cheaperIndex].totalCents)}。
            <button type="button" className="nx-btn nx-btn-outline" onClick={() => { setBaseIndex(index); setIndex(choice.cheaperIndex!); }}>查看更省方案</button>
          </p>}
          {choice !== baseline && <p role="status">与第 {baseIndex + 1} 项相比，回收前{compareUpgrades(choice, baseline)}。</p>}
          {Object.entries(choice.changes).map(([code, item]) => {
            const g = choice.gains.find(v => v.slot === code);
            return <div key={code} className="nx-upgrade-part">
              <div className="nx-upgrade-row"><strong>{slotName(code)}</strong><span>{formatYuan(item.estimatedPriceCents ?? 0)}</span></div>
              <div>{build.slots[API_TO_SLOT[code]].part?.name} → {item.name}</div>
              {g && <span className="nx-muted">{g.old ?? '无对照值'} → {g.value} {g.unit}</span>}
            </div>;
          })}
          {choice.extrasAdded.map(x => <p key={x.name}>新增 {x.name} · {formatYuan(x.priceCents)}</p>)}
          <p>合计追加 {formatYuan(choice.totalCents)}，与原机已有配件的购入价无关。</p>
          {!!choice.warnings.length && <details open={choice.blocked}><summary>{choice.blocked ? '关键规格待核实，暂不能替换' : '安装条件与待核实项'}（{choice.warnings.length}）</summary>{choice.warnings.map((w,i) => <p key={i}>{w}</p>)}</details>}
          <button type="button" className="nx-btn nx-btn-primary" disabled={choice.blocked || Object.keys(choice.changes).some(k => build.slots[API_TO_SLOT[k]].locked)} onClick={() => {
            const replacements = Object.entries(choice.changes).map(([code, item]) => ({
              candidate: catalogToCandidate(item, API_TO_SLOT[code]), priceCents: item.estimatedPriceCents!,
            }));
            dispatch({ type: 'applyUpgrade', replacements, accessories: accessoryParts(choice.additionalCosts) });
            dialog.current?.close();
          }}>将选中方案应用到配置</button>
        </article>
      </>}
    </dialog>
  </>;
}
