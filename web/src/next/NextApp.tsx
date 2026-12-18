import { Boxes, Cpu, Folder, JapaneseYen, TrendingUp } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import { api, ApiError, type CatalogItem, type PlanResult } from '../api/client';
import { fromApi, sameContent, SLOT_TO_API, toApiInput } from '../api/mapping';
import type { PlanSummary } from '../components/PlansDialog';
import { PriceDialog, type PriceRequest } from '../components/PriceDialog';
import { buildReducer } from '../domain/build';
import { UpgradePage } from './UpgradePage';
import { catalogToCandidate } from '../domain/catalog';
import { buildMarkdown, downloadText } from '../domain/exportList';
import { emptyBuild, INTEGRATED_GPU_NAME, isIntegratedGpu, planToBuild, STOCK_COOLER_NAME } from '../domain/plan';
import { formatYuan } from '../domain/money';
import { SLOT_IDS, SLOTS, slotDef } from '../domain/slots';
import type { Build, Candidate, SlotId } from '../domain/types';
import { CatalogLibrary } from './CatalogLibrary';
import { Editor } from './Editor';
import { Home, type PlanGeneration, type Purpose } from './Home';
import { PartPicker } from './PartPicker';
import { PriceManager } from './PriceManager';
import { SavedPlans } from './SavedPlans';
import { useDraft } from './useDraft';
import './next.css';

/** 带核显的 CPU（与服务端规则一致）：标注了集成显卡，或 AMD G 系列 / Intel 非 F 型号 */
function cpuHasIgpu(item: CatalogItem): boolean {
  const name = item.name.toUpperCase();
  // ZOL 对 F 系列写的是“不支持”，不能只看字段有没有值
  const igpu = item.specs?.integratedGraphics;
  if (igpu != null && igpu !== '') return !/不支持|^无|^否|none|n\/a/i.test(String(igpu));
  if (/RYZEN.*\d{4}G(T|E)?\b/.test(name)) return true;
  return /INTEL|酷睿|CORE/.test(name) && !/\d{3,5}K?F\b|KF\b/.test(name);
}

const integratedGpuCandidate: Candidate = {
  id: 'igpu', slot: 'gpu', source: 'catalog', name: INTEGRATED_GPU_NAME, spec: '不配独立显卡', summarySpec: '不配独立显卡',
  store: 'other', storeLabel: '', condition: 'new', priceCents: 0, state: 'confirmed', url: null, specs: {},
};

type View = 'home' | 'editor' | 'upgrade' | 'plans' | 'catalog' | 'prices';
type NavKey = Exclude<View, 'editor'>;
// V2 导航：配置编辑不在导航里，从“选择此方案”“继续编辑”“查看升级清单”等入口进入
const PC_KEY = 'nx-upgrade-pc';
const loadPc = (): Build => {
  try {
    const raw = localStorage.getItem(PC_KEY);
    if (raw) return buildReducer(emptyBuild(600000, ['2k'], '原机'), { type: 'load', build: JSON.parse(raw) as Build });
  } catch { /* 读不到就从空白开始 */ }
  return { ...emptyBuild(600000, ['2k'], '原机'), id: 'upgrade-pc' };
};
const NAV: readonly { key: NavKey; icon: typeof Boxes; label: string }[] = [
  { key: 'home', icon: Boxes, label: '方案推荐' },
  { key: 'upgrade', icon: TrendingUp, label: '旧机升级' },
  { key: 'catalog', icon: Cpu, label: '配件库' },
  { key: 'plans', icon: Folder, label: '我的方案' },
  { key: 'prices', icon: JapaneseYen, label: '价格与规格' },
];

export default function NextApp() {
  const [view, setView] = useState<View>('home');
  const [editorNav, setEditorNav] = useState<NavKey>('home');
  const [budgetYuan, setBudgetYuan] = useState(6000);
  const [purpose, setPurpose] = useState<Purpose>('game');
  const [quiet, setQuiet] = useState(false);
  const [generation, setGeneration] = useState<PlanGeneration | null>(null);
  const [build, dispatch] = useReducer(buildReducer, undefined, () => emptyBuild(600000, ['2k'], '新方案'));
  const { draft, draftStatus } = useDraft(view === 'editor', build);
  const activeBuildId = useRef(build.id);
  const editorOpened = useRef(false);
  const [saved, setSaved] = useState<Build | null>(null);
  const [saving, setSaving] = useState(false);
  const [reoptimizing, setReoptimizing] = useState(false);
  const [pickerSlot, setPickerSlot] = useState<SlotId | null>(null);
  const [priceReq, setPriceReq] = useState<PriceRequest | null>(null);
  const [catalogSlot, setCatalogSlot] = useState<SlotId | null>('gpu');
  const [planList, setPlanList] = useState<{ items: PlanSummary[] | null; versions: Record<string, number>; error: string | null }>({ items: null, versions: {}, error: null });
  const [toast, setToast] = useState<string | null>(null);
  // 旧机升级的原机配置单独保存在本机，不影响配置编辑里的方案
  const [pc, pcDispatch] = useReducer(buildReducer, undefined, loadPc);
  const [upgradeSeen, setUpgradeSeen] = useState(false);
  useEffect(() => { try { localStorage.setItem(PC_KEY, JSON.stringify(pc)); } catch { /* 存储已满时忽略 */ } }, [pc]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const openBuild = (b: Build, snapshot: Build | null) => {
    editorOpened.current = true;
    activeBuildId.current = b.id;
    dispatch({ type: 'load', build: b });
    setSaved(snapshot);
    setPickerSlot(null);
    setView('editor');
  };

  const choosePlan = (plan: PlanResult, request: PlanGeneration, slot: SlotId = 'gpu') => {
    setEditorNav('home');
    openBuild(planToBuild(plan, request.budgetCents, request.scenarios), null);
    setPickerSlot(slot);
    setToast(`已选 ${plan.label}，可以逐件替换或改成实付价`);
  };

  /** 方案详情页：直接把这一档存进“我的方案”，不影响正在编辑的配置 */
  const savePlan = async (plan: PlanResult, request: PlanGeneration) => {
    try {
      const r = await api.createBuild(toApiInput(planToBuild(plan, request.budgetCents, request.scenarios)));
      setToast(`已保存到“我的方案”：${r.name}`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : '保存失败');
    }
  };

  const exportPlan = (plan: PlanResult, request: PlanGeneration) => {
    const b = planToBuild(plan, request.budgetCents, request.scenarios);
    downloadText(`装机清单-${b.name || '未命名方案'}.md`, buildMarkdown(b, false));
    setToast('清单已导出');
  };

  const pickItem = (slot: SlotId, item: CatalogItem, target = build) => {
    if (target.slots[slot].locked || target.slots[slot].part?.catalogId === item.id) return;
    const priceCents = item.estimatedPriceCents ?? null;
    dispatch({ type: 'addCandidate', candidate: catalogToCandidate(item, slot), priceCents, priceSource: priceCents === null ? 'manual' : 'estimate' });
    setPickerSlot(null);
    if (slot === 'cpu' && isIntegratedGpu(target.slots.gpu.part) && !cpuHasIgpu(item)) {
      setToast('这颗 CPU 没有核显，需要再配一张独立显卡');
    } else {
      setToast(priceCents === null ? `已选择 ${item.name}，请填写实付价` : `已换成 ${item.name}`);
    }
  };

  /** 保留锁定的配件（硬约束），其余按当前预算和用途重新优化（取推荐版） */
  const reoptimize = async () => {
    const locked: Record<string, { priceCents: number; specs: object; name: string; igpu?: boolean }> = {};
    for (const { id } of SLOTS) {
      const { part, locked: isLocked } = build.slots[id];
      if (!isLocked || !part || part.name === STOCK_COOLER_NAME) continue;
      locked[SLOT_TO_API[id]] = part.name === INTEGRATED_GPU_NAME
        ? { priceCents: 0, specs: {}, name: part.name, igpu: true }
        : { priceCents: part.priceCents ?? 0, specs: part.specs, name: part.name };
    }
    setReoptimizing(true);
    try {
      const plans = await api.plans({ budgetCents: build.budgetCents, scenarios: build.scenarios, locked, maxOverPercent: null });
      const plan = plans.find(p => p.id === 'balanced' && !p.infeasible) ?? plans.find(p => !p.infeasible);
      if (!plan) {
        setToast(plans[0]?.reasons?.[0] ?? '锁定的配件之间无法组成完整方案');
        return;
      }
      const next = planToBuild(plan, build.budgetCents, build.scenarios);
      const slots = { ...build.slots };
      for (const { id } of SLOTS) if (!build.slots[id].locked) slots[id] = next.slots[id];
      dispatch({ type: 'load', build: { ...build, slots, updatedAt: new Date().toISOString() } });
      setToast(`已按锁定配件重新优化（${plan.label}，约 ${formatYuan(plan.totalCents)}）`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : '重新优化失败');
    } finally {
      setReoptimizing(false);
    }
  };

  const editPrice = (slot: SlotId) => {
    const part = build.slots[slot].part;
    if (!part) return;
    setPriceReq({
      title: '改成实付价',
      subject: `${slotDef(slot).label} · ${part.name}`,
      hint: '填你在商城看到的到手价，合计会自动更新。填 0 表示已有这个配件。',
      initialCents: part.priceCents,
      allowUnknown: true,
      onConfirm: cents => dispatch({ type: 'setPartPrice', slot, priceCents: cents }),
    });
  };

  const dirty = !saved || !sameContent(build, saved);
  const saveText = !build.serverId ? '还没保存' : dirty ? '有未保存的修改' : '已保存';

  const save = async () => {
    setSaving(true);
    try {
      const input = toApiInput(build);
      const r = build.serverId ? await api.updateBuild(build.serverId, { ...input, version: build.version! }) : await api.createBuild(input);
      if (activeBuildId.current === build.id) {
        activeBuildId.current = r.id;
        setSaved(fromApi(r));
        dispatch({ type: 'markSaved', serverId: r.id, version: r.version, updatedAt: r.updatedAt });
      }
      setToast('方案已保存');
    } catch (e) {
      setToast(e instanceof ApiError && e.code === 'VERSION_CONFLICT' ? '这份方案在别处被改过，请从“我的方案”重新打开' : e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const refreshPlans = async () => {
    setPlanList(p => ({ ...p, items: null, error: null }));
    try {
      const items = await api.listBuilds();
      setPlanList({
        items: items.map(i => ({ id: i.id, name: i.name, filled: i.totals.filledStandardSlots, slotCount: SLOT_IDS.length, totalCents: i.totals.totalCents, budgetCents: i.budgetCents, updatedAt: i.updatedAt })),
        versions: Object.fromEntries(items.map(i => [i.id, i.version])),
        error: null,
      });
    } catch (e) {
      setPlanList({ items: [], versions: {}, error: e instanceof Error ? e.message : '读取失败' });
    }
  };

  const loadPlan = async (id: string) => {
    try {
      setEditorNav('plans');
      const b = fromApi(await api.getBuild(id));
      openBuild(b, b);
      setToast(`已打开：${b.name}`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : '打开失败');
    }
  };

  const removePlan = async (id: string) => {
    try {
      await api.deleteBuild(id, planList.versions[id]);
      setToast('方案已删除');
      void refreshPlans();
    } catch (e) {
      setToast(e instanceof Error ? e.message : '删除失败');
    }
  };

  const exportList = () => {
    downloadText(`装机清单-${build.name || '未命名方案'}.md`, buildMarkdown(build, false));
    setToast('清单已导出');
  };

  const backupPlans = async () => {
    try {
      const backup = await api.backupBuilds();
      downloadText('装机方案备份.json', JSON.stringify(backup, null, 2), 'application/json');
      setToast(`已导出 ${backup.builds.length} 份方案`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : '导出备份失败');
    }
  };

  const restorePlans = async (file: File) => {
    try {
      if (file.size > 16 * 1024 ** 2) throw new Error('备份文件不能超过 16 MB');
      const result = await api.restoreBuilds(JSON.parse(await file.text()));
      // 2.2.5：导入后一律按当前规则重新校验，不沿用备份里保存的结论
      const changed = result.revalidated?.filter(r => r.overallChanged).length ?? 0;
      setToast(`已恢复 ${result.restored} 份方案，跳过 ${result.skipped} 份已有方案${result.restored ? `；已按当前规则重新校验${changed ? `，${changed} 份结论有变化` : ''}${result.format === 1 ? '（旧版备份，无版本信息）' : ''}` : ''}`);
      await refreshPlans();
    } catch (e) {
      setToast(e instanceof SyntaxError ? '备份文件不是有效的 JSON' : e instanceof Error ? e.message : '恢复失败');
    }
  };

  const goNav = (key: NavKey) => navigate(key);

  const navigate = (to: View) => {
    if (to === 'editor' && !editorOpened.current && draft) {
      openBuild(draft, null);
      return;
    }
    if (to === 'editor') editorOpened.current = true;
    if (to === 'plans') void refreshPlans();
    if (to !== 'editor') setPickerSlot(null);
    if (to === 'upgrade') setUpgradeSeen(true);
    setView(to);
  };

  const resume = () => { if (draft) { setEditorNav('home'); openBuild(draft, null); } };
  const catalogBuild = !editorOpened.current && draft ? draft : build;

  return (
    <div className="nx-app">
      <aside className="nx-nav">
        <div className="nx-brand"><img className="nx-brand-icon" src="/icon.svg" alt="" width={44} height={44} /><span className="nx-brand-text"><strong>装机工作台</strong><small>PC Build Studio</small></span></div>
        <nav aria-label="工作台导航">
          {NAV.map(({ key, icon: Icon, label }) => {
            const on = key === (view === 'editor' ? editorNav : view);
            return <button type="button" key={key} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} title={label} onClick={() => goNav(key)}><Icon size={20} aria-hidden /><span>{label}</span></button>;
          })}
        </nav>
      </aside>

      <main className="nx-main">
        {view === 'home' && (
          <Home
            budgetYuan={budgetYuan}
            purpose={purpose}
            quiet={quiet}
            onBudget={setBudgetYuan}
            onPurpose={setPurpose}
            onQuiet={setQuiet}
            generation={generation}
            onPlans={setGeneration}
            onChoose={choosePlan}
            onSavePlan={savePlan}
            onExportPlan={exportPlan}
            draft={draft}
            onResume={resume}
          />
        )}
        {view === 'editor' && (
          <Editor
            build={build}
            dispatch={dispatch}
            activeSlot={pickerSlot}
            picker={pickerSlot && <PartPicker
              key={pickerSlot}
              slot={pickerSlot}
              build={build}
              onClose={() => setPickerSlot(null)}
              onPick={item => pickItem(pickerSlot, item)}
              onIntegrated={pickerSlot === 'gpu' && !build.slots.gpu.locked ? () => {
                dispatch({ type: 'addCandidate', candidate: integratedGpuCandidate, priceCents: 0, priceSource: 'manual', note: '核显方案' });
                setPickerSlot(null);
                setToast('已改为使用 CPU 核显');
              } : undefined}
            />}
            onClosePicker={() => setPickerSlot(null)}
            onPick={setPickerSlot}
            onEditPrice={editPrice}
            onSave={save}
            saving={saving}
            saveText={saveText}
            draftStatus={draftStatus}
            onExport={exportList}
            onReoptimize={reoptimize}
            reoptimizing={reoptimizing}
            backLabel={editorNav === 'home' ? (generation ? '返回三档方案' : '返回方案推荐') : '返回' + (NAV.find(n => n.key === editorNav)?.label ?? '')}
            onBack={() => navigate(editorNav)}
            onUpgrade={() => {
              pcDispatch({ type: 'load', build: { ...build, id: 'upgrade-pc', serverId: undefined, version: undefined } });
              navigate('upgrade');
              setToast('已把当前配置作为原机，设好预算后点“分析升级方案”');
            }}
          />
        )}
        {(upgradeSeen || view === 'upgrade') && <div className="nx-keep" hidden={view !== 'upgrade'}>
          <UpgradePage pc={pc} onPc={pcDispatch} current={editorOpened.current ? build : draft} onToast={setToast}
            onApply={(b, label) => { setEditorNav('upgrade'); openBuild(b, null); setToast(`已按“${label}”换好配件，可继续改价或保存`); }} />
        </div>}
        {view === 'plans' && <SavedPlans
          plans={planList.items} error={planList.error} currentId={build.id} draft={draft}
          onLoad={loadPlan} onDelete={removePlan} onResume={resume} onNew={() => navigate('home')}
          onBackup={backupPlans} onRestore={restorePlans}
        />}
        {view === 'prices' && <PriceManager onToast={setToast} onChanged={() => setGeneration(null)} />}
        {view === 'catalog' && <CatalogLibrary slot={catalogSlot} onCategory={setCatalogSlot} build={catalogBuild} onPick={(slot, item) => {
          setEditorNav('catalog');
          if (catalogBuild !== build) openBuild(catalogBuild, null);
          editorOpened.current = true;
          pickItem(slot, item, catalogBuild);
          setView('editor');
        }} />}
      </main>

      <PriceDialog request={priceReq} jdEnabled={false} onClose={() => setPriceReq(null)} />
      <div className="toast-region" role="status" aria-live="polite">{toast && <div className="toast">{toast}</div>}</div>
    </div>
  );
}
