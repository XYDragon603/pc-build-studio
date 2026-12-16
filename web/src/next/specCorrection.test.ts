import { describe, expect, it } from 'vitest';
import { thermalTestIssue } from './SpecCorrection';

const ok = { cpu: 'Ryzen 7 9700X', cpuSocket: 'AM5', powerWatts: 150, durationMinutes: 20, maxTempC: 86, tempLimitC: 95, ambientC: 26 };

describe('散热器温度测试录入提示', () => {
  it('满足采用条件时没有提示', () => expect(thermalTestIssue(ok)).toBe(''));
  it('缺 CPU 或插槽、缺数值时要求补填', () => {
    expect(thermalTestIssue({ ...ok, cpu: '' })).toMatch(/CPU 型号和插槽/);
    expect(thermalTestIssue({ ...ok, ambientC: undefined })).toMatch(/请填写环境温度/);
  });
  it('不足 10 分钟或撞温度墙时提示不会用于判断', () => {
    expect(thermalTestIssue({ ...ok, durationMinutes: 5 })).toMatch(/不足 10 分钟/);
    expect(thermalTestIssue({ ...ok, maxTempC: 95 })).toMatch(/温度上限/);
  });
});
