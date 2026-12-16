import { useEffect, useState } from 'react';
import { api, type CatalogItem } from '../api/client';

const FORMATS = ['MINI-ITX', 'MICRO ATX', 'ATX', 'EATX'];
export const FIELDS: Record<string, [string, string][]> = {
  CPU: [['basePowerWatts', '基础功耗 W'], ['maxPowerWatts', '最大功耗 W'], ['sustainedPowerWatts', '持续多核功耗 W']],
  GPU: [['lengthMm', '显卡长度 mm'], ['heightMm', '显卡高度 mm'], ['thicknessMm', '显卡厚度 mm'], ['boardPowerWatts', '整卡功耗 W（不可用芯片功耗）'], ['requiredCableClearanceMm', '厂商要求总空间 mm']],
  PSU: [['ratedWatts', '额定功率 W'], ['psuLengthMm', '电源长度 mm'], ['independentPcieCables', '独立 PCIe 线数量']],
  RAM: [['speedMTs', '标称速率 MT/s'], ['jedecMTs', 'JEDEC 速率 MT/s']],
  SSD: [['bitsPerCell', '每单元位数（TLC 为 3）']],
  MOTHERBOARD: [['maxMemoryGB', '最大内存 GB'], ['m2Slots', 'M.2 接口数'], ['pcieGen', '显卡插槽 PCIe 版本'], ['cpuPowerLimitWatts', '实际 CPU 持续功耗限制 W']],
  CASE: [['gpuCableClearanceMm', '显卡供电线总空间 mm（非散热限高）'], ['maxGpuLengthMm', '显卡最大长度 mm'], ['maxGpuHeightMm', '显卡最大高度 mm'], ['maxGpuThicknessMm', '显卡最大厚度 mm'], ['expansionSlots', '扩展槽数'], ['maxPsuLengthMm', '电源最大长度 mm'], ['maxCoolerHeightMm', '散热器最大高度 mm'], ['includedFans', '预装风扇数量'], ['requiredFanCostCents', '另购风扇成本（分）']],
  COOLER: [['heightMm', '风冷高度 mm'], ['vendorCoolingWatts', '厂商标称散热 W（不能替代温度实测）']],
};
export function SpecCorrection({ part, onSaved, onChanged }: { part: CatalogItem; onChanged: () => void; onSaved: (text: string) => void }) {
  const [sourceUrl, setSource] = useState('');
  // 2.3.0：来源二选一：资料链接，或本机实测（写明测量方法与日期）
  const [measured, setMeasured] = useState(false);
  const [method, setMethod] = useState('');
  const [measuredAt, setMeasuredAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [formats, setFormats] = useState<string[]>([]);
  const [format, setFormat] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof api.specHistory>>>();
  const [error, setError] = useState('');
  const [undo, setUndo] = useState(false);
  useEffect(() => {
    let alive = true;
    api.specHistory(part.id).then(r => { if (alive) setHistory(r); }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [part.id]);
  if (!history) return <p role="status">{error || '读取规格…'}</p>;
  const { current, previous, item } = history;
  const labels = Object.fromEntries([...(FIELDS[part.category] ?? []), ['formFactor', '主板板型'], ['supportedBoardFormats', '支持板型']]);
  const display = (v: unknown) => Array.isArray(v) ? v.join(' / ') : String(v ?? '未知');
  const update = async (revert: boolean) => {
    setBusy(true);
    setError('');
    try {
      const expected = current?.updatedAt ?? '';
      if (revert) await api.undoSpecs(part.id, expected);
      else await api.correctSpecs(part.id, measured ? { specs, measurement: { method, measuredAt: new Date(`${measuredAt}T12:00:00`).toISOString() }, note, expected } : { specs, sourceUrl, note, expected });
      onChanged();
      setValues({}); setFormats([]); setFormat(''); setNote(''); setSource(''); setMethod(''); setUndo(false);
      setHistory(await api.specHistory(part.id));
      onSaved(revert ? '已撤销最近一次规格修正' : '已保存规格，请重新生成方案');
    } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); }
    finally { setBusy(false); }
  };
  const specs: Record<string, unknown> = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v)]));
  if (part.category === 'CASE' && formats.length) specs.supportedBoardFormats = formats;
  if (part.category === 'MOTHERBOARD' && format) specs.formFactor = format;
  const dirty = Object.keys(specs).length > 0;
  return <section className="nx-panel nx-maintain">
    <h2>{item.name}</h2>
    {current && <div>
      <p>上次维护 {new Date(current.updatedAt).toLocaleString()}　{current.note}</p>
      {Object.entries(current.specs).map(([key, value]) => <p key={key}>
        {labels[key] ?? key}　{display(value)}　{(current.fieldSources?.[key]?.sourceUrl ?? current.sourceUrl) ? <a href={current.fieldSources?.[key]?.sourceUrl ?? current.sourceUrl ?? undefined} target="_blank" rel="noreferrer">来源</a> : <span className="nx-muted">本机实测</span>}
        {undo && ' → ' + (previous?.specs[key] != null ? display(previous.specs[key]) : '恢复目录值')}
      </p>)}
      <button className="nx-btn nx-btn-outline" disabled={busy || dirty} onClick={() => undo ? void update(true) : setUndo(true)}>{undo ? '确认撤销' : '撤销上次修正'}</button>
      {undo && <button className="nx-btn" onClick={() => setUndo(false)}>取消</button>}
    </div>}
    {error && <p role="alert" className="nx-error">{error}</p>}
    {FIELDS[part.category] ? <>
    <p className="nx-muted">填写有资料依据的字段。厂商标称散热不等同于持续温度测试；未填字段保留原值。</p>
    <div className="nx-price-form">
      {part.category === 'MOTHERBOARD' && <label>主板板型<select value={format} onChange={e => setFormat(e.target.value)}><option value="">不修改</option>{FORMATS.map(f => <option key={f}>{f}</option>)}</select></label>}
      {part.category === 'CASE' && <fieldset><legend>明确支持的主板规格</legend>{FORMATS.map(f => <label key={f}><input type="checkbox" checked={formats.includes(f)} onChange={e => setFormats(a => e.target.checked ? [...a, f] : a.filter(v => v !== f))} />{f}</label>)}</fieldset>}
      {(FIELDS[part.category] ?? []).map(([key, label]) => <label key={key}>{label}<input type="number" min="0" step="any" inputMode="decimal" value={values[key] ?? ''} placeholder={item.specs[key] == null ? '未知' : String(item.specs[key])} onChange={e => setValues(a => ({ ...a, [key]: e.target.value }))} /></label>)}
      <fieldset className="wide"><legend>来源</legend>
        <label><input type="radio" name="spec-source" checked={!measured} onChange={() => setMeasured(false)} />官方资料或测试链接</label>
        <label><input type="radio" name="spec-source" checked={measured} onChange={() => setMeasured(true)} />本机实测（我手上这一件）</label>
      </fieldset>
      {measured ? <>
        <label className="wide">测量方法（必填）<input value={method} onChange={e => setMethod(e.target.value)} maxLength={300} placeholder={part.category === 'CASE' ? '例如：装上显卡后用卷尺量显卡供电口到侧板玻璃内侧的距离' : '写明怎么量的'} /></label>
        <label>测量日期<input type="date" value={measuredAt} max={new Date().toISOString().slice(0, 10)} onChange={e => setMeasuredAt(e.target.value)} /></label>
        <p className="nx-muted wide">本机实测只用于你手上这一件配件，会标为“本机实测”，不代表同型号的其他批次。</p>
      </> : <label className="wide">官方资料或测试来源链接（必填）<input type="url" value={sourceUrl} onChange={e => setSource(e.target.value)} placeholder="https://…" /></label>}
      <label className="wide">修正依据<input value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
      <button type="button" className="nx-btn nx-btn-primary" disabled={busy || undo || !dirty || (measured ? method.trim().length < 4 || !measuredAt : !sourceUrl) || Object.values(specs).some(v => typeof v === 'number' && !Number.isFinite(v))} onClick={() => void update(false)}>确认保存修正</button>
    </div>
    {dirty && <div>{Object.entries(specs).map(([k, v]) => <p key={k}>{labels[k] ?? k}　{display(item.specs[k])} → <b>{display(v)}</b></p>)}</div>}
    </> : <p>该类别暂无可维护的规格字段。</p>}
  </section>;
}
