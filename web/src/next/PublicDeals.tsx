import { DealTrend } from './DealTrend';
import { useEffect, useState } from 'react';
import { api, type PublicDealsReport } from '../api/client';

const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '');
let refreshTask: Promise<PublicDealsReport> | undefined;
function updatePublicPrices() {
  return refreshTask ??= api.publicDeals(true).finally(()=>{refreshTask=undefined;});
}
export function PublicDeals() {
  const [data, setData] = useState<PublicDealsReport>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  async function load(refresh: boolean) {
    setBusy(true);
    setError('');
    try {
      if(refresh) setData(await updatePublicPrices());
      else {
        const cached=await api.publicDeals();
        setData(cached);
        if(!cached.updatedAt || Date.now()-Date.parse(cached.updatedAt)>6*3600000) setData(await updatePublicPrices());
      }
    }
    catch (e) { setError(e instanceof Error ? e.message : '查询失败'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(false); }, []);
  const keys = query.trim().split(/\s+/).map(normalize);
  const rows = (data?.rows ?? []).filter(r => keys.every(k => normalize(r.title).includes(k)));
  const failures = data?.sources.filter(s => s.error) ?? [];
  return <section className="nx-panel nx-collect">
    <h3>公开参考价 · 京东与天猫</h3>
    <p>无需登录。打开时自动更新超过 6 小时的缓存。按什么值得买近 30 天的硬件爆料估价，剔除偏离同组中位价超过 35% 的报价。价格可能已过期，或仅适用于特定规格、优惠券及补贴。点击标题核对原帖。不会写入订单实付或装机预算。</p>
    {data && <DealTrend data={data} onChange={setData} disabled={busy} />}
    <div className="nx-price-form">
      <label>筛选已采集标题<input placeholder="例如 9700X 盒装" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <button className="nx-btn nx-btn-primary" disabled={busy} onClick={() => void load(true)}>{busy ? '查询中…' : '更新公开价格'}</button>
    </div>
    <p role="status">{error || (busy ? '正在读取，联网刷新通常需要约半分钟。' : data?.updatedAt ?
      '共 ' + rows.length + ' 条 · 最近查询 ' + new Date(data.updatedAt).toLocaleString() + ' · 15 分钟内复用缓存' : '点击联网查促销获取数据。')}</p>
    {!!failures.length && <p role="alert">{failures.length} 个页面读取失败，结果包含历史缓存。{failures[0].error}</p>}
    {data?.updatedAt && !rows.length && !busy && <p>没有匹配的爆料，可缩短关键词。未收录的商品也可能在售。</p>}
    <div className="nx-deal-list">{rows.map(r => <div key={r.id}>
      <small>{r.shop} · {new Date(r.publishedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} {r.caution || r.model}</small>
      <a href={r.url} target="_blank" rel="noreferrer">{r.title}</a><strong>{r.label}</strong>
    </div>)}</div>
  </section>;
}
