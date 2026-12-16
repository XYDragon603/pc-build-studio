import { useEffect, useState } from 'react';
import { api, type CatalogItem } from '../api/client';
import { FIELDS } from './SpecCorrection';

export function MaintenanceList({ category, onChoose }: { category: string; onChoose: (item: CatalogItem) => void }) {
  const fields = FIELDS[category];
  const [field, setField] = useState(fields?.[0]?.[0] ?? '');
  const [mode, setMode] = useState<'missing' | 'revised'>('missing');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.maintenance>>>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    const request = new AbortController();
    if (!field) return;
    setData(undefined);
    setError('');
    const params = new URLSearchParams({ category, field, mode, offset: String(offset) });
    api.maintenance(params, request.signal).then(result => {
      if (!request.signal.aborted) setData(result);
    }).catch(e => { if (!request.signal.aborted) setError(e.message); });
    return () => request.abort();
  }, [category, field, mode, offset]);
  useEffect(() => {
    let active = true;
    if (selected) api.catalogItem(selected).then(item => { if (active) onChoose(item); })
      .catch(e => { if (active) { setError(e.message); setSelected(''); } });
    return () => { active = false; };
  }, [selected, onChoose]);
  if (!fields) return <p>当前类别暂不支持规格维护。</p>;
  const count = data?.[mode] ?? 0;
  return <section className="nx-panel nx-maintain">
    <div className="nx-section-head">
      <h2>硬件维护列表</h2>
      <span className="nx-muted">{data ? '国内目录 ' + data.total + ' 件' : ''}</span>
      <div className="nx-prices-tools">
        {(['missing','revised'] as const).map(key => <button key={key} aria-pressed={mode === key}
          className={'nx-btn ' + (mode === key ? 'nx-btn-primary' : 'nx-btn-outline')}
          onClick={() => { setMode(key); setOffset(0); }}>{key === 'missing' ? '缺少规格' : '已修正'} {data?.[key]}</button>)}
      </div>
    </div>
    {mode === 'missing' && <div className="nx-price-form"><label>待补字段
      <select value={field} onChange={e => { setField(e.target.value); setOffset(0); }}>
        {fields.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label></div>}
    {error && <p role="alert" className="nx-error">{error}</p>}
    {data && !count && <p>当前条件下没有配件。</p>}
    {data?.items.map(item => <button key={item.id} className="nx-maintain-row" disabled={!!selected} onClick={() => setSelected(item.id)}>
      <span>{item.name}</span><small>{item.updatedAt && new Date(item.updatedAt).toLocaleDateString()}　查看规格 ›</small>
    </button>)}
    {count > 8 && <div className="nx-section-head">
      <button className="nx-btn nx-btn-outline" disabled={!offset} onClick={() => setOffset(offset - 8)}>上一页</button>
      <span>{offset + 1}–{Math.min(offset + 8, count)} / {count}</span>
      <button className="nx-btn nx-btn-outline" disabled={offset + 8 >= count} onClick={() => setOffset(offset + 8)}>下一页</button>
    </div>}
  </section>;
}
