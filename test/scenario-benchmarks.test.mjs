import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadScenarioPerformance, matchingBenchmark } from '../src/scenario-performance.mjs';

const { cohorts } = JSON.parse(readFileSync(new URL('../data/scenario-performance.json', import.meta.url), 'utf8'));
const scenario = loadScenarioPerformance();
const byTask = task => cohorts.filter(c => c.task === task);

test('1080p、2K、剪辑三类用途各有至少 2 组同条件对照实测', () => {
  assert.ok(byTask('esports').length + byTask('aaa1080p').length >= 2 && byTask('aaa1080p').length >= 2);
  assert.ok(byTask('raster').length + byTask('highRefresh2k').length >= 2 && byTask('highRefresh2k').length >= 2);
  assert.ok(byTask('premiere').length + byTask('resolve').length >= 2 && byTask('resolve').length >= 2);
  const ids = cohorts.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length, '实测组 ID 不能重复');
});

test('每组实测都写明测试条件、单位、来源和发布日期，数值为正', () => {
  for (const c of cohorts) {
    assert.match(c.sourceUrl, /^https:\/\//, c.id);
    assert.ok(c.conditions.length >= 20, `${c.id} 测试条件过短`);
    assert.ok(c.unit && Number.isFinite(Date.parse(c.publishedAt)), c.id);
    assert.ok(Object.values(c.results).every(v => Number.isFinite(v) && v > 0), `${c.id} 含非正数值`);
    if (c.unit === 'fps-average' && c.task !== 'rayTracing' && c.task !== 'raster4k') assert.ok(c.game && c.resolution, `${c.id} 游戏实测缺游戏名或分辨率`);
  }
});

test('不收录未跑完的成绩和厂商超频评测卡', () => {
  for (const c of byTask('resolve')) assert.equal(Object.hasOwn(c.results, 'ARC B580'), false, 'B580 在 Resolve 测试中未跑完，不能记 0 分或估值');
  for (const c of cohorts.filter(c => c.id.startsWith('tpu-'))) {
    assert.match(c.conditions, /factory-OC review card excluded/);
    assert.ok(!Object.keys(c.results).some(k => /NITRO|PRIME|SAPPHIRE|ASUS/.test(k)));
  }
});

test('同一显卡不同显存版本分别取值，评测版本以外的显存不套用', () => {
  const ti8 = scenario.forGpu('RTX 5060 TI', 8).find(b => b.id === 'tpu-2025-06-cs2-1080p-highest');
  const ti16 = scenario.forGpu('RTX 5060 TI', 16).find(b => b.id === 'tpu-2025-06-cs2-1080p-highest');
  assert.equal(ti8.value, 310.9);
  assert.equal(ti16.value, 303.7);
  // Puget 只测了 16GB 版，8GB 版不能沿用
  assert.equal(scenario.forGpu('RTX 5060 TI', 8).some(b => b.id === 'puget-2025-resolve-overall'), false);
  assert.equal(scenario.forGpu('RTX 5060 TI', 16).find(b => b.id === 'puget-2025-resolve-overall').value, 9009);
  assert.equal(scenario.forGpu('RX 9060 XT', 8).length, 0, 'RX 9060 XT 8GB 没有单独实测');
  assert.equal(scenario.forGpu('RTX 3080', 12).some(b => b.id.startsWith('tpu-')), false, '评测的是 RTX 3080 10GB');
});

test('选中新实测组时按游戏和用途匹配，不串到其他分辨率', () => {
  const gpu = { performance: { benchmarks: scenario.forGpu('RTX 5070', 12) } };
  const cp1080 = { task: 'aaa1080p', benchmarkId: 'tpu-2025-03-cp2077-1080p-highest', game: '赛博朋克 2077', quality: '最高' };
  assert.equal(matchingBenchmark(gpu, cp1080).value, 157.5);
  assert.equal(matchingBenchmark(gpu, { task: 'raster', benchmarkId: 'tpu-2025-03-cp2077-1440p-highest' }).value, 104.4);
  assert.equal(matchingBenchmark(gpu, { task: 'raster', benchmarkId: 'tpu-2025-03-cp2077-1080p-highest' }), null);
  assert.equal(matchingBenchmark(gpu, { ...cp1080, game: 'Counter-Strike 2' }), null);
  assert.equal(matchingBenchmark(gpu, { task: 'resolve', benchmarkId: 'puget-2025-resolve-gpu' }).value, 86);
});
