// 运行检查（2.2.3 集成）：隔离存储启动正式 API，逐项调用用户功能使用的接口（推荐、配件库、规格修正、方案保存 / 读取 / 备份、
// 价格记录导入导出、数据质量报告、前端静态页面），记录状态与关键字段。不触碰用户的方案与草稿。
// 用法：node scripts/smoke-api.mjs <输出.json>
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApiServer } from '../src/api.mjs';

const store = await mkdtemp(join(tmpdir(), 'pc-smoke-'));
const server = createApiServer({ directory: store, catalogDirectory: resolve('.runtime'), staticDir: resolve('web/dist') }); // 与 src/server.mjs 相同：同端口提供已构建前端
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const base = `${origin}/api/v1`;
const results = [];
async function step(name, path, { method = 'GET', body, expect = 200, check = () => null, raw = false } = {}) {
  const t = performance.now();
  let status; let data; let error = null;
  try {
    const res = await fetch(path.startsWith('http') ? path : base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    status = res.status; data = raw ? await res.text() : res.status === 204 ? null : await res.json().catch(() => null);
    error = status !== expect ? `HTTP ${status}` : check(data);
  } catch (e) { error = e.message; }
  results.push({ name, method, path, status, ms: Math.round(performance.now() - t), passed: !error, error });
  console.log(`${error ? '✗' : '✓'} ${name} ${status ?? ''}${error ? ` — ${error}` : ''}`);
  return data;
}

await step('健康检查', '/health', { check: d => (d?.ok === false ? 'not ok' : null) });
for (const [scenario, task, benchmarkId, budgetCents] of [
  ['2k', 'raster', 'cb-2026-cp2077-1440p-raster-quality', 1300000],
  ['4k', 'native4k', 'cb-2026-bf6-4k-native', 1800000],
]) {
  await step('游戏实测 ' + scenario + ' 超出同组最高帧率', '/plans', {
    method: 'POST', body: { budgetCents, scenarios: [scenario], maxOverPercent: 0, workload: { task, benchmarkId, targetFps: 240 } },
    check: data => {
      const plan = data?.plans?.find(p => p.id === 'balanced');
      const result = plan?.corePerformance?.benchmark;
      if (result?.id !== benchmarkId || result.unit !== 'fps-average' || !(result.value < 240)) return '缺少对应测试组的平均帧率';
      if (plan.totalCents > budgetCents || plan.assessment?.requirements !== 'unmet' || plan.formalRecommendation) return '预算或帧率缺口判断错误';
      return null;
    },
  });
}
const cat = await step('配件库：国内目录（第一页）', '/catalog?market=cn&limit=20', { check: d => (d?.items?.length ? null : '空目录') });
await step('配件库：补丁新增条目单列 unverified', '/catalog?market=unverified', { check: d => (d?.items?.every(i => i.market === 'unverified') ? null : '市场标记错误') });
await step('配件库：按类别搜索', '/catalog?category=GPU&q=5090&limit=5', { check: d => (d?.items?.length ? null : '无结果') });
const plans = await step('推荐：30000 元 AI（均衡）', '/plans', { method: 'POST', body: { budgetCents: 3000000, scenarios: ['ai'] }, check: d => {
  const p = d?.plans?.find(x => x.id === 'balanced');
  if (!p) return '无推荐版';
  if (!p.diagnostics?.generatedAt || !p.diagnostics?.dataSnapshotId) return '缺少诊断信息';
  if (!p.riskSearch) return '缺少局部替换记录';
  if (!p.costBreakdown) return '缺少成本分解';
  return null;
} });
await step('推荐：严格预算 2000 元办公', '/plans', { method: 'POST', body: { budgetCents: 200000, scenarios: ['office'], maxOverPercent: 0 }, check: d => (d?.plans?.length === 3 ? null : '档位数错误') });
await step('推荐：附件单价参数', '/plans', { method: 'POST', body: { budgetCents: 1500000, scenarios: ['4k'], accessoryPricing: { fanUnitCents: 2500 } }, check: d => (d?.plans?.some(p => p.additionalCosts?.some(c => c.unitPriceCents === 2500)) ? null : '单价未生效') });
await step('推荐：非法附件参数被拒绝', '/plans', { method: 'POST', body: { budgetCents: 1500000, scenarios: ['4k'], accessoryPricing: { fanUnitCents: -1 } }, expect: 400 });
const balanced = plans?.plans?.find(x => x.id === 'balanced');
await step('新品维护记录', '/catalog/discovery', { check: d => d === null || Array.isArray(d?.added) ? null : '发现记录格式错误' });
const oldPlan = await step('入门网游配单', '/plans', { method: 'POST',
  body: { scenarios: ['1080p'], budgetCents: 650000, workload: { task: 'esports', benchmarkId: 'cb-2024-pubg-1080p-medium' } },
  check: d => d?.plans?.[1]?.corePerformance?.benchmark?.id === 'cb-2024-pubg-1080p-medium' ? null : '缺少网游实测' });
const oldBuild = oldPlan?.plans?.[1];
const parts = Object.fromEntries((oldBuild?.picks ?? []).map(p => [p.slot, p.item.id]));
if (oldBuild?.stockCooler) parts.COOLER = 'stock';
await step('旧机单件升级并保留 CPU', '/upgrades', { method: 'POST', body: { parts, locked: ['CPU'], budgetCents: 400000 },
  check: d => d?.options?.length && d.options.every(o => o.slot !== 'CPU' && o.totalCents <= 400000) ? null : '升级未满足锁定或追加预算' });
const upgrade = await step('老电脑多件联动与费用核对', '/upgrades', { method: 'POST', body: { parts, locked: ['CASE'], budgetCents: 800000, compareNew: true },
  check: d => {
    if (!d?.current?.prices?.CASE || !d.rebuild?.scores?.GPU || !d.rebuild.scores.CPU ||
        !d.rebuild.picks.some(p => p.slot === 'CASE') || d.rebuild.totalCents <= 0) return '旧件估价或新机对照缺失';
    const rows = d?.comparisons ?? [];
    if (!rows.some(r => Object.keys(r.changes).length > 1)) return '没有多件升级方案';
    return rows.every(r => !r.changes.CASE && r.totalCents <= 800000 &&
      r.totalCents === Object.values(r.changes).reduce((sum,p) => sum + p.estimatedPriceCents, r.extraCents)) ? null : '费用或锁定不一致';
  } });
await step('改变锁定件仅重算升级，同预算新机一致', '/upgrades', { method: 'POST',
  body: { parts, locked: Object.keys(parts), budgetCents: 800000, compareNew: true },
  check: d => d?.comparisons?.length === 0 && d.rebuild && JSON.stringify(d.rebuild) === JSON.stringify(upgrade?.rebuild)
    ? null : '新机对照受到锁定影响或复用了旧升级结果' });
await step('全部锁定时仍可对照低预算新机和同组帧率', '/upgrades', { method: 'POST',
  body: { parts, locked: Object.keys(parts), budgetCents: 99900, compareNew: true, benchmarkId: 'cb-2024-pubg-1080p-medium' },
  check: d => d?.comparisons?.length === 0 && d.rebuild?.scenario === '1080p' && d.rebuild.totalCents > 99900 &&
    d.current.scores.p1Fps > 0 && d.current.scores.p1Fps === oldBuild.corePerformance.benchmark.p1Fps &&
    d.current.scores.GPU === oldBuild.corePerformance.benchmark.value ? null : '低预算备选或帧率口径错误' });
const draft = await step('方案模板（演示）', '/templates/demo');
if (draft && balanced) {
  const build = { ...draft, name: 'smoke 测试方案', budgetCents: 3000000 };
  const saved = await step('保存方案', '/builds', { method: 'POST', body: build, expect: 201 });
  if (saved?.id) {
    await step('读取方案', `/builds/${saved.id}`, { check: d => (d?.name === 'smoke 测试方案' ? null : '内容不一致') });
    await step('方案备份导出', '/builds/backup', { check: d => (d?.builds?.length ? null : '备份为空') });
    await step('删除方案（带版本号，与前端 client.deleteBuild 相同）', `/builds/${saved.id}`, { method: 'DELETE', body: { version: saved.version }, expect: 204 });
  }
}
await step('价格记录导出 CSV', '/prices/export?format=csv', { raw: true });
await step('价格记录导出 JSON', '/prices/export', { check: d => (Array.isArray(d?.records) ? null : '格式错误') });
await step('数据质量报告', '/catalog/quality-report');
if (cat?.items?.[0]) await step('配件详情', `/catalog/${encodeURIComponent(cat.items[0].id)}`);
await step('前端页面', `${origin}/`, { raw: true, check: d => (/<div id="root">|<!doctype html>/i.test(d ?? '') ? null : '不是前端页面') });
server.close();
await rm(store, { recursive: true, force: true });
const summary = { testedAt: new Date().toISOString(), passed: results.filter(r => r.passed).length, failed: results.filter(r => !r.passed).length, results };
await writeFile(process.argv[2], JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }));
