import { useEffect, useState } from 'react';
import { Database, RefreshCw } from 'lucide-react';
import { api, type CollectionBatch } from '../api/client';
import { formatYuan } from '../domain/money';

const categories: Record<string, string> = {
  GPU: '显卡', CPU: '处理器', MOTHERBOARD: '主板', CASE: '机箱', PSU: '电源',
  COOLER: '散热器', SSD: '固态硬盘', RAM: '内存',
};
const price = (n: number | null) => n == null ? '暂无' : formatYuan(n);
export function CollectionPanel({ onChanged }: { onChanged: () => void }) {
  const [category, setCategory] = useState('GPU');
  const [order, setOrder] = useState('default');
  const [page, setPage] = useState('1');
  const [history, setHistory] = useState<CollectionBatch[]>([]);
  const [preview, setPreview] = useState<CollectionBatch | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [undo, setUndo] = useState(false);
  const latest = history[0];
  useEffect(() => {
    let active = true;
    api.collectionHistory().then(rows => { if (active) setHistory(rows); }).catch(e => { if (active) setMessage(e.message); });
    return () => { active = false; };
  }, []);
  const reset = () => { setPreview(null); setIds([]); setMessage(''); setUndo(false); };
  const run = async (action: 'preview' | 'apply' | 'undo', offline = false) => {
    setBusy(true);
    reset();
    try {
      if (action === 'preview') {
        const batch = await api.collect({ action, category, order, page: Number(page), offline });
        setPreview(batch);
      } else {
        const result = await api.collect({ action, token: action === 'undo' ? latest.token : preview!.token, ids });
        onChanged();
        setHistory(old => action === 'undo' ? old.slice(1) : [result, ...old].slice(0, 12));
        setMessage((action === 'undo' ? '已撤销 ' : '已更新 ') + result.rows.length + ' 条目录参考价。请重新生成方案。');
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '采集失败');
      try { setHistory(await api.collectionHistory()); } catch { /* 保留原错误 */ }
    } finally { setBusy(false); }
  };
  const selectable = preview?.rows.filter(r => !r.reason).map(r => r.id) ?? [];
  return <section className="nx-panel nx-collect">
    <h2><Database size={19}/> 采集目录参考价</h2>
    <p className="nx-muted">每次读取中关村在线一页，只匹配本地已有型号。确认后更新目录参考价，保留个人报价与已保存方案。</p>
    <div className="nx-price-form">
      <label>类别<select disabled={busy} value={category} onChange={e => { reset(); setCategory(e.target.value); }}>
        {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>列表<select disabled={busy} value={order} onChange={e => { reset(); setOrder(e.target.value); }}>
        <option value="default">默认排序</option><option value="hot">热门排序</option>
      </select></label>
      <label>页码（1–100）<input disabled={busy} type="number" min={1} max={100} value={page} onChange={e => { reset(); setPage(e.target.value); }}/></label>
      <button className="nx-btn nx-btn-outline" disabled={busy} onClick={() => void run('preview', true)}>查看本地缓存</button>
      <button className="nx-btn nx-btn-primary" disabled={busy} onClick={() => void run('preview')}><RefreshCw size={16} className={busy ? 'spin' : ''}/>联网采集</button>
    </div>
    <div role="status">{busy ? '处理中…' : message}</div>
    {preview && <>
      <div className="nx-section-head"><a href={preview.url} target="_blank" rel="noreferrer">{preview.cached ? '本地缓存 · 只读' : '采集来源'} · {new Date(preview.at).toLocaleString()}</a>
        <span>列表 {preview.total} 件 · 匹配单价 {preview.rows.length} 件 · 可更新 {selectable.length} 件</span></div>
      <div className="nx-review-list">{preview.rows.map(row => <label key={row.id}>
        <input type="checkbox" disabled={!!row.reason} checked={ids.includes(row.id)}
          onChange={() => setIds(old => old.includes(row.id) ? old.filter(id => id !== row.id) : [...old, row.id])}/>
        <span>{row.name}</span><span>{price(row.before)} → <b>{price(row.cents)}</b></span>
        <small>{row.reason || (row.before === row.cents ? '刷新时间' : '价格变化')}</small>
      </label>)}</div>
      {!!selectable.length && <div className="nx-section-head">
        <button className="nx-btn nx-btn-outline" onClick={() => setIds(ids.length === selectable.length ? [] : selectable)}>{ids.length === selectable.length ? '取消全选' : '全选可更新项'}</button>
        <span className="nx-muted">预览 10 分钟内有效</span>
        <button disabled={!ids.length || busy} className="nx-btn nx-btn-primary" onClick={() => void run('apply')}>确认更新 {ids.length} 件</button>
      </div>}
    </>}
    {latest && <details><summary>采集历史 · 最近 {history.length} 批</summary>
      {history.map(batch => <details key={batch.token}>
        <summary>{new Date(batch.at).toLocaleString()} · {categories[batch.category]} · {batch.rows.length} 件</summary>
        <a href={batch.url} target="_blank" rel="noreferrer">查看来源</a>
        {batch.rows.map(r => <p key={r.id}>{r.name}　{price(r.before)} → {price(r.cents)}</p>)}
      </details>)}
      <button className="nx-btn nx-btn-outline" disabled={busy} onClick={() => undo ? void run('undo') : setUndo(true)}>
        {undo ? '确认恢复上批更新前的 ' + latest.rows.length + ' 条参考价' : '撤销最近一批'}
      </button>
      {undo && <button className="nx-btn" onClick={() => setUndo(false)}>取消</button>}
    </details>}
  </section>;
}
