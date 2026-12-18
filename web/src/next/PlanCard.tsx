import { AlertCircle, ArrowRight, Check, ChevronDown, ChevronRight, Copy, Gauge, HelpCircle, Leaf, Rocket, Scale, SearchX, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PlanResult, ScorePart } from '../api/client';
import { API_TO_SLOT } from '../api/mapping';
import { formatYuan } from '../domain/money';
import { purposeOfScenarios } from '../domain/purposes';
import { compatPill, defaultTargetFps, fpsAgainstTarget, shortName } from '../domain/planView';
import { buildChecks, compatSummary, planToBuild } from '../domain/plan';
import { slotDef } from '../domain/slots';
import { SLOT_ICONS } from '../components/icons';
import { Thumb } from './Thumb';

const PLAN_ICONS = { save: Leaf, balanced: Scale, plus: Rocket };
const CARD_SLOTS = ['cpu', 'gpu', 'ram', 'ssd', 'psu'] as const;
/** V2 界面的档位名与一句话定位；接口里的 label（省钱版 / 推荐版 / 进阶版）仍用于导出和提示 */
export const V2_NAMES = { save: '省钱', balanced: '均衡', plus: '加强' } as const;
const TAGLINES = { save: '约为预算的 80%，够用为主', balanced: '按输入预算，兼顾性能与品质', plus: '约为预算的 120%，追求更高性能' } as const;
export const PILL_ICONS = { ok: Check, cond: AlertCircle, unknown: HelpCircle, fail: XCircle } as const;

export const TIER_NAMES = { save: '省钱版', balanced: '推荐版', plus: '进阶版' } as const;

const SCORE_LABELS: Record<ScorePart, string> = { gpu: '显卡性能代理', cpu: 'CPU 性能代理', memory: '内存', storage: '硬盘', quality: '供电与散热依据', noise: '噪音实测依据', trust: '数据可信度', balance: 'CPU 与 GPU 匹配', upgrade: '升级潜力' };

/** 综合评分（0–100）与分项：分项是同一目录里候选之间的相对值，不代表实际帧数 */
export function ScoreBlock({ score, office }: { score: NonNullable<PlanResult['score']>; office: boolean }) {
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

export interface PlanCardProps {
  plan: PlanResult;
  budgetCents: number;
  scenarios: string[];
  onChoose: (plan: PlanResult) => void;
  /** 打开方案详情页 */
  onDetail: (plan: PlanResult) => void;
  layout?: 'card' | 'list';
  /** 用户填的目标帧率；没有时按细分任务取默认值 */
  targetFps?: number;
  task?: string;
}

export function PlanCard(props: PlanCardProps) {
  return props.plan.infeasible ? <InfeasibleCard {...props} /> : <FeasibleCard {...props} />;
}

/** 本档目标预算与差额：“目标 ¥4,800（预算的 80%）· 比目标省 ¥132” */
export function BudgetLine({ plan, budgetCents, totalCents }: { plan: PlanResult; budgetCents: number; totalCents: number }) {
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
function InfeasibleCard({ plan, budgetCents, layout = 'card' }: PlanCardProps) {
  const PlanIcon = PLAN_ICONS[plan.id];
  return (
    <article className={`nx-plan nx-plan-infeasible nx-plan-${layout}`}>
      <header className="nx-plan-head">
        <div><h3><PlanIcon size={21} />{V2_NAMES[plan.id]}</h3><span className="nx-muted">目标 {formatYuan(plan.targetCents)}</span></div>
        <span className="nx-tag error"><SearchX size={14} />未找到方案</span>
      </header>
      <ul className="nx-plan-reasons">{plan.reasons?.map(r => <li key={r}>{r}</li>)}</ul>
      {plan.minFeasibleCents ? <p className="nx-plan-budget">能找到的最低完整配置约 <strong>{formatYuan(plan.minFeasibleCents)}</strong>（输入预算 {formatYuan(budgetCents)}）</p> : null}
      {plan.suggestions?.length ? <div className="nx-plan-suggest"><span>可以这样调整：</span><ul>{plan.suggestions.map(s => <li key={s}>{s}</li>)}</ul></div> : null}
    </article>
  );
}

function FeasibleCard({ plan, budgetCents, scenarios, onChoose, onDetail, layout = 'card', targetFps, task }: PlanCardProps) {
  const PlanIcon = PLAN_ICONS[plan.id];
  const bySlot = new Map(plan.picks.map(p => [API_TO_SLOT[p.slot], p]));
  const gpu = bySlot.get('gpu')?.item;
  const cpu = bySlot.get('cpu')?.item;
  const hero = plan.igpu ? cpu : gpu;
  const checks = useMemo(() => buildChecks(planToBuild(plan, budgetCents, scenarios)), [plan, budgetCents, scenarios]);
  const summary = compatSummary(checks);
  const pill = compatPill(checks);
  const PillIcon = PILL_ICONS[pill.state];
  const delta = budgetCents - plan.totalCents;
  const rows = (layout === 'list' ? CARD_SLOTS.slice(0, 2) : CARD_SLOTS).map(slotDef);

  return (
    <article className={`nx-plan nx-plan-${layout}${plan.id === 'balanced' ? ' featured' : ''}`}>
      <div className="nx-plan-top">
        <header className="nx-plan-title">
          <h3><PlanIcon size={22} aria-hidden />{V2_NAMES[plan.id]}</h3>
          {plan.id === 'balanced' && <span className="nx-badge">推荐</span>}
          {plan.sameAs && <span className="nx-tag" title={plan.notes[0]}><Copy size={14} />与{TIER_NAMES[plan.sameAs]}相同</span>}
        </header>
        <div className="nx-plan-pricebox">
          <div>
            <p className="nx-plan-total"><strong>{formatYuan(plan.totalCents)}</strong>
              <span className={delta >= 0 ? 'nx-save' : 'nx-over-soft'}>{delta >= 0 ? `节省 ${formatYuan(delta)}` : `超出 ${formatYuan(-delta)}`}</span></p>
            <p className="nx-muted nx-plan-tagline">{TAGLINES[plan.id]}</p>
          </div>
          <Thumb src={hero?.imageUrl} slot={plan.igpu ? 'cpu' : 'gpu'} size="md" />
        </div>
      </div>

      <ul className="nx-plan-parts">
        {rows.map(({ id, label }) => {
          const pick = bySlot.get(id);
          const Icon = SLOT_ICONS[id];
          const full = id === 'gpu' && plan.igpu ? '使用 CPU 核显' : (pick?.item.name ?? '暂无合适型号');
          const short = id === 'gpu' && plan.igpu ? 'CPU 核显' : pick ? shortName(id, pick.item) : '暂无合适型号';
          return (
            <li key={id} title={full}>
              <Icon size={17} aria-hidden />
              <span className="nx-slot">{label}</span>
              <span className="nx-part-name">{short}</span>
            </li>
          );
        })}
      </ul>

      <Performance plan={plan} scenarios={scenarios} targetFps={targetFps} task={task} />

      <div className="nx-plan-foot">
        <div className="nx-pill-row">
          <p className={`nx-pill ${pill.state}`} title={summary.text}><PillIcon size={16} aria-hidden />{pill.text}</p>
          {pill.routine.length > 0 && <span className="nx-routine" title="装机时顺手完成的常规设置，详情里有具体说明">装机时设置：{pill.routine.join('、')}</span>}
        </div>
        <div className="nx-plan-actions">
          <button type="button" className="nx-btn nx-btn-outline" onClick={() => onDetail(plan)}>
            查看详情<ChevronRight size={16} />
          </button>
          <button type="button" className={`nx-btn ${plan.id === 'balanced' ? 'nx-btn-primary' : 'nx-btn-outline-accent'}`} onClick={() => onChoose(plan)}>
            选择此方案<ArrowRight size={16} />
          </button>
        </div>
      </div>

    </article>
  );
}

/** 性能区：有同条件帧率实测时显示预计平均帧率、1% Low 和目标达标情况；否则显示相对性能指数（不是帧率） */
export function Performance({ plan, scenarios, targetFps, task }: { plan: PlanResult; scenarios: string[]; targetFps?: number; task?: string }) {
  const core = plan.corePerformance;
  const bench = core?.benchmark;
  const scene = purposeOfScenarios(scenarios)?.label ?? '';
  if (bench?.unit === 'fps-average') {
    const target = targetFps && targetFps > 0 ? targetFps : defaultTargetFps(task);
    const vs = fpsAgainstTarget(bench.value, target);
    return (
      <div className="nx-perf">
        <p className="nx-perf-label">{scene} · {bench.title ?? bench.game ?? '同条件实测'} · 预计平均帧率</p>
        <p className="nx-perf-value"><strong>{Math.round(bench.value)} FPS</strong>{bench.p1Fps != null && <span>1% Low <b>{Math.round(bench.p1Fps)} FPS</b></span>}</p>
        <div className="nx-perf-bar" role="meter" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.round(bench.value)} aria-label="相对目标帧率"><i className={vs.met ? 'met' : 'short'} style={{ width: `${vs.percent}%` }} /></div>
        <p className={`nx-perf-target ${vs.met ? 'met' : 'short'}`}>目标 {target} FPS{targetFps ? '' : '（默认）'} · {vs.met ? '已达标' : `差 ${vs.gap} FPS`}</p>
      </div>
    );
  }
  if (bench) return (
    <div className="nx-perf">
      <p className="nx-perf-label">{scene} · {bench.title ?? bench.id}</p>
      <p className="nx-perf-value"><strong>{bench.value}</strong><span>{bench.unit}</span></p>
    </div>
  );
  const ai = scenarios.includes('ai') && !plan.igpu;
  return (
    <div className="nx-perf">
      <p className="nx-perf-label">{scene}{ai ? ' · 显存与算力' : core?.proxy ? ` · ${core.proxy}` : ''}</p>
      <p className="nx-perf-value">{ai ? <strong>{core?.vram ?? 0}GB 显存</strong> : core?.metric != null ? <strong>{Math.round(core.metric)}</strong> : <strong>—</strong>}
        <span>{ai ? (core?.metric != null ? `算力参考 ${Math.round(core.metric)}` : '') : '相对性能指数，不是帧率'}</span></p>
      {!ai && <p className="nx-perf-target">在高级选项里选择“对照实测”可显示预计帧率</p>}
    </div>
  );
}

const signed = (v: number | null) => (v == null ? '无法比较' : `${v > 0 ? '+' : ''}${v}%`);
const BALANCE_TEXT: Record<string, string> = { matched: '搭配均衡', 'cpu-limited': 'CPU 偏弱', 'cpu-surplus': 'CPU 偏强', unknown: '无法判断' };

/** CPU 与显卡搭配：用途侧重、是否匹配、同预算换件收益、跑分依据（代理 / 缺失时明确标注） */
export function PairingBlock({ pairing }: { pairing: NonNullable<PlanResult['pairing']> }) {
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
