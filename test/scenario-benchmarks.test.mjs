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

test('ComputerBase 2026 只使用同显存、同分辨率和渲染模式的平均 FPS', () => {
  const groups = cohorts.filter(c => c.id.startsWith('cb-2026-cp2077-'));
  assert.equal(groups.length, 3);
  for (const c of groups) {
    assert.equal(Object.keys(c.results).length, c.task === 'raster' ? 14 : 7);
    assert.equal(c.unit, 'fps-average');
    assert.match(c.conditions, /关闭帧生成/);
    assert.equal(c.resolution, c.task === 'raster' ? '2560x1440' : '3840x2160');
  }
  const lookup = (chip, gb, task) => scenario.forGpu(chip, gb).find(c => c.id.startsWith('cb-2026-cp2077-') && c.task === task)?.value;
  assert.equal(lookup('RTX 5060 TI', 8, 'raster'), undefined);
  assert.equal(lookup('RTX 5060 TI', 16, 'raster'), 77);
  assert.equal(lookup('RX 7600', 8, 'raster'), 55.3);
  assert.equal(lookup('RX 9070 XT', 16, 'raster'), 120.4);
  assert.equal(lookup('RX 9070', 16, 'raster4k'), 57.5);
  assert.equal(lookup('RTX 5090', 32, 'rayTracing'), 89);
  assert.equal(lookup('RTX 5090', 24, 'rayTracing'), undefined);
  assert.equal(lookup('RX 9070 XT', 16, 'native4k'), undefined);
});

test('战地 6 原生分辨率不混入赛博朋克超分或其他显存版本', () => {
  const gpu = { performance: { benchmarks: scenario.forGpu('RX 9070 XT', 16) } };
  const request = { task: 'native4k', benchmarkId: 'cb-2026-bf6-4k-native', game: '战地6' };
  assert.equal(matchingBenchmark(gpu, request).value, 51);
  assert.equal(matchingBenchmark(gpu, { ...request, game: '2077' }), null);
  assert.equal(matchingBenchmark(gpu, { ...request, task: 'raster' }), null);
  assert.equal(matchingBenchmark(gpu, { ...request, task: 'raster', benchmarkId: 'cb-2026-bf6-1440p-native' }).value, 87.7);
  assert.equal(scenario.forGpu('RX 9070 XT', 8).some(b => b.id.includes('bf6')), false);
});

test('ARC Raiders、无主之地 4 和天国拯救 2 按 7 组独立渲染条件录入', () => {
  const groups = cohorts.filter(g => /^cb-2026-(arc|bl4|kcd2)-/.test(g.id));
  assert.equal(groups.length, 7);
  for (const g of groups) {
    assert.equal(Object.keys(g.results).length, g.task === 'raster' ? 14 : 7);
    assert.equal(g.resolution, g.task === 'raster' ? '2560x1440' : '3840x2160');
    assert.equal(g.unit, 'fps-average');
    assert.match(g.conditions, /关闭帧生成/);
  }
  const gpu = { performance: { benchmarks: scenario.forGpu('RX 9070 XT', 16) } };
  const read = (task, id) => matchingBenchmark(gpu, { task, benchmarkId: 'cb-2026-' + id })?.value;
  assert.equal(read('native4k', 'arc-4k-native'), 59.9);
  assert.equal(read('rayTracing', 'arc-4k-rt-native'), 50.8);
  assert.equal(read('native4k', 'arc-4k-rt-native'), undefined);
  assert.equal(read('raster4k', 'bl4-4k-quality'), 53.7);
  assert.equal(read('raster', 'kcd2-1440p-native'), 71.1);
});

test('网游历史评测与显存版本隔离，PUBG 区分画质和分辨率', () => {
  const score = (key, size, id) => scenario.forGpu(key, size).find(b => b.id === id);
  assert.equal(score('RTX 3050', 6, 'cb-2024-pubg-1080p-ultra'), undefined);
  assert.equal(score('RTX 3050', 8, 'cb-2024-pubg-1080p-ultra').value, 93.3);
  assert.equal(score('RTX 4060 TI', 16, 'cb-2024-cs2-1080p-very-high'), undefined);
  assert.equal(score('RTX 4060', 8, 'cb-2024-pubg-1080p-medium').value, 231.2);
  assert.equal(score('RTX 4060', 8, 'cb-2024-pubg-1440p-ultra').value, 101.8);
  assert.ok(score('GTX 1660 SUPER', 6, 'cb-2020-valorant-1440p').historical);
  assert.ok(score('GTX 1650', 4, 'cb-2020-lol-1080p').historical);
});

test('艾伦格四组平均帧和 P1 按显存与画质逐条配对', () => {
  const groups = cohorts.filter(g => g.id.startsWith('cb-2024-pubg-'));
  assert.equal(groups.length, 4);
  for (const g of groups) {
    assert.deepEqual(Object.keys(g.results).sort(), Object.keys(g.p1Fps).sort());
    assert.match(g.conditions, /艾伦格/);
    const meta = scenario.metadata.find(b => b.id === g.id);
    assert.ok(!('p1Fps' in meta));
    assert.equal(meta.frameSamples.length, Object.keys(g.results).length);
    assert.ok(meta.frameSamples.every(r => r.average === g.results[r.model] && r.low === g.p1Fps[r.model]));
    for (const [model, fps] of Object.entries(g.results)) {
      const [, key, gb] = model.match(/^(.+) (\d+)GB$/);
      const sample = scenario.forGpu(key, Number(gb)).find(b => b.id === g.id);
      assert.equal(sample.value, fps);
      assert.equal(sample.p1Fps, g.p1Fps[model]);
    }
  }
  assert.deepEqual(groups.map(g => g.p1Fps['RTX 4060 8GB']), [108.7,81.6,166.2,46.1]);
  assert.ok(!scenario.forGpu('RTX 4060 TI',16).some(b => b.id.startsWith('cb-2024-pubg-')));
});

test('CS2 Ancient 同一回放按分辨率隔离 P1 和抗锯齿设置', () => {
  const cs = scenario.forGpu('RTX 4060',8).filter(g => g.id.startsWith('cb-2024-cs2-'));
  assert.deepEqual(cs.map(g => [g.value,g.p1Fps]), [[157.4,110.8],[104.6,66.9],[65.9,45]]);
  assert.match(cs[1].conditions,/8× MSAA/);
  assert.match(cs[2].conditions,/4× MSAA/);
  assert.ok(!scenario.forGpu('RTX 4060 TI',16).some(b => b.id.startsWith('cb-2024-cs2-')));
});
