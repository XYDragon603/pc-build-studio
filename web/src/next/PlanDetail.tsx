// 方案详情页（V2 设计稿第 4 页）：左侧完整配件清单，可逐件更换；右侧总价、预算剩余、性能、兼容状态与保存 / 导出。
// 推荐理由、装机前核对、数据依据、替代方案默认折叠。原方案卡片“展开详情”里的全部信息都在这里。
import { AlertTriangle, ArrowLeft, ArrowLeftRight, BarChart3, CheckCircle2, ChevronDown, ClipboardCheck, Database, Download, Loader2, Pencil, Save, ThumbsUp, Wallet, XCircle } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { PlanResult, PriceMode } from '../api/client';
import { API_TO_SLOT } from '../api/mapping';
import { SLOT_ICONS } from '../components/icons';
import { formatYuan } from '../domain/money';
import { buildChecks, compatSummary, gpuTier, planToBuild } from '../domain/plan';
import { describePrice, planPrices, reviewChecks } from '../domain/planPrices';
import { compatPill, shortName } from '../domain/planView';
import { vramHint } from '../domain/purposes';
import { SLOTS } from '../domain/slots';
import type { SlotId } from '../domain/types';
import { BudgetLine, PairingBlock, Performance, PILL_ICONS, ScoreBlock, V2_NAMES } from './PlanCard';
import { Thumb } from './Thumb';

/** 价格列标题与总价标签随价格模式变化 */
const PRICE_HEAD: Record<PriceMode, string> = { estimate: '目录参考价', manual: '价格（优先我的价格）', paid: '价格（优先订单实付）' };
const TOTAL_LABEL: Record<PriceMode, string> = { estimate: '目录参考价合计', manual: '预计总价（含我的价格）', paid: '预计总价（含订单实付）' };
const STATUS_TEXT = { feasible: '已确认可行推荐', conditional: '需满足条件的推荐', verification_required: '数据不足，待核实方案', degraded: '未达到最低使用需求的降级方案', over_budget_alternative: '超预算替代方案', infeasible: '无可行推荐' } as const;
const STATE_TEXT: Record<string, string> = { PASS: '已确认', CONDITIONAL: '需满足条件', UNKNOWN: '待核实', FAIL: '不兼容', NOT_APPLICABLE: '不适用' };
const PRODUCT_STATUS = { new: '全新', used: '二手', refurbished: '翻新', modified: '改装', engineering_sample: '工程样品', unknown: '状态未知' } as const;

interface Props {
  plan: PlanResult;
  budgetCents: number;
  scenarios: string[];
  priceMode: PriceMode;
  targetFps?: number;
  task?: string;
  onBack: () => void;
  /** 进入配置编辑；给了 slot 时直接打开该类别的换件列表 */
  onEdit: (plan: PlanResult, slot?: SlotId) => void;
  onSave: (plan: PlanResult) => Promise<void>;
  onExport: (plan: PlanResult) => void;
}

export function Fold({ icon, title, extra, children, open = false }: { icon: ReactNode; title: string; extra?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="nx-fold" open={open}>
      <summary>{icon}<span>{title}</span>{extra && <span className="nx-fold-extra">{extra}</span>}<ChevronDown size={18} className="nx-fold-chevron" aria-hidden /></summary>
      <div className="nx-fold-body">{children}</div>
    </details>
  );
}

export function PlanDetail({ plan, budgetCents, scenarios, priceMode, targetFps, task, onBack, onEdit, onSave, onExport }: Props) {
  const [saving, setSaving] = useState(false);
  const bySlot = new Map(plan.picks.map(p => [API_TO_SLOT[p.slot], p]));
  const gpu = bySlot.get('gpu')?.item;
  const reference = gpu?.performance?.referenceTest;
  const checks = useMemo(() => buildChecks(planToBuild(plan, budgetCents, scenarios)), [plan, budgetCents, scenarios]);
  const summary = compatSummary(checks);
  const pill = compatPill(checks);
  const PillIcon = PILL_ICONS[pill.state];
  const StatusIcon = summary.level === 'ok' ? CheckCircle2 : summary.level === 'warn' ? AlertTriangle : XCircle;
  const notes = plan.notes.filter(n => !n.startsWith('价格为参考价估算'));
  const prices = planPrices(plan);
  const review = reviewChecks(plan.compatibility);
  const urgent = review.filter(c => c.urgent);
  const left = budgetCents - plan.totalCents;
  const bench = plan.corePerformance?.benchmark;
  const nonNew = plan.picks.filter(p => p.item.productStatus && p.item.productStatus !== 'new');
  const alternatives = (plan.upgrades?.length ?? 0) + (plan.safeAlternative ? 1 : 0) + (plan.pairing?.alternatives.length ?? 0);

  const save = async () => {
    setSaving(true);
    try { await onSave(plan); } finally { setSaving(false); }
  };

  return (
    <div className="nx-page nx-detail">
      <button type="button" className="nx-link nx-back" onClick={onBack}><ArrowLeft size={17} /> 返回三档方案</button>
      <header className="nx-page-head"><h1>{V2_NAMES[plan.id]}方案详情</h1>{plan.recommendationStatus && <span className="nx-muted">{STATUS_TEXT[plan.recommendationStatus]}</span>}</header>

      <div className="nx-detail-grid">
        <section className="nx-panel nx-detail-main" aria-labelledby="nx-detail-parts">
          <h2 id="nx-detail-parts">配件清单</h2>
          <table className="nx-detail-table">
            <thead><tr><th scope="col">配件类别</th><th scope="col">型号</th><th scope="col">{PRICE_HEAD[priceMode]}</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
            <tbody>
              {SLOTS.map(({ id, label }) => {
                const pick = bySlot.get(id);
                const Icon = SLOT_ICONS[id];
                const placeholder = id === 'gpu' && plan.igpu ? '使用 CPU 核显' : id === 'cooler' && plan.stockCooler ? 'CPU 原装散热器' : null;
                const price = pick ? describePrice(pick.item) : null;
                return (
                  <tr key={id}>
                    <th scope="row"><span className="nx-detail-slot"><Icon size={19} aria-hidden />{label}</span></th>
                    <td>
                      <div className="nx-detail-model">
                        {pick && <Thumb src={pick.item.imageUrl} slot={id} size="sm" />}
                        <span><strong>{pick ? shortName(id, pick.item) : placeholder ?? '暂无合适型号'}</strong>
                          {pick && shortName(id, pick.item) !== pick.item.name && <small title={pick.item.name}>{pick.item.name}</small>}</span>
                      </div>
                    </td>
                    <td className="nx-detail-price">
                      {pick ? <><strong>{pick.item.estimatedPriceCents != null ? formatYuan(pick.item.estimatedPriceCents) : '—'}</strong><small className={price?.verified || price?.paid ? 'ok' : ''}>{price?.label}{price?.date ? ` · ${price.date}` : ''}</small></> : placeholder ? <strong>¥0</strong> : '—'}
                    </td>
                    <td><button type="button" className="nx-btn nx-btn-sm nx-btn-outline-accent" onClick={() => onEdit(plan, id)}>更换</button></td>
                  </tr>
                );
              })}
              {(plan.additionalCosts ?? []).map(cost => (
                <tr key={cost.id} className="nx-detail-extra">
                  <th scope="row"><span className="nx-detail-slot">附件</span></th>
                  <td><strong>{cost.name}</strong>{cost.quantity && cost.quantity > 1 ? ` × ${cost.quantity}` : ''}</td>
                  <td className="nx-detail-price"><strong>{formatYuan(cost.priceCents)}</strong><small>{cost.priceSource === 'estimate' ? '估算' : cost.priceSource === 'user' ? '我的价格' : ''}</small></td>
                  <td />
                </tr>
              ))}
              {plan.peripherals?.picks.map(pick => {
                const id = API_TO_SLOT[pick.slot];
                const Icon = SLOT_ICONS[id];
                return (
                  <tr key={pick.slot} className="nx-detail-extra">
                    <th scope="row"><span className="nx-detail-slot"><Icon size={19} aria-hidden />外设</span></th>
                    <td><strong title={pick.item.name}>{pick.item.name}</strong></td>
                    <td className="nx-detail-price"><strong>{pick.item.estimatedPriceCents != null ? formatYuan(pick.item.estimatedPriceCents) : '—'}</strong><small>{describePrice(pick.item).label}</small></td>
                    <td />
                  </tr>
                );
              })}
            </tbody>
          </table>
          {nonNew.length > 0 && <p className="nx-compat error" role="note"><AlertTriangle size={16} /> 含非全新 / 非原厂商品：{nonNew.map(p => `${p.item.name}（${PRODUCT_STATUS[p.item.productStatus!]}：${p.item.productStatusReason ?? ''}）`).join('；')}。无原厂保修，稳定性、功耗与规格需自行核实。</p>}

          <div className="nx-folds">
            <Fold icon={<ThumbsUp size={19} aria-hidden />} title="推荐理由">
              <ul className="nx-plan-reasons">
                {plan.picks.filter(p => p.reason).map(p => <li key={p.slot}><b>{SLOTS.find(s => s.id === API_TO_SLOT[p.slot])?.label ?? p.slot}</b>：{p.reason}</li>)}
                {notes.map(n => <li key={n}>{n}</li>)}
              </ul>
              <p className="nx-muted">{scenarios.includes('ai') && !plan.igpu && gpu ? `显存 ${gpu.specs.capacityGB}GB${/RTX|GTX/i.test(String(gpu.specs.chipset)) ? ' · CUDA' : ''}${vramHint(Number(gpu.specs.capacityGB)) ? ' · ' + vramHint(Number(gpu.specs.capacityGB)) : ''}` : gpuTier(gpu?.performance?.gaming?.index, plan.igpu)}</p>
              {plan.assessment && <ul className="nx-plan-reasons">
                <li>预算 {plan.assessment.budget === 'met' ? '满足' : '超出'} · 需求 {{ met: '满足', unmet: '未达到', unverified: '待核实' }[plan.assessment.requirements]}</li>
                <li>安装 {STATE_TEXT[plan.assessment.physical] ?? plan.assessment.physical} · 安全 {STATE_TEXT[plan.assessment.safety] ?? plan.assessment.safety}{plan.assessment.needsConfirmation ? ' · 需核对' : ''}</li>
                {plan.unmetRequirements?.length ? <li>未达到 {plan.unmetRequirements.join('、')}</li> : null}
              </ul>}
              {plan.budgetUse && <p className="nx-plan-budget nx-budget-use">本档只用了 {Math.round(plan.budgetUse.ratio * 100)}%（剩 {formatYuan(plan.budgetUse.unusedCents)}）：{plan.budgetUse.reason}。{plan.budgetUse.suggestion}</p>}
              {plan.pairing && <PairingBlock pairing={plan.pairing} />}
              {plan.score && <ScoreBlock score={plan.score} office={scenarios.includes('office')} />}
            </Fold>

            <Fold icon={<ClipboardCheck size={19} aria-hidden />} title="兼容性与装机前核对" extra={review.length ? `${review.length} 项${urgent.length ? ` · 优先核对 ${urgent.map(c => c.label).join('、')}` : ''}` : '无需核对'}>
              <p className={`nx-compat ${summary.level}`}><StatusIcon size={16} /> {summary.text}</p>
              {review.length > 0 && <ul className="nx-review-list">{review.map((c, i) => <li key={c.id + i} className={c.urgent ? 'urgent' : ''}>
                <b>{c.label} · {c.state}</b>
                <div>{c.required_action || c.detail}</div>
              </li>)}</ul>}
              {pill.routine.length > 0 && <p className="nx-muted">其中 {pill.routine.join('、')} 属于装机时顺手完成的常规设置（如开启内存 XMP / EXPO），卡片上不算“需满足条件”。</p>}
              {plan.powerLimitOption && <p className="nx-muted">CPU 散热证据不足时可降功耗运行：目标 {plan.powerLimitOption.targetW}W{plan.powerLimitOption.biosSettings?.length ? `，BIOS 设置 ${plan.powerLimitOption.biosSettings.join('、')}` : ''}。{plan.powerLimitOption.performanceNote ?? '性能降幅未量化。'}</p>}
            </Fold>

            <Fold icon={<BarChart3 size={19} aria-hidden />} title="数据依据" extra={`已核实报价 ${prices.verified}/${prices.items.length} 件${prices.paid ? ` · 历史实付 ${prices.paid} 件` : ''}`}>
              <h3>价格来源</h3>
              <p className="nx-muted">含已选外设，附件另计。已核实报价中有 {prices.inStock} 件录入时标为有货，购买前请复查价格与库存。目录参考价不是公开促销价，也不是订单实付价。</p>
              <ul className="nx-plan-reasons">{prices.items.map(i => <li key={i.id}>{i.name} · {i.label}{i.date && ' · ' + i.date}</li>)}
                {prices.estimatedExtras.map(c => <li key={c.id}>{c.name} · 估算 {formatYuan(c.priceCents)}</li>)}</ul>
              <h3>性能依据</h3>
              {bench ? <p><a href={bench.sourceUrl} target="_blank" rel="noreferrer">{bench.title ?? bench.game ?? bench.id}</a> · {bench.value} {bench.unit === 'fps-average' ? '平均 FPS' : bench.unit}{bench.p1Fps != null && ` · 1% Low ${bench.p1Fps} FPS`}</p>
                : plan.corePerformance?.proxy ? <p>{plan.corePerformance.proxy} {plan.corePerformance.metric ?? '缺失'} · 相对性能指数，不是帧率</p> : <p className="nx-muted">没有性能数据</p>}
              {reference && <p className="nx-muted">同芯片参考频率测试 · {reference.boostMHz} MHz：{reference.card} · {reference.driver} · {reference.platform}；{Object.entries(reference.scores).map(([name, points]) => name + ' ' + points + ' 分').join(' / ')}。仅供同芯片对照，不代表所选非公版实测，不参与游戏帧率排序。<a href={reference.sourceUrl} target="_blank" rel="noreferrer">查看 {reference.publishedAt} 原文</a></p>}
              {plan.diagnostics && <p className="nx-muted small">生成于 {new Date(plan.diagnostics.generatedAt).toLocaleString('zh-CN')} · 版本 {plan.diagnostics.appVersion ?? plan.diagnostics.softwareVersion} · 规则 {plan.diagnostics.compatibilityVersion ?? plan.diagnostics.rulesVersion} · 目录快照 {(plan.diagnostics.catalogSnapshotId ?? plan.diagnostics.dataSnapshotId).slice(0, 12)}</p>}
            </Fold>

            <Fold icon={<ArrowLeftRight size={19} aria-hidden />} title="替代方案" extra={alternatives ? `${alternatives} 个` : '无'}>
              {plan.upgrades?.length ? <><h3>预算内升级选项</h3><ul className="nx-plan-reasons">{plan.upgrades.map(option => (
                <li key={option.picks.map(p => p.item.id).join('|')}>
                  <b>{option.picks.find(p => p.slot === 'GPU')?.item.name ?? option.picks[0]?.item.name}</b> · {formatYuan(option.totalCents)}（{option.extraCents >= 0 ? '多' : '少'} {formatYuan(Math.abs(option.extraCents))}）
                  <p>{option.reason}</p>
                  <button type="button" className="nx-link" onClick={() => onEdit({ ...option, budgetCents, lockedCents: 0, notes: [option.reason] })}>改用这套并编辑</button>
                </li>
              ))}</ul></> : null}
              {plan.safeAlternative && <><h3>无待核实项的备选</h3><p>{plan.safeAlternative.picks.find(p => p.slot === 'GPU')?.item.name} · {formatYuan(plan.safeAlternative.totalCents)} · {plan.safeAlternative.reason}{plan.safeAlternative.coreChangePercent != null ? `（核心性能 ${plan.safeAlternative.coreChangePercent}%）` : ''}</p></>}
              {!alternatives && <p className="nx-muted">本档预算内没有可比较的其他组合。</p>}
              {plan.pairing && plan.pairing.alternatives.length > 0 && <p className="nx-muted">CPU 与显卡的其他组合及未选原因见“推荐理由”里的搭配分析。</p>}
            </Fold>
          </div>
        </section>

        <aside className="nx-panel nx-detail-side">
          <div className="nx-detail-money">
            <div><span><Database size={18} aria-hidden />{TOTAL_LABEL[priceMode]}</span><strong>{formatYuan(plan.totalCents)}</strong></div>
            <div><span><Wallet size={18} aria-hidden />{left >= 0 ? '预算剩余' : '超出预算'}</span><strong className={left >= 0 ? 'nx-save-big' : 'nx-over-big'}>{formatYuan(Math.abs(left))}</strong></div>
          </div>
          <BudgetLine plan={plan} budgetCents={budgetCents} totalCents={plan.totalCents} />
          {plan.costBreakdown && plan.costBreakdown.requiredAccessoriesCents > 0 && (
            <p className="nx-plan-budget">含必需附件 {formatYuan(plan.costBreakdown.requiredAccessoriesCents)}（八件套 {formatYuan(plan.costBreakdown.coreCents)}）{plan.costBreakdown.accessoryPriceStatus !== 'known' ? ` · 附件为估算价，完整价 ${formatYuan(plan.costBreakdown.estimatedRangeCents[0])}–${formatYuan(plan.costBreakdown.estimatedRangeCents[1])}` : ''}</p>
          )}
          {plan.peripherals && plan.peripherals.picks.length > 0 && <p className="nx-plan-budget">含外设 {formatYuan(plan.peripherals.totalCents)}</p>}
          <hr />
          <Performance plan={plan} scenarios={scenarios} targetFps={targetFps} task={task} />
          <div className="nx-pill-row">
            <p className={`nx-pill ${pill.state}`} title={summary.text}><PillIcon size={16} aria-hidden />{pill.text}</p>
            {pill.routine.length > 0 && <span className="nx-routine">装机时设置：{pill.routine.join('、')}</span>}
          </div>
          <div className="nx-detail-actions">
            <button type="button" className="nx-link" onClick={() => onEdit(plan)}><Pencil size={15} /> 进入配置编辑（锁定、改价、旧机升级）</button>
            <div>
              <button type="button" className="nx-btn nx-btn-outline nx-btn-lg" disabled={saving} onClick={() => void save()}>{saving ? <Loader2 className="spin" /> : <Save />}保存方案</button>
              <button type="button" className="nx-btn nx-btn-primary nx-btn-lg" onClick={() => onExport(plan)}><Download />导出清单</button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
