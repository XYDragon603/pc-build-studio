import { useState } from 'react';
import { api, type PublicDealsReport } from '../api/client';

const price = (cents: number) => '¥' + (cents / 100).toFixed(2);
const date = (time: string) => new Date(time).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' });
export function DealTrend({ data, onChange, disabled }: {
  data: PublicDealsReport; onChange: (d: PublicDealsReport) => void; disabled: boolean;
}) {
  const [selected, select] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const groups = new Map<string, PublicDealsReport['rows']>();
  for (const r of data.rows) if (r.model) {
    if (!groups.has(r.model)) groups.set(r.model, []);
    groups.get(r.model)!.push(r);
  }
  const models = [...groups.keys()].sort((a,b) => groups.get(b)!.length - groups.get(a)!.length);
  const model = models.includes(selected) ? selected : models[0];
  const reference = data.references.find(r=>r.model===model);
  const history = [...(groups.get(model) ?? [])].reverse();
  const prices = history.map(r => r.cents);
  const low = Math.min(...prices), high = Math.max(...prices);
  const change = prices[prices.length-1] - prices[prices.length-2];
  const watch = data.watches.find(w => w.model === model);
  const alerts = data.rows.filter(r => data.alerts.includes(r.id));
  async function save(name: string, cents: number | null) {
    setBusy(true);
    setError('');
    try { onChange(await api.watchDeal(name, cents)); setTarget(''); }
    catch (e) { setError(e instanceof Error ? e.message : '保存失败'); }
    finally { setBusy(false); }
  }
  if (!model && !data.watches.length) return null;
  return <div className="nx-trend">
    <b>30 天促销走势 · {models.length} 组型号</b>
    <p>按目录匹配部分 CPU 和固态硬盘，合并京东和天猫的公开促销。每次打开或刷新时，检查近 48 小时发布的目标价提醒。</p>
    {alerts.map(r => <a role="status" key={r.id} className="nx-tag" href={r.url} target="_blank" rel="noreferrer">已达目标 · {r.model} · {r.shop} {r.label} ↗</a>)}
    {model && <>
      <div className="nx-price-form">
        <label>型号与样本数<select disabled={busy || disabled} value={model} onChange={e => { select(e.target.value); setTarget(''); }}>
          {models.map(m => <option key={m} value={m}>{m} ({groups.get(m)!.length})</option>)}
        </select></label>
        <label>目标价（元）<input type="number" step="0.01" min="0.01" max="1000000" placeholder={watch ? price(watch.cents) : '输入目标价'} value={target} onChange={e => setTarget(e.target.value)}/></label>
        <button className="nx-btn nx-btn-outline" disabled={busy || disabled || !/^\d+(\.\d{1,2})?$/.test(target) || Number(target)<=0 || Number(target)>1000000}
          onClick={() => void save(model, Math.round(Number(target)*100))}>{watch ? '更新提醒' : '设置提醒'}</button>
      </div>
      <p>{reference ? '30 天促销中位价 '+price(reference.cents)+' · '+reference.count+' 条有效样本' : '有效样本不足 3 条，暂不估价'}</p>
      <p>最近 {price(prices[prices.length-1])} · 最低 {price(low)} · {history.length < 2 ? '仅一条记录，暂无趋势' :
        change === 0 ? '与上条持平' : '比上条' + (change > 0 ? '上涨 ' : '下降 ') + price(Math.abs(change))}</p>
      <div className="nx-trend-bars">{history.map(r => <a key={r.id} href={r.url} title={r.title + ' ' + r.label} target="_blank" rel="noreferrer">
        <span>{date(r.publishedAt)} {r.shop}{reference && !reference.postIds.includes(r.id) ? '（剔除）' : ''}</span><i style={{width: (100*r.cents/high)+'%'}}/><strong>{price(r.cents)}</strong>
      </a>)}</div>
    </>}
    {data.watches.map(w => <div key={w.model}>{w.model} ≤ {price(w.cents)} {groups.has(w.model) ? '' : '暂无记录'}
      <button className="nx-link" disabled={busy || disabled} onClick={() => void save(w.model,null)}>取消提醒</button></div>)}
    {error && <p role="alert">{error}</p>}
  </div>;
}
