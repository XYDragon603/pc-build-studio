// 配件库（V2 设计稿第 7 页）：搜索、分类标签、品牌 / 容量 / 价格区间筛选、规格状态、分页；查看详情可加入对比或当前方案。
// 兼容性不在这里判断（单个配件谈不上兼容），在具体方案里判断。
import { ArrowDownUp, Check, ChevronLeft, ChevronRight, Database, GitCompare, HardDrive, HelpCircle, Loader2, Plus, Search, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogItem, CatalogPage } from '../api/client';
import { api } from '../api/client';
import { API_TO_SLOT, SLOT_TO_API } from '../api/mapping';
import { Dialog } from '../components/Dialog';
import { formatYuan } from '../domain/money';
import { describePrice } from '../domain/planPrices';
import { shortName } from '../domain/planView';
import { ALL_SLOTS } from '../domain/slots';
import type { Build, SlotId } from '../domain/types';
import { ESTIMATE_LABELS, estimateText, STALE_NOTE, type Market, type SortKey } from './data';
import { CatalogComparison } from './PartPicker';
import { Thumb } from './Thumb';

const PAGE = 20;
const SORTS: [SortKey, string][] = [['value', '性价比'], ['price', '价格从低到高'], ['-price', '价格从高到低'], ['perf', '性能最强']];
const CAPACITY_LABEL: Partial<Record<SlotId, string>> = { gpu: '显存容量', ram: '容量', ssd: '容量' };
const SPEC_HEAD: Partial<Record<SlotId, string>> = { gpu: '显存', cpu: '核心 / 插槽', ram: '规格', ssd: '容量 / 接口', psu: '功率', board: '芯片组 / 板型', case: '限长 / 限高', cooler: '类型' };

/** 表格第三列：每类配件最关心的一项规格 */
function keySpec(slot: SlotId | null, item: CatalogItem): string {
  const s = item.specs as Record<string, unknown>;
  const join = (...v: unknown[]) => v.filter(x => x != null && x !== '').join(' · ');
  switch (slot) {
    case 'gpu': return join(s.capacityGB ? `${s.capacityGB}GB` : null, s.memoryType);
    case 'cpu': return join(s.cores && s.threads ? `${s.cores} 核 ${s.threads} 线程` : null, s.socket);
    case 'ram': return join(s.capacityGB ? `${s.capacityGB}GB` : null, s.memoryType, s.speedMTs);
    case 'ssd': return join(s.capacityGB ? (Number(s.capacityGB) >= 1000 ? `${+(Number(s.capacityGB) / 1000).toFixed(1)}TB` : `${s.capacityGB}GB`) : null, s.interface);
    case 'psu': return join(s.ratedWatts ? `${s.ratedWatts}W` : null, s.efficiency);
    case 'board': return join(s.chipset, s.formFactor);
    case 'case': return join(s.maxGpuLengthMm ? `显卡 ${s.maxGpuLengthMm}mm` : null, s.maxCoolerHeightMm ? `散热 ${s.maxCoolerHeightMm}mm` : null);
    case 'cooler': return join(s.coolingType, s.heightMm ? `高 ${s.heightMm}mm` : null);
    default: return item.summary;
  }
}

function SpecBadge({ status }: { status: CatalogItem['specStatus'] }) {
  if (!status) return <span className="nx-pill unknown"><HelpCircle size={14} />待核实</span>;
  if (status.state === 'complete') return <span className="nx-pill ok" title="兼容检查需要的关键规格齐全，且不是估算值"><Check size={14} />规格齐全</span>;
  const why = [status.missing.length && `缺${status.missing.join('、')}`, status.estimated.length && `${status.estimated.join('、')}为估算`].filter(Boolean).join('；');
  return <span className="nx-pill unknown" title={why}><HelpCircle size={14} />待核实</span>;
}

/** 页码：1 … 4 5 6 … 20 */
function pages(current: number, count: number): (number | null)[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const set = new Set([1, count, current - 1, current, current + 1].filter(p => p >= 1 && p <= count));
  const sorted = [...set].sort((a, b) => a - b);
  return sorted.flatMap((p, i) => (i && p - sorted[i - 1] > 1 ? [null, p] : [p]));
}

interface Props {
  slot: SlotId | null;
  onCategory: (slot: SlotId | null) => void;
  build: Build;
  /** 加入当前方案（进入配置编辑） */
  onPick: (slot: SlotId, item: CatalogItem) => void;
}

export function CatalogLibrary({ slot, onCategory, build, onPick }: Props) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState('');
  const [capacity, setCapacity] = useState('');
  const [minYuan, setMinYuan] = useState('');
  const [maxYuan, setMaxYuan] = useState('');
  const [spec, setSpec] = useState('');
  const [sort, setSort] = useState<SortKey>('value');
  const [market, setMarket] = useState<Market>('cn');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CatalogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<CatalogItem | null>(null);
  const [compare, setCompare] = useState<CatalogItem[]>([]);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => { const id = window.setTimeout(() => setQuery(q.trim()), 350); return () => window.clearTimeout(id); }, [q]);
  // 换分类时清掉只对该分类有意义的筛选
  useEffect(() => { setBrand(''); setCapacity(''); setCompare([]); }, [slot]);
  const filterKey = JSON.stringify([slot, query, brand, capacity, minYuan, maxYuan, spec, sort, market]);
  useEffect(() => { setPage(1); }, [filterKey]);

  useEffect(() => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setError(null);
    const yuan = (v: string) => (v.trim() && Number(v) >= 0 ? String(Math.round(Number(v) * 100)) : '');
    const params = new URLSearchParams(Object.entries({
      category: slot ? SLOT_TO_API[slot] : '', q: query.slice(0, 120), sort, market, limit: String(PAGE), offset: String((page - 1) * PAGE),
      brand, capacity, minPrice: yuan(minYuan), maxPrice: yuan(maxYuan), spec,
    }).filter(([, v]) => v !== ''));
    api.catalogPage(params, request.signal)
      .then(r => { if (!request.signal.aborted) setData(r); })
      .catch(e => { if (!request.signal.aborted) setError(e instanceof Error ? e.message : '读取失败'); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [filterKey, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  const compareSlot = compare[0] ? API_TO_SLOT[compare[0].category] : slot;
  const toggleCompare = (item: CatalogItem) => setCompare(prev => prev.some(x => x.id === item.id) ? prev.filter(x => x.id !== item.id)
    : [...prev.filter(x => x.category === item.category), item].slice(-3));
  const brands = useMemo(() => data?.facets?.brands ?? [], [data]);

  return (
    <div className="nx-page nx-library">
      <header className="nx-page-head"><h1>配件库</h1>
        <div className="nx-seg nx-head-action" role="group" aria-label="型号范围">
          <button type="button" className={market === 'cn' ? 'on' : ''} aria-pressed={market === 'cn'} onClick={() => setMarket('cn')}>国内型号</button>
          <button type="button" className={market === 'global' ? 'on' : ''} aria-pressed={market === 'global'} onClick={() => setMarket('global')}>海外型号</button>
        </div>
      </header>
      <label className="nx-search nx-search-lg"><Search size={20} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="搜索品牌或型号，如 5060ti、华硕 b650" aria-label="搜索品牌或型号" /></label>

      <nav className="nx-panel nx-lib-tabs" aria-label="配件分类">
        <button type="button" className={slot === null ? 'on' : ''} aria-pressed={slot === null} onClick={() => onCategory(null)}>全部</button>
        {ALL_SLOTS.map(({ id, label }) => <button type="button" key={id} className={slot === id ? 'on' : ''} aria-pressed={slot === id} onClick={() => onCategory(id)}>{label}</button>)}
      </nav>

      <div className="nx-panel nx-lib-filters">
        {slot && <label className="nx-field nx-inline-field"><span><Tag size={17} aria-hidden />品牌</span>
          <select value={brand} onChange={e => setBrand(e.target.value)}><option value="">不限品牌</option>
            {brand && !brands.some(([b]) => b === brand) && <option value={brand}>{brand}</option>}
            {brands.map(([b, n]) => <option key={b} value={b}>{b}（{n}）</option>)}</select></label>}
        {slot && CAPACITY_LABEL[slot] && <label className="nx-field nx-inline-field"><span><HardDrive size={17} aria-hidden />{CAPACITY_LABEL[slot]}</span>
          <select value={capacity} onChange={e => setCapacity(e.target.value)}><option value="">不限容量</option>
            {[...(data?.facets?.capacities ?? [])].sort((a, b) => a[0] - b[0]).map(([gb, n]) => <option key={gb} value={gb}>{gb >= 1000 ? `${+(gb / 1000).toFixed(1)}TB` : `${gb}GB`}（{n}）</option>)}</select></label>}
        <div className="nx-field nx-inline-field nx-price-range"><span><Database size={17} aria-hidden />价格区间</span>
          <span className="nx-money">¥<input inputMode="numeric" value={minYuan} onChange={e => setMinYuan(e.target.value.replace(/[^\d]/g, ''))} placeholder="最低价" aria-label="最低价（元）" /></span>–
          <span className="nx-money">¥<input inputMode="numeric" value={maxYuan} onChange={e => setMaxYuan(e.target.value.replace(/[^\d]/g, ''))} placeholder="最高价" aria-label="最高价（元）" /></span></div>
        <label className="nx-field nx-inline-field" title="规格齐全：兼容检查需要的关键规格都有且不是估算值。待核实：缺少或估算了其中某项。不代表逐项人工核实。"><span>规格状态</span>
          <select value={spec} onChange={e => setSpec(e.target.value)}><option value="">全部</option><option value="complete">规格齐全</option><option value="partial">待核实</option></select></label>
        <label className="nx-field nx-inline-field"><span><ArrowDownUp size={16} aria-hidden />排序</span>
          <select value={sort} onChange={e => setSort(e.target.value as SortKey)}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      </div>

      <section className="nx-panel nx-lib-table-wrap" aria-busy={loading}>
        {error && <p className="nx-error" role="alert">{error}</p>}
        <table className="nx-lib-table">
          <thead><tr><th scope="col">型号</th><th scope="col">{slot ? SPEC_HEAD[slot] ?? '规格' : '类别 / 规格'}</th><th scope="col">目录参考价</th><th scope="col">规格状态</th><th scope="col">操作</th></tr></thead>
          <tbody>
            {data?.items.map(item => {
              const itemSlot = API_TO_SLOT[item.category] ?? slot ?? 'gpu';
              const compared = compare.some(x => x.id === item.id);
              return (
                <tr key={item.id} className={compared ? 'is-compared' : ''}>
                  <td><button type="button" className="nx-lib-name" onClick={() => setDetail(item)}>
                    <Thumb src={item.imageUrl} slot={itemSlot} size="md" />
                    <span><strong title={item.name}>{shortName(itemSlot, item) !== item.name && itemSlot === 'gpu' ? shortName(itemSlot, item) : item.name}</strong>
                      {itemSlot === 'gpu' && shortName(itemSlot, item) !== item.name && <small title={item.name}>{item.name}</small>}
                      {item.possiblyStale && <small className="nx-tag warn" title={STALE_NOTE}>可能是旧价</small>}
                      {item.workstation && <small className="nx-tag warn">工作站 / 服务器</small>}</span>
                  </button></td>
                  <td className="nx-lib-spec">{slot ? keySpec(slot, item) : <>{ALL_SLOTS.find(s => s.id === itemSlot)?.label} · {keySpec(itemSlot, item)}</>}</td>
                  <td className="nx-lib-price"><strong title={item.estimateBasis ? ESTIMATE_LABELS[item.estimateBasis] : undefined}>{estimateText(item, formatYuan)}</strong></td>
                  <td><SpecBadge status={item.specStatus} /></td>
                  <td><button type="button" className="nx-btn nx-btn-outline-accent" onClick={() => setDetail(item)}>查看详情</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!data && loading && <p className="nx-empty"><Loader2 className="spin" /> 正在读取…</p>}
        {data?.items.length === 0 && <p className="nx-empty">没有找到匹配的型号，试试放宽筛选条件</p>}
        {data && data.total > 0 && <footer className="nx-pager">
          <span className="nx-muted">共 {data.total} 款{loading && <Loader2 className="spin" size={14} />}</span>
          <div role="navigation" aria-label="分页">
            <button type="button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={18} /></button>
            {pages(page, count).map((p, i) => p === null ? <span key={'gap' + i}>…</span>
              : <button type="button" key={p} className={p === page ? 'on' : ''} aria-current={p === page ? 'page' : undefined} onClick={() => setPage(p)}>{p}</button>)}
            <button type="button" aria-label="下一页" disabled={page >= count} onClick={() => setPage(p => p + 1)}><ChevronRight size={18} /></button>
          </div>
        </footer>}
      </section>

      {compare.length > 0 && compareSlot && <CatalogComparison slot={compareSlot} items={compare} onRemove={toggleCompare} onClear={() => setCompare([])} />}

      <Dialog open={!!detail} title={detail?.name ?? ''} onClose={() => setDetail(null)} width={620}>
        {detail && <PartDetail item={detail} build={build} compared={compare.some(x => x.id === detail.id)}
          onCompare={() => toggleCompare(detail)} onPick={() => { const s = API_TO_SLOT[detail.category]; if (s) { setDetail(null); onPick(s, detail); } }} onClose={() => setDetail(null)} />}
      </Dialog>
    </div>
  );
}

const SPEC_LABELS: Record<string, string> = {
  socket: '插槽', cores: '核心数', threads: '线程数', tdpWatts: 'TDP（W）', basePowerWatts: '基础功耗（W）', maxPowerWatts: '最大功耗（W）', memoryType: '内存类型',
  cpuMemoryMaxMTs: '内存最高频率', integratedGraphics: '核显', packaging: '包装', stockCoolerIncluded: '附带散热器', pcieLink: 'PCIe 链路', storagePcieLink: '硬盘 PCIe 链路',
  chipset: '芯片', capacityGB: '容量（GB）', lengthMm: '长度（mm）', heightMm: '高度（mm）', thicknessMm: '厚度（mm）', recommendedPsuWatts: '建议电源（W）',
  powerConnectors: '供电接口', powerPins: '供电针数', busInterface: '总线接口', boardPowerWatts: '整卡功耗（W）', pcieGeneration: 'PCIe 代数',
  formFactor: '板型', rebarSupport: 'Resizable BAR', memorySlots: '内存插槽', maxMemoryGB: '最大内存（GB）', m2Slots: 'M.2 插槽', videoOutputs: '视频输出', pcieGen: 'PCIe 代数', vrmPhases: '供电相数', gpuPcieLink: '显卡插槽链路',
  modules: '条数', speedMTs: '频率（MT/s）', casLatency: 'CL 时序', interface: '接口', readMBs: '读取（MB/s）', writeMBs: '写入（MB/s）', tbw: '写入寿命（TBW）', warrantyYears: '质保（年）',
  nand: '颗粒', dram: '缓存', m2Protocol: '协议', formFactorSsd: '尺寸', ratedWatts: '额定功率（W）', efficiency: '能效', modular: '模组', atxVersion: 'ATX 版本', psuFormFactor: '电源规格',
  pcie8Count: 'PCIe 8pin 数', rail12vAmps: '12V 电流（A）', psuLengthMm: '电源长度（mm）', maxGpuLengthMm: '显卡限长（mm）', maxCoolerHeightMm: '散热器限高（mm）',
  maxBoardFormFactor: '最大主板', supportedBoards: '支持主板', radiatorSupport: '冷排支持', maxRadiatorMm: '最大冷排（mm）', expansionSlots: '扩展槽', maxPsuLengthMm: '电源限长（mm）',
  coolingType: '散热类型', slotWidth: '占用槽宽', fanSizeMm: '风扇尺寸（mm）', heatPipes: '热管数', nandVendorTerm: '颗粒类型', bitsPerCell: '每单元比特',
};

const HIDDEN_SPEC = new Set(['platformSource', 'thermalTests', 'cpuMemoryMaxMTsByType']);

function PartDetail({ item, build, compared, onCompare, onPick, onClose }: { item: CatalogItem; build: Build; compared: boolean; onCompare: () => void; onPick: () => void; onClose: () => void }) {
  const slot = API_TO_SLOT[item.category];
  const price = describePrice(item);
  const specs = Object.entries(item.specs as Record<string, unknown>).filter(([k, v]) => !HIDDEN_SPEC.has(k) && v != null && v !== '' && typeof v !== 'object');
  const locked = slot ? build.slots[slot]?.locked : true;
  return (
    <div className="dialog-body nx-part-detail">
      <div className="nx-part-detail-head">
        {slot && <Thumb src={item.imageUrl} slot={slot} size="lg" />}
        <div>
          <p className="nx-part-detail-price"><strong>{estimateText(item, formatYuan)}</strong><span>{item.estimateBasis ? ESTIMATE_LABELS[item.estimateBasis] : '目录参考价'} · {price.label}{price.date ? ` · ${price.date}` : ''}</span></p>
          <SpecBadge status={item.specStatus} />
          {item.specStatus?.state === 'partial' && <p className="nx-muted small">{[item.specStatus.missing.length && `缺少：${item.specStatus.missing.join('、')}`, item.specStatus.estimated.length && `估算：${item.specStatus.estimated.join('、')}`].filter(Boolean).join('；')}。可在“价格与规格 → 硬件维护”补充。</p>}
          {item.performance?.gaming && <p className="nx-muted small">游戏指数 {item.performance.gaming.index}%{item.performance.gaming.label ? `（${item.performance.gaming.label}）` : ''}</p>}
          {item.priceTrend && <p className="nx-muted small">记录到的最低参考价 {formatYuan(item.priceTrend.lowestCents)}（自 {item.priceTrend.since}）</p>}
        </div>
      </div>
      <p className="nx-muted small">目录参考价不是实时价格，也不是公开促销价或订单实付价；下单前以商城实际售价为准。</p>
      <dl className="nx-spec-list">{specs.map(([k, v]) => <div key={k}><dt title={k}>{SPEC_LABELS[k] ?? k}</dt><dd>{typeof v === 'boolean' ? (v ? '是' : '否') : String(v)}</dd></div>)}</dl>
      {item.sourceUrl && <p className="small"><a href={item.sourceUrl} target="_blank" rel="noreferrer">规格来源</a></p>}
      <footer className="dialog-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}><X size={16} />关闭</button>
        <button type="button" className="nx-btn nx-btn-outline" onClick={onCompare}><GitCompare size={16} />{compared ? '移出对比' : '加入对比'}</button>
        <button type="button" className="nx-btn nx-btn-primary" disabled={!slot || locked} title={locked ? '当前方案里这一类已锁定' : undefined} onClick={onPick}><Plus size={16} />加入当前方案</button>
      </footer>
    </div>
  );
}
