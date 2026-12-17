import { expect, it } from 'vitest';
import type { UpgradeComparison } from '../api/client';
import { compareUpgrades } from './UpgradeDialog';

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
