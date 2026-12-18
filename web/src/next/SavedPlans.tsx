import { ChevronRight, Download, FileClock, FolderOpen, Loader2, Monitor, Plus, Search, Share, Trash2, Upload, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { fromApi } from '../api/mapping';
import { SLOT_ICONS } from '../components/icons';
import { Dialog } from '../components/Dialog';
import type { PlanSummary } from '../components/PlansDialog';
import { totals } from '../domain/build';
import { estimatePower } from '../domain/compat';
import { formatYuan } from '../domain/money';
import { ALL_SLOTS, slotDef } from '../domain/slots';
import { buildMarkdown, downloadText } from '../domain/exportList';
import { buildChecks, INTEGRATED_GPU_NAME } from '../domain/plan';
import { compatPill, savedPriceLabel, shortName } from '../domain/planView';
import { PILL_ICONS } from './PlanCard';
import type { Build } from '../domain/types';
import { useCatalogItems } from './data';
import { Thumb } from './Thumb';

interface Props {
  plans: PlanSummary[] | null;
  error: string | null;
  currentId: string;
  draft: Build | null;
  onLoad: (id: string) => void;
  onDelete: (id: string) => void;
  onResume: () => void;
  onNew: () => void;
  onBackup: () => void;
  onRestore: (file: File) => void;
}

export function SavedPlans({ plans, error, currentId, draft, onLoad, onDelete, onResume, onNew, onBackup, onRestore }: Props) {
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<PlanSummary | null>(null);
  const [selected, setSelected] = useState(currentId);
  const [details, setDetails] = useState<{ id: string; build: Build | null; error?: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const shown = plans?.filter(plan => plan.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const previewId = shown?.find(plan => plan.id === selected)?.id ?? shown?.[0]?.id;

  useEffect(() => {
    if (!previewId) return;
    let active = true;
    api.getBuild(previewId).then(entry => {
      if (active) setDetails({ id: previewId, build: fromApi(entry) });
    }).catch(e => {
      if (active) setDetails({ id: previewId, build: null, error: e instanceof Error ? e.message : '读取方案失败' });
    });
    return () => { active = false; };
  }, [previewId]);

  return (
    <div className="nx-page nx-saved">
      <header className="nx-page-head nx-saved-head">
        <h1>我的方案</h1>
        <div className="nx-footer-actions">
          <button type="button" className="nx-btn nx-btn-outline" onClick={onNew}><Plus size={17} />新建方案</button>
          <button type="button" className="nx-btn nx-btn-outline" onClick={onBackup}><Download size={17} />导出备份</button>
          <button type="button" className="nx-btn nx-btn-primary nx-btn-lg" onClick={() => file.current?.click()}><Upload size={18} />导入备份</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={e => {
            const backup = e.target.files?.[0];
            e.target.value = '';
            if (backup) onRestore(backup);
          }} />
        </div>
      </header>
      <label className="nx-search nx-search-lg"><Search size={20} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索方案" aria-label="搜索方案名称" /></label>
      <div className="nx-saved-content">
        <section className="nx-panel nx-saved-list" aria-labelledby="nx-saved-count">
          <h2 id="nx-saved-count">我的方案{plans ? `（${plans.length}）` : ''}</h2>
          {draft && <button type="button" className="nx-saved-draft" onClick={onResume}><FileClock size={20} /><span><strong>继续草稿</strong><small>{draft.name || '未命名方案'}</small></span><ChevronRight size={18} /></button>}
          {error ? <p className="nx-error" role="alert">{error}</p> : plans === null ? <p className="nx-empty"><Loader2 className="spin" />正在读取</p> : shown?.length === 0 ? (
            <p className="nx-empty">{query.trim() ? '没有找到匹配的方案' : '还没有保存的方案。在方案详情页点“保存方案”，或在配置编辑页保存。'}</p>
          ) : <ul>
            {shown?.map(plan => (
              <li key={plan.id} className={plan.id === previewId ? 'is-active' : ''}>
                <button type="button" className="nx-saved-select" onClick={() => setSelected(plan.id)} aria-pressed={plan.id === previewId}>
                  <span className="nx-saved-icon"><Monitor size={24} /></span>
                  <span className="nx-saved-name"><strong>{plan.name}</strong><span className="nx-saved-price">{formatYuan(plan.totalCents)}</span>
                    <small>{plan.filled}/{plan.slotCount} 件 · {new Date(plan.updatedAt).toLocaleDateString('zh-CN')}</small></span>
                  <ChevronRight size={20} className="nx-saved-chevron" aria-hidden />
                </button>
              </li>
            ))}
          </ul>}
        </section>
        <aside className="nx-panel nx-saved-preview">
          {!previewId ? <p className="nx-empty"><FolderOpen size={22} />选择方案查看明细</p> :
            details?.id !== previewId ? <p className="nx-empty"><Loader2 className="spin" />读取方案明细</p> :
            details.build ? <SavedPreview build={details.build} onEdit={() => onLoad(previewId)}
              onDelete={() => { const p = plans?.find(x => x.id === previewId); if (p) setPendingDelete(p); }} /> : <p className="nx-error" role="alert">{details.error}</p>}
        </aside>
      </div>
      {/* 不用 window.confirm：Electron 在 Windows 上关掉原生对话框后，输入框常常没法再打字 */}
      <Dialog open={!!pendingDelete} title="删除方案" onClose={() => setPendingDelete(null)}>
        <div className="dialog-body">
          <p>删除方案「{pendingDelete?.name}」？删除后不能恢复。</p>
          <footer className="dialog-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setPendingDelete(null)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => { if (pendingDelete) onDelete(pendingDelete.id); setPendingDelete(null); }}>删除</button>
          </footer>
        </div>
      </Dialog>
    </div>
  );
}

const SUMMARY_SLOTS = ['cpu', 'gpu', 'ram', 'ssd', 'psu'] as const;

function SavedPreview({ build, onEdit, onDelete }: { build: Build; onEdit: () => void; onDelete: () => void }) {
  const info = totals(build);
  const power = estimatePower(build);
  const items = useCatalogItems(ALL_SLOTS.map(s => build.slots[s.id]?.part?.catalogId));
  const pill = compatPill(buildChecks(build));
  const PillIcon = PILL_ICONS[pill.state];
  const parts = ALL_SLOTS.map(s => build.slots[s.id]?.part).filter(Boolean);
  const gpu = build.slots.gpu.part;
  const hero = gpu?.catalogId ? items[gpu.catalogId] : null;
  const rest = ALL_SLOTS.filter(s => !(SUMMARY_SLOTS as readonly string[]).includes(s.id) && build.slots[s.id]?.part);
  return (
    <>
      <header className="nx-saved-preview-head">
        <div>
          <h2>{build.name}</h2>
          <p className="nx-saved-total"><strong>{formatYuan(info.totalCents)}</strong><span>{savedPriceLabel(parts.map(p => p?.priceSource))}</span>
            <span className={`nx-pill ${pill.state}`}><PillIcon size={15} aria-hidden />{pill.state === 'ok' ? '已确认' : pill.text}</span></p>
          {pill.routine.length > 0 && <small className="nx-routine">装机时设置：{pill.routine.join('、')}</small>}
        </div>
        <Thumb slot={gpu?.name === INTEGRATED_GPU_NAME ? 'cpu' : 'gpu'} src={hero?.imageUrl} size="lg" />
      </header>
      <h3>配置摘要</h3>
      <ul className="nx-saved-summary-list">
        {SUMMARY_SLOTS.map(slotDef).map(({ id, label }) => {
          const part = build.slots[id]?.part;
          const item = part?.catalogId ? items[part.catalogId] : null;
          const Icon = SLOT_ICONS[id];
          return <li key={id} title={part?.name}><Icon size={19} aria-hidden /><span>{label}</span><strong>{part ? (item ? shortName(id, item) : part.name) : '未选择'}</strong></li>;
        })}
      </ul>
      {rest.length > 0 && <p className="nx-muted nx-saved-rest">{rest.map(s => `${s.label} ${build.slots[s.id].part!.name}`).join(' · ')}</p>}
      <p className="nx-muted nx-saved-meta"><Zap size={14} aria-hidden />预估满载功耗 {power.estimatedLoadWatts == null ? '待补充规格' : `${power.estimatedLoadWatts} W`}{info.peripheralCount > 0 && ` · 含外设 ${formatYuan(info.peripheralCents)}`} · 更新于 {new Date(build.updatedAt).toLocaleString('zh-CN')}</p>
      <footer className="nx-saved-actions">
        <button type="button" className="nx-btn nx-btn-primary nx-btn-lg" onClick={onEdit}>继续编辑</button>
        <button type="button" className="nx-btn nx-btn-outline-accent nx-btn-lg" onClick={() => downloadText(`装机清单-${build.name || '未命名方案'}.md`, buildMarkdown(build, false))}><Share size={18} />导出清单</button>
        <button type="button" className="nx-link nx-danger-link" onClick={onDelete}><Trash2 size={15} />删除这份方案</button>
      </footer>
    </>
  );
}
