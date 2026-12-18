import { AlertTriangle, ArrowLeft, BadgeCheck, CheckCircle2, Database, Download, Gamepad2, Loader2, Lock, LockOpen, Pencil, RefreshCw, Save, Trash2, TrendingUp, VolumeX, Wallet, WandSparkles, XCircle } from 'lucide-react';
import { useEffect, useMemo, type Dispatch, type ReactNode } from 'react';
import { SLOT_ICONS } from '../components/icons';
import { totals, type BuildAction } from '../domain/build';
import { estimatePower, type Check } from '../domain/compat';
import { formatYuan } from '../domain/money';
import { purposeOfScenarios } from '../domain/purposes';
import { compatPill, savedPriceLabel, shortName } from '../domain/planView';
import { buildChecks, compatSummary, INTEGRATED_GPU_NAME, STOCK_COOLER_NAME } from '../domain/plan';
import { ALL_SLOTS, isPeripheral, PERIPHERALS, SLOTS } from '../domain/slots';
import type { Build, SlotId } from '../domain/types';
import { ESTIMATE_LABELS, PRICE_NOTE, priceChanges, STALE_NOTE, staleSpecs, useCatalogItems } from './data';
import { PILL_ICONS } from './PlanCard';
import { Fold } from './PlanDetail';
import { Thumb } from './Thumb';

interface Props {
  build: Build;
  dispatch: Dispatch<BuildAction>;
  activeSlot: SlotId | null;
  picker: ReactNode;
  onPick: (slot: SlotId) => void;
  onClosePicker: () => void;
  onEditPrice: (slot: SlotId) => void;
  onSave: () => void;
  saving: boolean;
  saveText: string;
  draftStatus: string;
  onExport: () => void;
  /** 保留锁定的配件，其余重新优化 */
  onReoptimize: () => void;
  reoptimizing: boolean;
  /** 把当前配置当作原机，去“旧机升级”页 */
  onUpgrade: () => void;
  /** 返回进入编辑前的页面 */
  backLabel: string;
  onBack: () => void;
}

const CHECK_ICONS = { ok: CheckCircle2, warn: AlertTriangle, error: XCircle };
// 不兼容、需核对的排在前面，已确认的放后面
const LEVEL_ORDER = { error: 0, warn: 1, ok: 2 };

function CheckRow({ check }: { check: Check }) {
  const Icon = CHECK_ICONS[check.level];
  return (
    <li className={check.level}>
      <Icon size={17} aria-hidden />
      <div><strong>{check.label}</strong><p>{check.detail}</p></div>
    </li>
  );
}

export function Editor({ build, dispatch, activeSlot, picker, onPick, onClosePicker, onEditPrice, onSave, saving, saveText, draftStatus, onExport, onReoptimize, reoptimizing, onUpgrade, backLabel, onBack }: Props) {
  const t = totals(build);
  const checks = useMemo(() => buildChecks(build), [build]);
  const summary = compatSummary(checks);
  const bios = checks.find(c => c.id === 'bios');
  const items = useCatalogItems(ALL_SLOTS.map(s => build.slots[s.id]?.part?.catalogId));
  const power = estimatePower(build);
  const purpose = purposeOfScenarios(build.scenarios);
  // 打开方案时自动用配件库最新规格补全（规格不是用户填的，直接更新；价格要用户确认，见下）
  useEffect(() => {
    for (const { slot, specs } of staleSpecs(build, items)) dispatch({ type: 'refreshSpecs', slot, specs });
  }, [build, items, dispatch]);
  // 参考价有更新的配件（只看按参考价记的，手填实付价不动）
  const changes = priceChanges(build, items);
  const changeTotal = changes.reduce((sum, c) => sum + (c.toCents - c.fromCents) * (build.slots[c.slot].part?.quantity ?? 1), 0);
  const applyChanges = () => changes.forEach(c => dispatch({ type: 'setEstimate', slot: c.slot, priceCents: c.toCents, note: '按最新参考价更新' }));
  // CPU / 显卡的功耗有一项是按同类估算的，就在功耗旁注明
  const powerEstimated = (['cpu', 'gpu'] as const).some(id => {
    const catalogId = build.slots[id].part?.catalogId;
    return catalogId ? items[catalogId]?.estimatedSpecs?.some(f => f === 'tdpWatts' || f === 'maxPowerWatts') : false;
  });
  const over = t.remainingCents < 0;
  const lockedCount = SLOTS.filter(s => build.slots[s.id].locked).length;
  const pill = compatPill(checks);
  const PillIcon = PILL_ICONS[pill.state];
  const priceLabel = savedPriceLabel(SLOTS.map(({ id }) => build.slots[id].part?.priceSource));
  const filledCore = SLOTS.some(({ id }) => build.slots[id].part);
  const actions = <>
    <button type="button" className="nx-btn nx-btn-outline nx-btn-lg" onClick={onSave} disabled={saving}>{saving ? <Loader2 className="spin" /> : <Save size={18} />}保存方案</button>
    <button type="button" className="nx-btn nx-btn-primary nx-btn-lg" onClick={onExport}><Download size={18} />导出清单</button>
  </>;

  const renderRow = (id: SlotId, label: string) => {
    const { part, locked } = build.slots[id];
    const item = part?.catalogId ? items[part.catalogId] : null;
    const placeholder = part?.name === INTEGRATED_GPU_NAME || part?.name === STOCK_COOLER_NAME;
    const reference = part?.priceSource === 'estimate' || part?.priceSource === 'demo' ? part.priceCents : item?.estimatedPriceCents;
    const actual = part?.priceSource === 'manual' ? part.priceCents : null;
    const basis = part?.priceSource === 'demo' ? '演示价' : item?.estimateBasis && item.estimatedPriceCents === reference
      ? ESTIMATE_LABELS[item.estimateBasis] : '保存时的估算价';
    const Icon = SLOT_ICONS[id];
    return (
      <tr key={id} className={activeSlot === id ? 'is-active' : ''}>
        <th scope="row"><span className="nx-slot-caption"><Icon size={19} aria-hidden />{label}</span></th>
        <td>
          <button type="button" className="nx-row-product" onClick={() => onPick(id)} disabled={locked} aria-label={part ? `更换${label}：${part.name}` : `选择${label}`}>
            <Thumb src={item?.imageUrl} slot={id} size="md" />
            <span className="nx-row-body">
              <strong title={part?.name}>{part ? (placeholder ? part.name : shortName(id, part)) : '选择配件'}</strong>
              {part && <span title={part.name}>{!placeholder && shortName(id, part) !== part.name ? part.name : item?.summary || part.spec}</span>}
            </span>
          </button>
        </td>
        <td className="nx-amount" title={reference == null || placeholder ? undefined : [basis, item?.priceObservedAt && `采集于 ${item.priceObservedAt.slice(0, 10)}`, item?.possiblyStale && STALE_NOTE].filter(Boolean).join(' · ')}>
          {reference == null || placeholder ? '—' : formatYuan(reference)}
          {item?.possiblyStale && !placeholder && <small className="nx-stale">可能是旧价</small>}
        </td>
        <td className="nx-amount">
          {part && !placeholder
            ? <button type="button" className={`nx-price-edit${actual == null ? ' is-unset' : ''}`} onClick={() => onEditPrice(id)} disabled={locked} aria-label={`编辑${label}实付价`}>{actual == null ? '填写' : formatYuan(actual)}</button>
            : '—'}
        </td>
        <td>
          <span className="nx-row-actions">
            {locked
              ? <button type="button" className="nx-icon-btn nx-locked" title="已锁定，点此解锁" aria-label={`解锁${label}`} onClick={() => dispatch({ type: 'toggleLock', slot: id })}><Lock size={15} /></button>
              : <button type="button" className="nx-btn nx-btn-outline-accent nx-btn-sm" aria-label={`${part ? '更换' : '选择'}${label}`} onClick={() => onPick(id)}>{part ? '更换' : '选择'}</button>}
            {part && !locked && !isPeripheral(id) && <button type="button" className="nx-icon-btn" title="锁定：重新优化时保留这件" aria-label={`锁定${label}`} onClick={() => dispatch({ type: 'toggleLock', slot: id })}><LockOpen size={15} /></button>}
            {part && !locked && <button type="button" className="nx-icon-btn nx-remove" aria-label={`移除${label}`} title="移除" onClick={() => dispatch({ type: 'removePart', slot: id })}><Trash2 size={15} /></button>}
          </span>
        </td>
      </tr>
    );
  };

  return (
    <div className="nx-page nx-editor">
      <button type="button" className="nx-link nx-back" onClick={onBack}><ArrowLeft size={17} />{backLabel}</button>
      <header className="nx-page-head nx-editor-head">
        <div className="nx-name-field">
          <input className="nx-name" value={build.name} onChange={e => dispatch({ type: 'rename', name: e.target.value })} aria-label="方案名称" size={Math.min(Math.max(build.name.length, 7), 25)} maxLength={40} />
          <Pencil size={17} aria-hidden />
        </div>
        {purpose && <span className="nx-tag" title={purpose.hint}>{['game', '4k', '1080p'].includes(purpose.id) && <Gamepad2 size={17} />}{purpose.label}</span>}
        {build.scenarios.includes('quiet') && <span className="nx-tag"><VolumeX size={17} />安静优先</span>}
        <span className="nx-editor-state" role="status">{draftStatus || saveText}</span>
      </header>

      <div className="nx-editor-content">
        <section className="nx-panel nx-build-panel" aria-labelledby="nx-build-heading">
          <header className="nx-section-head"><h2 id="nx-build-heading">配件清单</h2><span className="nx-muted">已选 {t.filled} / {t.slotCount} 项 · 锁定的配件在“重新优化其余”时保留</span></header>
          {changes.length > 0 && (
            <div className="nx-price-changes" role="status">
              <RefreshCw size={16} aria-hidden />
              <span>
                <strong>{changes.length} 件参考价有变动</strong>（合计 {changeTotal > 0 ? '+' : '−'}{formatYuan(Math.abs(changeTotal))}）：
                {changes.map(c => `${c.label} ${formatYuan(c.fromCents)} → ${formatYuan(c.toCents)}`).join('、')}
              </span>
              <button type="button" className="nx-btn nx-btn-outline" onClick={applyChanges}>全部更新</button>
            </div>
          )}
          <div className="nx-table-scroll">
            <table className="nx-build-table" aria-label="当前方案配件">
              <thead><tr><th scope="col">配件类别</th><th scope="col">型号</th><th scope="col" title={PRICE_NOTE}>目录参考价</th><th scope="col" title="你在商城看到的到手价或订单实付价，填 0 表示已有">实付价</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
              <tbody>
                {SLOTS.map(({ id, label }) => renderRow(id, label))}
                {build.custom.map(part => <tr key={part.id}><th scope="row"><span className="nx-slot-caption">自定义</span></th><td><strong>{part.name}</strong><div className="nx-muted small">{part.spec}</div></td><td>—</td><td className="nx-amount">{part.priceCents == null ? '—' : formatYuan(part.priceCents)}</td><td><button type="button" className="nx-icon-btn nx-remove" aria-label={`移除${part.name}`} onClick={() => dispatch({ type: 'removeCustom', id: part.id })}><Trash2 size={15} /></button></td></tr>)}
                <tr className="nx-group-row">
                  <th scope="rowgroup" colSpan={5}>外设<small>可选，计入整机总预算{t.peripheralCount > 0 ? ` · 小计 ${formatYuan(t.peripheralCents)}` : ''}</small></th>
                </tr>
                {PERIPHERALS.map(({ id, label }) => renderRow(id, label))}
              </tbody>
            </table>
          </div>
          <p className="nx-price-note">{PRICE_NOTE}</p>
        </section>
        {activeSlot ? picker : (
          <aside className="nx-panel nx-build-inspector">
            <div className="nx-inspector-scroll">
              <div className="nx-detail-money">
                <div><span><Database size={18} aria-hidden />{priceLabel}</span><strong>{formatYuan(t.grandTotalCents)}</strong></div>
                <div><span><Wallet size={18} aria-hidden />{over ? '超出预算' : '预算剩余'}</span><strong className={over ? 'nx-over-big' : 'nx-save-big'}>{formatYuan(Math.abs(t.remainingCents))}</strong></div>
              </div>
              <p className="nx-editor-sub">
                预算 {formatYuan(build.budgetCents)}
                {t.peripheralCount > 0 && ` · 含外设 ${formatYuan(t.peripheralCents)}`}
                {t.estimateCount > 0 && ` · ${t.estimateCount} 项按目录参考价`}
                {t.unknownPriceCount > 0 && ` · ${t.unknownPriceCount} 项待填价未计入`}
              </p>
              <hr />
              {filledCore ? <div className="nx-pill-row">
                <p className={`nx-pill ${pill.state}`} title={summary.text}><PillIcon size={16} aria-hidden />{pill.text}</p>
                {pill.routine.length > 0 && <span className="nx-routine">装机时设置：{pill.routine.join('、')}</span>}
              </div> : <p className="nx-muted">选好配件后在这里检查兼容性。</p>}
              {checks.length > 0 && <Fold icon={<BadgeCheck size={19} aria-hidden />} title="兼容性与装机前核对" extra={`${checks.length} 项`} open={pill.state !== 'ok'}>
                {bios && <p className="nx-muted">{bios.label}：下单前向商家确认 BIOS 版本。</p>}
                <ul className="nx-check-list">{[...checks].sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level]).map(check => <CheckRow key={check.id} check={check} />)}</ul>
              </Fold>}
              <div className="nx-power"><span>预估满载功耗</span><strong title={powerEstimated ? '部分功耗按同芯片 / 同规格型号估算' : undefined}>{power.estimatedLoadWatts == null ? '待补充规格' : `${powerEstimated ? '约 ' : ''}${power.estimatedLoadWatts} W`}</strong></div>
            </div>
            <div className="nx-detail-actions">
              <div>{actions}</div>
              <span className="nx-editor-links">
                {lockedCount > 0 && lockedCount < SLOTS.length && <button type="button" className="nx-link" onClick={onReoptimize} disabled={reoptimizing}
                  title={`保留已锁定的 ${lockedCount} 件，其余按预算 ${formatYuan(build.budgetCents)} 和当前用途重新挑选（锁定的配件作为硬约束）`}>
                  {reoptimizing ? <Loader2 className="spin" size={15} /> : <WandSparkles size={15} />}重新优化其余 {SLOTS.length - lockedCount} 件</button>}
                <button type="button" className="nx-link" title="把这份配置当作原机，去“旧机升级”比较升级方案" onClick={onUpgrade}><TrendingUp size={15} />当作原机升级</button>
              </span>
            </div>
          </aside>
        )}
      </div>

      {activeSlot && <footer className="nx-editor-footer">
        <div className="nx-footer-metrics">
          <span>{priceLabel} <strong>{formatYuan(t.grandTotalCents)}</strong></span>
          <span>{over ? '超出预算' : '预算剩余'} <strong className={over ? 'nx-over' : ''}>{formatYuan(Math.abs(t.remainingCents))}</strong></span>
          {filledCore && <span className={`nx-pill ${pill.state}`} title={summary.text}><PillIcon size={14} aria-hidden />{pill.text}</span>}
        </div>
        <div className="nx-footer-actions">
          <button type="button" className="nx-link" onClick={onClosePicker}>关闭换件，查看兼容性</button>
          {actions}
        </div>
      </footer>}
    </div>
  );
}
