import { planPrices, reviewChecks } from '../domain/planPrices';
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, Crown, Gauge, Leaf, Pencil, Rocket, SearchX, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PlanResult, ScorePart } from '../api/client';
import { API_TO_SLOT } from '../api/mapping';
import { formatYuan } from '../domain/money';
import { vramHint } from '../domain/purposes';
import { buildChecks, compatSummary, gpuTier, planToBuild } from '../domain/plan';
import { SLOTS, slotDef } from '../domain/slots';
import { SLOT_ICONS } from '../components/icons';
import { Thumb } from './Thumb';

const PLAN_ICONS = { save: Leaf, balanced: Crown, plus: Rocket };
const COMPARISON_SLOTS = ['gpu', 'cpu', 'ram', 'ssd'] as const;
const COMPARISON_IDS = new Set<string>(COMPARISON_SLOTS);

const TIER_NAMES = { save: '省钱版', balanced: '推荐版', plus: '进阶版' } as const;

const SCORE_LABELS: Record<ScorePart, string> = { gpu: '显卡性能代理', cpu: 'CPU 性能代理', memory: '内存', storage: '硬盘', quality: '供电与散热依据', noise: '噪音实测依据', trust: '数据可信度', balance: 'CPU 与 GPU 匹配', upgrade: '升级潜力' };

/** 综合评分（0–100）与分项：分项是同一目录里候选之间的相对值，不代表实际帧数 */
function ScoreBlock({ score, office }: { score: NonNullable<PlanResult['score']>; office: boolean }) {
  const [open, setOpen] = useState(false);
  const parts = (Object.keys(SCORE_LABELS) as ScorePart[]).filter(k => score.parts[k] != null && !(office && k === 'gpu'));
  return (
    <div className="nx-plan-score">
      <button type="button" className="nx-link" aria-expanded={open} onClick={() => setOpen(v => !v)}
        title={`按用途加权的整机评分（评分配置 ${score.version}）。分项是同一配件库里候选之间的相对值，用来比较方案，不代表实际帧数或 AI 吞吐。`}>
        <Gauge size={15} aria-hidden /> 综合评分 <strong>{score.total.toFixed(1)}</strong><ChevronDown size={14} className={open ? 'rot' : ''} />
      </button>
      {open && <ul className="nx-score-parts">
        {score.performanceBasis && <li><span>{score.performanceBasis}；仅在同场景、同版本内比较</span></li>}
        {parts.map(k => (
          <li key={k}><span>{SCORE_LABELS[k]}</span><span className="nx-score-bar" aria-hidden><i style={{ width: `${score.parts[k]}%` }} /></span><span>{score.parts[k]}</span></li>
        ))}
        {score.bottleneck > 0 && <li className="warn"><span>CPU 瓶颈风险扣分</span><span /><span>−{score.bottleneck}</span></li>}
      </ul>}
    </div>
  );
}

export function PlanCard(props: { plan: PlanResult; budgetCents: number; scenarios: string[]; onChoose: (plan: PlanResult) => void }) {
  return props.plan.infeasible ? <InfeasibleCard {...props} /> : <FeasibleCard {...props} />;
}

/** 本档目标预算与差额：“目标 ¥4,800（预算的 80%）· 比目标省 ¥132” */
function BudgetLine({ plan, budgetCents, totalCents }: { plan: PlanResult; budgetCents: number; totalCents: number }) {
  const target = plan.targetCents;
  const delta = totalCents - target;
  const ratio = Math.round((target / budgetCents) * 100);
  return (
    <p className="nx-plan-budget">
      目标 {formatYuan(target)}{ratio !== 100 ? `（预算的 ${ratio}%）` : ''} · {delta > 0 ? <strong className="nx-over">超出 {formatYuan(delta)}</strong> : `比目标省 ${formatYuan(-delta)}`}
      {ratio !== 100 && <> · 比输入预算{totalCents > budgetCents ? `多 ${formatYuan(totalCents - budgetCents)}` : `少 ${formatYuan(budgetCents - totalCents)}`}</>}
    </p>
  );
}

/** 这一档找不到可行方案：说明原因、最低可行预算和可以怎么调 */
function InfeasibleCard({ plan, budgetCents }: { plan: PlanResult; budgetCents: number }) {
  const PlanIcon = PLAN_ICONS[plan.id];
  return (
    <article className="nx-plan nx-plan-infeasible">
      <header className="nx-plan-head">
        <div><h3><PlanIcon size={21} />{plan.label}</h3><span className="nx-muted">目标 {formatYuan(plan.targetCents)}</span></div>
        <span className="nx-tag error"><SearchX size={14} />未找到方案</span>
      </header>
      <ul className="nx-plan-reasons">{plan.reasons?.map(r => <li key={r}>{r}</li>)}</ul>
      {plan.minFeasibleCents ? <p className="nx-plan-budget">能找到的最低完整配置约 <strong>{formatYuan(plan.minFeasibleCents)}</strong>（输入预算 {formatYuan(budgetCents)}）</p> : null}
      {plan.suggestions?.length ? <div className="nx-plan-suggest"><span>可以这样调整：</span><ul>{plan.suggestions.map(s => <li key={s}>{s}</li>)}</ul></div> : null}
    </article>
  );
}

function FeasibleCard({ plan, budgetCents, scenarios, onChoose }: { plan: PlanResult; budgetCents: number; scenarios: string[]; onChoose: (plan: PlanResult) => void }) {
  const [showNotes, setShowNotes] = useState(false);
  const PlanIcon = PLAN_ICONS[plan.id];
  const bySlot = new Map(plan.picks.map(p => [API_TO_SLOT[p.slot], p]));
  const gpu = bySlot.get('gpu')?.item;
  const cpu = bySlot.get('cpu')?.item;
  const hero = plan.igpu ? cpu : gpu;
  const reference = gpu?.performance?.referenceTest;
  const summary = useMemo(() => compatSummary(buildChecks(planToBuild(plan, budgetCents, scenarios))), [plan, budgetCents, scenarios]);
  const diff = plan.targetCents - plan.totalCents;
  const notes = plan.notes.filter(n => !n.startsWith('价格为参考价估算'));
  const prices = planPrices(plan);
  const review = reviewChecks(plan.compatibility);
  const urgent = review.filter(c => c.urgent);
  const StatusIcon = summary.level === 'ok' ? CheckCircle2 : summary.level === 'warn' ? AlertTriangle : XCircle;

  return (
    <article className={`nx-plan${plan.id === 'balanced' ? ' featured' : ''}`}>
      <header className="nx-plan-head">
        <div>
          <h3><PlanIcon size={21} />{plan.label}</h3>
          <span className="nx-muted" title={scenarios.includes('ai') && !plan.igpu ? vramHint(Number(gpu?.specs.capacityGB)) ?? undefined : undefined}>
            {scenarios.includes('ai') && !plan.igpu && gpu ? `显存 ${gpu.specs.capacityGB}GB${/RTX|GTX/i.test(String(gpu.specs.chipset)) ? ' · CUDA' : ''}` : gpuTier(gpu?.performance?.gaming?.index, plan.igpu)}
          </span>
        </div>
        {plan.sameAs ? <span className="nx-tag" title={plan.notes[0]}><Copy size={14} />与{TIER_NAMES[plan.sameAs]}相同</span>
          : diff < 0 && <span className="nx-tag warn"><AlertTriangle size={14} />超目标 {formatYuan(-diff)}</span>}
      </header>

      <div className="nx-plan-hero">
        <div className="nx-plan-price"><span>预计总价</span><strong>{formatYuan(plan.totalCents)}</strong><BudgetLine plan={plan} budgetCents={budgetCents} totalCents={plan.totalCents} />
          {plan.costBreakdown && plan.costBreakdown.requiredAccessoriesCents > 0 && (
            <p className="nx-plan-budget">含必需附件 {formatYuan(plan.costBreakdown.requiredAccessoriesCents)}（八件套 {formatYuan(plan.costBreakdown.coreCents)}）{plan.costBreakdown.accessoryPriceStatus !== 'known' ? ` · 附件为估算价，完整价 ${formatYuan(plan.costBreakdown.estimatedRangeCents[0])}–${formatYuan(plan.costBreakdown.estimatedRangeCents[1])}` : ''}</p>
          )}</div>
        <Thumb src={hero?.imageUrl} slot={plan.igpu ? 'cpu' : 'gpu'} size="xl" />
      </div>

      <ul className="nx-plan-parts">
        {COMPARISON_SLOTS.map(slotDef).map(({ id, label }) => {
          const pick = bySlot.get(id);
          const Icon = SLOT_ICONS[id];
          const name = id === 'gpu' && plan.igpu ? '使用 CPU 核显' : (pick?.item.name ?? '暂无合适型号');
          return (
            <li key={id} title={name}>
              <Icon size={16} aria-hidden />
              <span className="nx-slot">{label}</span>
              <span className="nx-part-name">{name}</span>
            </li>
          );
        })}
      </ul>

      <p className={`nx-compat ${summary.level}`}><StatusIcon size={16} /> {plan.compatibility?.overall} · {summary.text}</p>
      {plan.picks.some(p => p.item.productStatus && p.item.productStatus !== 'new') && (
        <p className="nx-compat error" role="note">
          <AlertTriangle size={16} /> 含非全新 / 非原厂商品：{plan.picks.filter(p => p.item.productStatus && p.item.productStatus !== 'new')
            .map(p => `${p.item.name}（${({ new: '全新', used: '二手', refurbished: '翻新', modified: '改装', engineering_sample: '工程样品', unknown: '状态未知' } as const)[p.item.productStatus!]}：${p.item.productStatusReason ?? ''}）`).join('；')}。无原厂保修，稳定性、功耗与规格需自行核实。
        </p>
      )}
      {plan.recommendationStatus && <p className="nx-muted">{{ feasible: '已确认可行推荐', conditional: '条件通过，需满足指定条件', verification_required: '数据不足，待核实方案', degraded: '未达到最低使用需求的降级方案', over_budget_alternative: '超预算替代方案', infeasible: '无可行推荐' }[plan.recommendationStatus]}</p>}
      {review.length > 0 && <details className="nx-notes nx-review">
        <summary>装机前核对 · {review.length} 项{urgent.length > 0 && <strong>优先核对 {urgent.map(c => c.label).join('、')}</strong>}</summary>
        <ul>{review.map((c, i) => <li key={c.id + i}>
          <b>{c.label} · {c.state}</b>
          <div>{c.required_action || c.detail}</div>
        </li>)}</ul>
      </details>}
      {prices.items.length > 0 && <details className="nx-plan-budget">
        <summary style={{ cursor: 'pointer' }}>
          {prices.paid > 0 && '历史实付 ' + prices.paid + ' 件 · '}已核实报价 {prices.verified}/{prices.items.length} 件
          {prices.verified < prices.items.length && <span className="nx-stale"> · {prices.items.length - prices.verified} 件待核价</span>}
          {prices.estimatedExtras.length > 0 && ' · 另含附件估算'}
        </summary>
        <p className="nx-muted">含已选外设，附件另计。已核实报价中有 {prices.inStock} 件录入时标为有货，购买前请复查价格与库存。</p>
        <ul>{prices.items.map(i => <li key={i.id}>{i.name} · {i.label}{i.date && ' · ' + i.date}</li>)}
          {prices.estimatedExtras.map(c => <li key={c.id}>{c.name} · 估算 {formatYuan(c.priceCents)}</li>)}
        </ul>
      </details>}
      {reference && <details className="nx-muted">
        <summary>同芯片参考频率测试 · {reference.boostMHz} MHz</summary>
        <p>{reference.card} · {reference.driver}<br/>{reference.platform}</p>
        <p>{Object.entries(reference.scores).map(([name,points]) => name + ' ' + points + ' 分').join(' / ')}</p>
        <p>仅供同芯片对照，不代表所选非公版实测，不参与游戏帧率排序。
          <a href={reference.sourceUrl} target="_blank" rel="noreferrer">查看 {reference.publishedAt} 原文</a></p>
      </details>}
      {plan.corePerformance?.benchmark && <p className="nx-muted"><a href={plan.corePerformance.benchmark.sourceUrl} target="_blank" rel="noreferrer">{plan.corePerformance.benchmark.title ?? plan.corePerformance.benchmark.game ?? plan.corePerformance.benchmark.id}</a> · {plan.corePerformance.benchmark.value} {plan.corePerformance.benchmark.unit === 'fps-average' ? '平均 FPS' : plan.corePerformance.benchmark.unit}
        {plan.corePerformance.benchmark.p1Fps != null && ' · P1 低帧 ' + plan.corePerformance.benchmark.p1Fps + ' FPS'}</p>}
      {plan.corePerformance?.proxy && plan.corePerformance.metric != null && <p className="nx-muted">{plan.corePerformance.proxy} {plan.corePerformance.metric} · 性能代理</p>}
      {plan.assessment && <ul className="nx-plan-reasons">
        <li>预算 {plan.assessment.budget === 'met' ? '满足' : '超出'} · 需求 {{ met: '满足', unmet: '未达到', unverified: '待核实' }[plan.assessment.requirements]}</li>
        <li>安装 {plan.assessment.physical} · 安全 {plan.assessment.safety}{plan.assessment.needsConfirmation ? ' · 需核对' : ''}</li>
        {plan.unmetRequirements?.length ? <li>未达到 {plan.unmetRequirements.join('、')}</li> : null}
      </ul>}
      {plan.budgetUse && <p className="nx-plan-budget nx-budget-use">本档只用了 {Math.round(plan.budgetUse.ratio * 100)}%（剩 {formatYuan(plan.budgetUse.unusedCents)}）：{plan.budgetUse.reason}。{plan.budgetUse.suggestion}</p>}
      {plan.pairing && <PairingBlock pairing={plan.pairing} />}
      {plan.upgrades?.length ? <details className="nx-notes"><summary>预算内升级选项</summary><ul>{plan.upgrades.map(option => (
        <li key={option.picks.map(p => p.item.id).join('|')}>
          {option.picks.find(p => p.slot === 'GPU')?.item.name ?? option.picks[0]?.item.name} · {formatYuan(option.totalCents)} · {option.compatibility?.overall}
          <p>{option.reason}</p>
          <button type="button" className="nx-link" onClick={() => onChoose({ ...option, budgetCents, lockedCents: 0, notes: [option.reason] })}>查看并编辑此配置</button>
        </li>
      ))}</ul></details> : null}
      {plan.score && <ScoreBlock score={plan.score} office={scenarios.includes('office')} />}

      {plan.peripherals && plan.peripherals.picks.length > 0 && (
        <div className="nx-plan-peripherals" title={plan.peripherals.picks.map(p => `${p.item.name}：${p.reason}`).join('\n')}>
          <span>外设 <strong>{formatYuan(plan.peripherals.totalCents)}</strong><small>已计入预计总价与预算</small></span>
          <ul>
            {plan.peripherals.picks.map(pick => {
              const id = API_TO_SLOT[pick.slot];
              const Icon = SLOT_ICONS[id];
              return <li key={pick.slot}><Icon size={14} aria-hidden /><span className="nx-part-name">{pick.item.name}</span></li>;
            })}
          </ul>
        </div>
      )}

      <div className="nx-notes">
        <button type="button" className="nx-link" aria-expanded={showNotes} onClick={() => setShowNotes(v => !v)}>
          <ChevronDown size={14} className={showNotes ? 'rot' : ''} /> 查看其余配件
        </button>
        {showNotes && <ul>
          {SLOTS.filter(slot => !COMPARISON_IDS.has(slot.id)).map(({ id, label }) =>
            <li key={id}>{label} · {bySlot.get(id)?.item.name ?? (id === 'cooler' && plan.stockCooler ? 'CPU 原装散热器' : '暂无合适型号')}</li>)}
          {notes.map(note => <li key={note}>{note}</li>)}
        </ul>}
      </div>

      <button type="button" className={`nx-btn ${plan.id === 'balanced' ? 'nx-btn-primary' : 'nx-btn-outline'} nx-btn-block`} onClick={() => onChoose(plan)}>
        <Pencil size={16} /> 编辑这套
      </button>
    </article>
  );
}

const signed = (v: number | null) => (v == null ? '无法比较' : `${v > 0 ? '+' : ''}${v}%`);
const BALANCE_TEXT: Record<string, string> = { matched: '搭配均衡', 'cpu-limited': 'CPU 偏弱', 'cpu-surplus': 'CPU 偏强', unknown: '无法判断' };

/** CPU 与显卡搭配：用途侧重、是否匹配、同预算换件收益、跑分依据（代理 / 缺失时明确标注） */
function PairingBlock({ pairing }: { pairing: NonNullable<PlanResult['pairing']> }) {
  const { current, balance, alternatives, evidence, useCase } = pairing;
  return (
    <details className="nx-notes nx-pairing">
      <summary>CPU 与显卡搭配{balance ? ` · ${BALANCE_TEXT[balance.status]}` : ''}{evidence.proxy ? ' · 代理估算' : ''}</summary>
      <p>{current.cpu}（{current.cpuLabel} {current.cpuMetric ?? '缺失'}）+ {current.gpu}（{current.gpuLabel} {current.gpuMetric ?? '缺失'}）</p>
      {useCase && <p className="nx-muted">{useCase.text}</p>}
      {balance && <p>{balance.detail}</p>}
      {alternatives.length > 0 ? <ul>{alternatives.map(a => (
        <li key={a.id}>
          <strong>{a.label}</strong>：{a.cpu} + {a.gpu}，总价{a.deltaCents >= 0 ? '多' : '少'} {formatYuan(Math.abs(a.deltaCents))}；
          {current.cpuLabel} {signed(a.cpuChangePercent)}、{current.gpuLabel} {signed(a.gpuChangePercent)}，核心性能 {signed(a.coreChangePercent)}
          <p className="nx-muted">未选原因：{a.why}</p>
        </li>
      ))}</ul> : <p className="nx-muted">本档预算内没有可比较的其他 CPU / 显卡组合。</p>}
      <p className="nx-muted small">比较了 {pairing.pairsCompared} 个预算内组合。{evidence.notes.join('；')}</p>
    </details>
  );
}
