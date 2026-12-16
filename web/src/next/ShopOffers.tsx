import { useState, useEffect } from 'react';
import { api, type ShopOffer, type ShopBatch } from '../api/client';

export function ShopOffers() {
  const [platform,setPlatform] = useState<'jd'|'tmall'>('jd');
  return <ShopRecords key={platform} platform={platform} switchTo={setPlatform}/>;
}
function ShopRecords({platform,switchTo}:{platform:'jd'|'tmall';switchTo:(p:'jd'|'tmall')=>void}) {
  const name = platform==='jd'?'京东':'天猫';
  const [rows,setRows] = useState<ShopOffer[]>([]);
  const [batch,setBatch] = useState<ShopBatch>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function reload() {
    setBusy(true);
    try { const [records,report] = await Promise.all([api.shopOffers(platform),api.shopBatch(platform)]); setRows(records); setBatch(report); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : '读取失败'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void reload(); }, []);
  return <section className="nx-panel nx-collect">
    <div className="nx-section-head"><h3>{name}查价 · 单件报价</h3>
      <select aria-label="报价平台" value={platform} onChange={e=>switchTo(e.target.value==='jd'?'jd':'tmall')}>
        <option value="jd">京东</option><option value="tmall">天猫</option>
      </select>
      <button className="nx-btn nx-btn-outline" disabled={busy} onClick={() => void reload()}>刷新记录</button>
    </div>
    <p>仅展示以前保存的记录。页面标价和优惠价可能已过期。</p>
    {batch && batch.total > 0 && <details open>
      <summary>最近批次 · 已查 {batch.results.length}/{batch.total} · 标价 {batch.results.filter(r=>r.kind==='listed-price').length} · 优惠价 {batch.results.filter(r=>r.cents && r.kind!=='listed-price').length} · 跳过 {batch.results.length-batch.count}</summary>
      <div className="nx-deal-list">{batch.results.map(r => <div key={r.id}>
        {r.url ? <a href={r.url} rel="noreferrer" target="_blank">{r.spec}</a> : <span>{r.name}</span>}
        <strong>{r.cents ? (r.label || '') + ' ¥'+(r.cents/100).toFixed(2) : r.reason}</strong>
      </div>)}</div>
    </details>}
    {error && <p role="alert">{error}</p>}
    {!busy && !error && !rows.length && <p>暂无已确认的报价。</p>}
    <div className="nx-deal-list">{rows.map((r,i) => <div key={i}>
      <small>{name} · {r.scope} · {new Date(r.observedAt).toLocaleString()} · {r.note || '优惠条件未注明'}</small>
      <a href={r.url} title={r.title} target="_blank" rel="noreferrer">{r.spec}</a>
      <strong>{r.label} ¥{(r.cents/100).toFixed(2)}</strong>
    </div>)}</div>
  </section>;
}
