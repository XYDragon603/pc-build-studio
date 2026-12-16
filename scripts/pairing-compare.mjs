// CPU 与显卡搭配对比（固定预算样例）：1080p 电竞、2K 游戏、剪辑三类用途，在相同预算下对比推荐版的 CPU / 显卡取舍与换件收益。
// 用法：node scripts/pairing-compare.mjs [输出.md] [输出.json]
// 使用本机目录（.runtime）与真实推荐接口；结果含中关村在线型号与参考价，只保存在本机（默认 reports/pairing-compare.local.md，不进仓库）。
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApiServer } from '../src/api.mjs';

const [mdOut = 'reports/pairing-compare.local.md', jsonOut = 'reports/pairing-compare.local.json'] = process.argv.slice(2);
const USES = [['1080p', '1080p 电竞'], ['2k', '2K 游戏'], ['creator', '视频剪辑 / 设计']];
const BUDGETS = [5000, 8000, 12000];
const server = createApiServer({ directory: mkdtempSync(join(tmpdir(), 'pairing-')), catalogDirectory: resolve('.runtime') });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/api/v1`;
const yuan = c => `¥${Math.round(c / 100).toLocaleString('zh-CN')}`;
const fmt = v => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}%`);
const rows = [];
try {
  for (const [scenario, label] of USES) for (const budget of BUDGETS) {
    const res = await fetch(`${base}/plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ budgetCents: budget * 100, scenarios: [scenario], maxOverPercent: 0 }) }).then(r => r.json());
    const plan = res.plans.find(p => p.id === 'balanced');
    rows.push({ scenario, label, budget, infeasible: !!plan?.infeasible, totalCents: plan?.totalCents ?? null, pairing: plan?.pairing ?? null, snapshot: res.meta.runtime?.catalogSnapshotId ?? null });
  }
} finally { server.close(); }
const md = ['# CPU 与显卡搭配对比（固定预算，推荐版，严格预算）', '', `生成时间 ${new Date().toISOString()}；目录快照 ${rows[0]?.snapshot ?? '未知'}。价格为目录参考价，不是实付价；性能比较为代理指标（见“依据”）。`, ''];
for (const r of rows) {
  const p = r.pairing;
  md.push(`## ${r.label} · ${yuan(r.budget * 100)}`, '');
  if (r.infeasible || !p) { md.push(r.infeasible ? '本档无可行方案。' : '无搭配评估（核显或无显卡指标）。', ''); continue; }
  md.push(`当前：${p.current.cpu}（${p.current.cpuLabel} ${p.current.cpuMetric ?? '缺失'}）+ ${p.current.gpu}（${p.current.gpuLabel} ${p.current.gpuMetric ?? '缺失'}），总价 ${yuan(p.current.totalCents)}。`, '',
    `用途：${p.useCase?.text ?? '—'}（评分权重 CPU ${p.useCase?.cpuWeight} / 显卡 ${p.useCase?.gpuWeight}）。`, '',
    p.balance ? `搭配：${p.balance.detail}。` : '搭配：剪辑用途不按游戏指数判断 CPU 下限。', '',
    `比较了 ${p.pairsCompared} 个预算内的 CPU × 显卡组合。`, '',
    '| 方向 | CPU + 显卡 | 总价差 | CPU | 显卡 | 核心性能 | 评分差 | 未选原因 |', '|---|---|---:|---:|---:|---:|---:|---|',
    ...p.alternatives.map(a => `| ${a.label} | ${a.cpu} + ${a.gpu} | ${a.deltaCents >= 0 ? '+' : '−'}${yuan(Math.abs(a.deltaCents))} | ${fmt(a.cpuChangePercent)} | ${fmt(a.gpuChangePercent)} | ${fmt(a.coreChangePercent)} | ${a.scoreChange} | ${a.why}${a.newBlockingChecks.length ? `；新增待核实 ${a.newBlockingChecks.join('、')}` : ''} |`),
    '', `依据：${p.evidence.notes.join('；') || '同测试组实测'}。CPU：${p.evidence.cpuBasis}；显卡：${p.evidence.gpuBasis}。`, '');
}
writeFileSync(mdOut, md.join('\n') + '\n');
writeFileSync(jsonOut, JSON.stringify(rows, null, 2) + '\n');
console.log(rows.map(r => `${r.scenario} ${r.budget} ${r.infeasible ? 'infeasible' : yuan(r.totalCents)} ${r.pairing ? `${r.pairing.current.cpu} + ${r.pairing.current.gpu} | ${r.pairing.balance?.status ?? '-'} | alts ${r.pairing.alternatives.length} | pairs ${r.pairing.pairsCompared}` : 'no pairing'}`).join('\n'));
