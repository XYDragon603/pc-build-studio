import { useState } from 'react';
import type { UpgradeResult, UpgradeComparison, UpgradeScores } from '../api/client';
import { formatYuan as money } from '../domain/money';
import { horizon, outlay } from '../domain/upgradeEconomics';

interface Props {
  result: UpgradeResult;
  choice?: UpgradeComparison;
  budget: number;
  metric: string;
  offers: Record<string, number | null>;
  quotes: Record<string, string>;
  setQuote: (slot: string, text: string) => void;
  rate: number | null;
  setRate: (value: number | null) => void;
  name: (slot: string) => string;
}

export function UpgradeEconomics({ result, choice, budget, metric, offers, quotes, setQuote, rate, setRate, name }: Props) {
  const { current: { prices, scores }, rebuild } = result;
  const [demand, setDemand] = useState(80);
  const [growth, setGrowth] = useState(10);
  const [fps, setFps] = useState(60);
  const game = metric.startsWith('game-');
  const upgrade = choice && outlay(choice.totalCents, Object.keys(choice.changes), offers);
  const fresh = rebuild && outlay(rebuild.totalCents, Object.keys(prices), offers);
  const newGpu = choice?.gains.find(g => g.slot === 'GPU');
  const rows: { label: string; cost: ReturnType<typeof outlay>; values: UpgradeScores; pending?: boolean; blocked?: boolean }[] = [
    { label: '继续用原机', cost: outlay(0, [], offers), values: scores },
  ];
  if (choice && upgrade) rows.push({ label: choice.label, cost: upgrade, pending: choice.blocked, blocked: choice.blocked,
    values: { ...scores, ...(newGpu ? { p1Fps: newGpu.p1Fps } : {}), ...Object.fromEntries(choice.gains.map(g => [g.slot,g.value])) } });
  const over = fresh && fresh.gross > budget;
  if (rebuild && fresh) rows.push({ label: '全新主机' + (over ? '（超预算）' : ''), cost: fresh, values: rebuild.scores, pending: rebuild.pending, blocked: rebuild.blocked });
  const showLow = game && rows.some(r => r.values.p1Fps != null);
  const gap = fresh && upgrade ? fresh.net - upgrade.net : undefined;
  const unit = metric === 'blender' ? '渲染分' : '指数';
  return <article className="nx-panel">
    <div className="nx-upgrade-row"><strong>升级还是重新装机</strong>
      {gap != null && <span>按已计回收额，新机{gap === 0 ? '与升级净支出相同' : (gap > 0 ? '多花 ' : '少花 ') + money(Math.abs(gap))}</span>}
    </div>
    <div className="nx-upgrade-scroll">
      <table className="nx-samples" aria-label="原机升级与新机对照">
        <thead><tr><th>方案</th><th>先付</th><th>预计回收</th><th>净支出</th><th>预计够用年限</th><th>CPU {unit}</th><th>显卡 {game ? '平均 FPS' : unit}</th>{showLow && <th>P1 低帧</th>}<th>内存 / SSD（GB）</th></tr></thead>
        <tbody>{rows.map(({label,cost,values,pending,blocked},i) => <tr key={label} className={i === 1 && choice ? 'nx-selected' : ''}>
          <td>{label}{pending && ' · 待核实'}</td><td>{money(cost.gross)}</td>
          <td>{cost.unknown && !cost.credit ? '—' : money(cost.credit)}{cost.unknown > 0 && '（缺 ' + cost.unknown + ' 项）'}</td><td>{money(cost.net)}</td>
          <td>{blocked ? '待核实' : result.historical ? '历史测试' : horizon(scores,values,demand,growth,game ? fps : undefined)}</td>
          <td>{values.CPU ?? '—'}</td><td>{values.GPU ?? '—'}</td>{showLow && <td>{values.p1Fps ?? '—'}</td>}<td>{values.RAM ?? '—'} / {values.SSD ?? '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {showLow && <p>P1 为帧率的第 1 百分位，可辅助判断卡顿风险。升级排序和够用年限仍按平均帧计算。</p>}
    {rebuild && fresh ? <details>
      <summary>新机明细 · {rebuild.scenario} 均衡档{over && ' · 超出 ' + money(fresh.gross-budget)}{rebuild.pending && ' · 预算、用途或兼容性待核实'}</summary>
      {rebuild.picks.map(p => <div className="nx-upgrade-row" key={p.slot}><span>{p.name}</span><span>{money(p.priceCents)}</span></div>)}
      {rebuild.stockCooler && <p>使用随附散热器</p>}
      <p>含附件等费用 {money(fresh.gross - rebuild.picks.reduce((sum,p) => sum+p.priceCents,0))}。仅供对照，购买前请在整机推荐中核实条件。</p>
    </details> : <p>当前没有可对照的新机配置。</p>}
    <details>
      <summary>旧件回收报价 · {rate == null ? '未填不抵扣' : '模拟目录价的 ' + rate + '%'}</summary>
      <button type="button" className="nx-btn nx-btn-outline" onClick={() => setRate(rate == null ? 30 : null)}>
        {rate == null ? '按目录价比例模拟' : '关闭模拟，仅用手填报价'}
      </button>
      {rate != null && <label>假设回收比例 {rate}%<input type="range" min="0" max="100" value={rate} onChange={e => setRate(+e.target.value)} /></label>}
      <p>升级只卖换下的配件，全新装机假设原机全部拆卖，含锁定件。留用填 0，清空后仅在开启模拟时估算。缺价和无效输入不抵扣。</p>
      {Object.entries(prices).map(([slot,price]) => <div className="nx-upgrade-row nx-upgrade-part" key={slot}>
        <span>{name(slot)}{choice?.changes[slot] && ' · 换下'}<br/>参考 {price == null ? '缺价' : money(price)} → 回收 {offers[slot] == null ? (quotes[slot] ? '金额无效' : '待报价') : money(offers[slot])}</span>
        <label>实报（元）<input type="number" min="0" max="1000000" step="0.01" placeholder={rate == null ? "待报价" : "模拟估算"} aria-label={slot+' 回收报价'} value={quotes[slot] ?? ''} onChange={e => setQuote(slot,e.target.value)} /></label>
      </div>)}
    </details>
    <details>
      <summary>年限假设 · 当前需求为原机性能的 {demand}%{game && '（显卡目标 '+fps+' FPS）'} · 每年增长 {growth}%</summary>
      <div className="nx-upgrade-row">
        <label>{game ? 'CPU' : 'CPU 和显卡'}需求 {demand}%<input type="range" min="50" max="200" step="5" value={demand} onChange={e => setDemand(+e.target.value)} /></label>
        {game && <label>显卡目标 {fps} FPS<input type="range" min="20" max="360" step="5" value={fps} onChange={e => setFps(+e.target.value)} /></label>}
        <label>年增长 {growth}%<input type="range" min="0" max="50" value={growth} onChange={e => setGrowth(+e.target.value)} /></label>
      </div>
      <p>按需求逐年复合增长，取 CPU、显卡先触及门槛的时间。指定游戏仅采用同组显卡平均帧率，CPU 用通用指数。内存、硬盘容量及硬件老化需另行核实。</p>
    </details>
    <p className="nx-muted">回收额和够用年限均为假设推算，不代表市场报价或硬件寿命。净支出为先付减回收，负数表示预计有结余。</p>
  </article>;
}
