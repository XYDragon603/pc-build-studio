import { expect, it } from 'vitest';
import { horizon, outlay, resale } from './upgradeEconomics';

it('只回收换下的独立旧件，手填含零优先，整机可拆卖全部', () => {
  const prices = { CPU: 10005, GPU: null, SSD: 9000, CASE: null };
  const offers = resale(prices, { GPU: '230.16', SSD: '0' }, 30);
  expect(offers).toEqual({ CPU: 3002, GPU: 23016, SSD: 0, CASE: null });
  expect(outlay(30000, ['CPU','CPU','COOLER'], offers)).toEqual({ gross: 30000, credit: 3002, unknown: 0, net: 26998 });
  expect(outlay(25000, Object.keys(prices), offers)).toEqual({ gross: 25000, credit: 26018, unknown: 1, net: -1018 });
});

it('空报价恢复自动估算，异常报价不抵扣', () => {
  expect(resale({CPU:1000,GPU:2000,SSD:3000},{CPU:'',GPU:'-1',SSD:'0.001'},50))
    .toEqual({CPU:500,GPU:null,SSD:null});
});

it('按先触及需求的一项计算年限，单升显卡不会消除 CPU 限制', () => {
  const base = { CPU: 100, GPU: 80 };
  expect(horizon(base,{CPU:100,GPU:160},80,10)).toBe('约 2.3 年 · CPU');
  expect(horizon(base,{CPU:100,GPU:60},80,10)).toBe('显卡未达标');
  expect(horizon(base,base,100,10)).toContain('不足 1 年');
  expect(horizon(base,base,100,0)).toContain('不变');
  expect(horizon(base,base,50,1)).toContain('≥10');
});

it('指定帧率时可无原显卡成绩，缺新卡同组实测不外推', () => {
  expect(horizon({CPU:100},{CPU:200,GPU:72},100,10,60)).toBe('约 1.9 年 · 显卡');
  expect(horizon({CPU:100},{CPU:200},100,10,60)).toBe('数据不足');
  expect(horizon({CPU:100},{CPU:200,GPU:72},100,10)).toBe('数据不足');
});

it('未开启模拟时保留待报价，手填的零元可与缺价区分', () => {
  const offers = resale({CPU:120000,GPU:50000,CASE:10000},{GPU:'180',CASE:'0'},null);
  expect(offers).toEqual({CPU:null,GPU:18000,CASE:0});
  expect(outlay(60000,['CPU','GPU','CASE'],offers)).toEqual({gross:60000,credit:18000,net:42000,unknown:1});
});
