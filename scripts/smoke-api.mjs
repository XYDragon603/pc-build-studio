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
