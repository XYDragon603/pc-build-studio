import { describe, expect, it } from 'vitest';
import { compatPill, defaultTargetFps, fpsAgainstTarget, savedPriceLabel, shortName } from './planView';

describe('配件简称', () => {
  it('按规格生成卡片上的短名称，识别不了时用完整名称', () => {
    expect(shortName('cpu', { name: 'AMD Ryzen 5 7500F', specs: {} })).toBe('R5 7500F');
    expect(shortName('cpu', { name: 'AMD 锐龙7 9800X3D 盒装', specs: {} })).toBe('R7 9800X3D');
    expect(shortName('cpu', { name: 'Intel Core i5-14400F', specs: {} })).toBe('i5-14400F');
    expect(shortName('cpu', { name: '英特尔 酷睿 Ultra 5 245K', specs: {} })).toBe('Ultra 5 245K');
    expect(shortName('gpu', { name: '七彩虹 iGame RTX 5060 Ti Ultra W OC 16GB', specs: { chipset: 'GeForce RTX 5060 Ti', capacityGB: 16 } })).toBe('RTX 5060 Ti 16GB');
    expect(shortName('gpu', { name: 'X', specs: { chipset: 'Radeon RX 9070 XT', capacityGB: 16 } })).toBe('RX 9070 XT 16GB');
    expect(shortName('gpu', { name: 'X', specs: { chipset: 'Intel Arc B580', capacityGB: 12 } })).toBe('Arc B580 12GB');
    // 芯片字段只写到系列时，从名称取具体型号
    expect(shortName('gpu', { name: '蓝宝石PULSE 脉动 RX 9060 XT OC 16G D6', specs: { chipset: 'Radeon RX 9000', capacityGB: 16 } })).toBe('RX 9060 XT 16GB');
    expect(shortName('gpu', { name: '影驰GeForce RTX 4060 Ti 星曜 MAX OC', specs: { chipset: 'GeForce RTX 4060 Ti', capacityGB: 16 } })).toBe('RTX 4060 Ti 16GB');
    expect(shortName('gpu', { name: '华硕 TUF RTX5070TI O16G', specs: { capacityGB: 16 } })).toBe('RTX 5070 Ti 16GB');
    expect(shortName('gpu', { name: 'Intel Arc B580 Limited Edition', specs: { capacityGB: 12 } })).toBe('Arc B580 12GB');
    expect(shortName('ram', { name: 'X', specs: { capacityGB: 32, memoryType: 'DDR5', speedMTs: 6000 } })).toBe('32GB DDR5 6000');
    expect(shortName('ssd', { name: 'X', specs: { capacityGB: 1000, m2Protocol: 'NVME' } })).toBe('1TB NVMe');
    expect(shortName('ssd', { name: 'X', specs: { capacityGB: 500, interface: 'SATA 3' } })).toBe('500GB SATA');
    expect(shortName('psu', { name: 'X', specs: { ratedWatts: 650, efficiency: '80+ Gold' } })).toBe('650W 金牌');
    expect(shortName('psu', { name: '某电源', specs: {} })).toBe('某电源');
    expect(shortName('cpu', { name: '某处理器', specs: {} })).toBe('某处理器');
  });
});

describe('兼容状态四种用语', () => {
  const ok = { id: 'socket', level: 'ok' as const, label: 'CPU 插槽', detail: '', status: 'PASS' as const };
  it('不兼容 > 关键待核实 > 需满足条件 > 一般待核实 > 已确认', () => {
    expect(compatPill([ok])).toEqual({ state: 'ok', text: '兼容性已确认', routine: [] });
    // 开 XMP 这类常规设置不算“需满足条件”，单独注明
    expect(compatPill([ok, { id: 'memorySpeed', level: 'warn', label: '内存频率（需满足条件）', detail: '', status: 'CONDITIONAL' }]))
      .toEqual({ state: 'ok', text: '兼容性已确认', routine: ['内存频率'] });
    expect(compatPill([ok, { id: 'bios', level: 'warn', label: 'BIOS（需满足条件）', detail: '', status: 'CONDITIONAL' }]).text).toBe('需满足条件 · BIOS');
    expect(compatPill([{ id: 'gpuLen', level: 'warn', label: '显卡长度待核实', detail: '', status: 'UNKNOWN', critical: true }, { id: 'bios', level: 'warn', label: 'BIOS（需满足条件）', detail: '', status: 'CONDITIONAL' }]))
      .toMatchObject({ state: 'unknown', text: '待核实 · 显卡长度' });
    expect(compatPill([{ id: 'ram', level: 'error', label: '内存不兼容', detail: '', status: 'FAIL' }, { id: 'x', level: 'error', label: 'Y不兼容', detail: '', status: 'FAIL' }]))
      .toMatchObject({ state: 'fail', text: '不兼容 · 内存等 2 项' });
  });
});

describe('帧率与目标', () => {
  it('默认目标：电竞与高刷 144，其余 60；进度按目标计，达标即满格', () => {
    expect(defaultTargetFps('esports')).toBe(144);
    expect(defaultTargetFps(undefined)).toBe(60);
    expect(fpsAgainstTarget(90, 60)).toEqual({ percent: 100, met: true, gap: 0 });
    expect(fpsAgainstTarget(45, 60)).toEqual({ percent: 75, met: false, gap: 15 });
  });
});

describe('已保存方案的价格口径', () => {
  it('区分目录参考价、我的价格与混合', () => {
    expect(savedPriceLabel(['estimate', 'estimate', 'placeholder'])).toBe('目录参考价');
    expect(savedPriceLabel(['manual', 'verified', 'historical'])).toBe('我的价格 / 实付价');
    expect(savedPriceLabel(['estimate', 'manual'])).toBe('目录参考价与我的价格混合');
    expect(savedPriceLabel([])).toBe('目录参考价');
  });
});
