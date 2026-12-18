import { expect, it } from 'vitest';
import type { UpgradeComparison } from '../api/client';
import { compareUpgrades, coreGain, recommendUpgrade, resaleBasis, upgradeHeadline } from './upgradeEconomics';

const gpu: UpgradeComparison = {
  label: '单换显卡', kind: '性价比', changes: {}, totalCents: 200000,
  extraCents: 0, extrasAdded: [], blocked: false, warnings: [], additionalCosts: [],
  gains: [{ slot: 'GPU', old: 50, value: 100, unit: '平均 FPS', percent: 100 }],
};

it('相对基准重算差价和收益，不直接相减两个提升百分比', () => {
  const pair: UpgradeComparison = { ...gpu, totalCents: 290000, gains: [
    { slot: 'GPU', old: 50, value: 120, unit: '平均 FPS', percent: 140 },
    { slot: 'CPU', old: 40, value: 60, unit: '游戏指数', percent: 50 },
  ] };
  expect(compareUpgrades(pair, gpu)).toBe('多花 ¥900，CPU 游戏指数 +50.0%，显卡 平均 FPS +20.0%');
  expect(compareUpgrades(gpu, pair)).toContain('显卡 平均 FPS -16.7%');
});

it('原机使用核显时不虚构独显提升百分比', () => {
  const add = { ...gpu, gains: [{...gpu.gains[0], old: null, percent: null}] };
  expect(compareUpgrades(add, { ...gpu, gains: [] })).toContain('显卡缺少可比数据');
});

const row = (changes: string[], gains: [string, number | null][], totalCents: number, extra: Partial<UpgradeComparison> = {}): UpgradeComparison => ({
  ...gpu, totalCents, changes: Object.fromEntries(changes.map(c => [c, {} as never])),
  gains: gains.map(([slot, percent]) => ({ slot, old: percent == null ? null : 50, value: 60, unit: '指数', percent })), ...extra,
});

it('结论标题按 CPU、显卡、主板顺序连接', () => {
  expect(upgradeHeadline(['GPU'])).toBe('建议只换显卡');
  expect(upgradeHeadline(['RAM', 'MOTHERBOARD', 'CPU'])).toBe('建议换 CPU + 主板 + 内存');
  expect(upgradeHeadline([])).toBe('暂不建议升级');
  expect(upgradeHeadline(['GPU'], true)).toBe('待核实：只换显卡');
});

it('首推按 CPU / 显卡中较小的提升取最大，排除待核实与有更省替代的方案', () => {
  const rows = [
    row(['GPU'], [['GPU', 50]], 250000),
    row(['CPU', 'GPU'], [['CPU', 15], ['GPU', 80]], 340000),          // 较小提升只有 15%
    row(['GPU'], [['GPU', 90]], 330000, { blocked: true }),            // 关键规格待核实
    row(['GPU'], [['GPU', 70]], 300000, { cheaperIndex: 0 }),          // 有更省且不差的方案
    row(['CPU', 'GPU'], [['CPU', 60], ['GPU', 65]], 350000),
  ];
  expect(recommendUpgrade(rows, true)).toBe(4);
  expect(recommendUpgrade(rows, false)).toBe(0);
  expect(coreGain(rows[1])).toBe(15);
  // 游戏场景优先换显卡的方案：单换 CPU 提升再大也不排在换显卡之前
  const game = [row(['CPU'], [['CPU', 45]], 279100), row(['GPU'], [['GPU', 33]], 300700)];
  expect(recommendUpgrade(game, true, true)).toBe(1);
  expect(recommendUpgrade(game, true, false)).toBe(0);
  expect(recommendUpgrade([game[0]], true, true)).toBe(0);
  // 都没有可比原值（核显改独显）时取第一项可用的单换显卡
  expect(recommendUpgrade([row(['CPU'], [['CPU', null]], 1000), row(['GPU'], [['GPU', null]], 2000)], true)).toBe(1);
  expect(recommendUpgrade([], true)).toBe(-1);
  // 全部有关键待核实项时按同一规则在其中挑，而不是取第一项
  expect(recommendUpgrade([row(['CPU'], [['CPU', 20]], 1000, { blocked: true }), row(['GPU'], [['GPU', 47]], 2000, { blocked: true })], true)).toBe(1);
});

it('旧件估价依据区分手填、模拟和未填', () => {
  expect(resaleBasis(['GPU'], {}, { GPU: null }, null)).toBe('未填，不抵扣');
  expect(resaleBasis(['GPU'], { GPU: '800' }, { GPU: 80000 }, null)).toBe('手填报价');
  expect(resaleBasis(['GPU', 'CPU'], { GPU: '800' }, { GPU: 80000, CPU: 20000 }, 30)).toBe('手填 + 按目录价 30% 模拟');
  expect(resaleBasis(['CPU'], {}, { CPU: 20000 }, 30)).toBe('按目录价 30% 模拟');
});
