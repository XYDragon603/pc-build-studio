import { describe, expect, it } from 'vitest';
import { header, parseOrders } from './orders';
import { describePrice } from './planPrices';

describe('交易明细本地解析', () => {
  const parse = (s: string) => parseOrders(s, 'jd', 'zol-1', 'new');
  const line = '京东｜商品：显卡｜数量：2｜实付款：499.01 元｜运费：10 元｜付款时间：2025-12-10｜订单状态：已完成｜退款：无';
  it('含运费总额折算到分，不重复加运费或传出私人字段', () => {
    const result = parse(line + '｜地址：私人住址｜订单号：999999999｜姓名：小王');
    expect(result.errors).toEqual([]);
    expect(result.orders[0].record).toMatchObject({ paidTotalCents: 49901, paidQuantity: 2, priceCents: 24951,
      observedAt: '2025-12-09T16:00:00.000Z', priceType: 'paid' });
    expect(JSON.stringify(result)).not.toMatch(/私人住址|999999999|小王/);
  });
  it('未完成、退款、应付非实付、未来日期、无效日期都不进预览', () => {
    for (const [from, to] of [['已完成','已取消'],['退款：无','退款：部分退款'],['实付款','应付款'],['2025-12-10','2099-12-10'],['2025-12-10','2025-02-30']]) {
      expect(parse(line.replace(from, to)).orders).toHaveLength(0);
    }
  });
  it('天猫交易详情仅接收已完成无退款的单子单，保留长规格编号', () => {
    const order = { title: 'SSD', status: 'TRADE_FINISHED', refund_status: 'NO_REFUND', num: 1, payment: '799.99', num_iid: '5123456', sku_id: '123456789123456789' };
    const result = (orders: object[]) => parseOrders(JSON.stringify({ trade_fullinfo_get_response: { trade: {
      status: 'TRADE_FINISHED', pay_time: '2025-03-02 12:05:59', payment: '799.99', orders: { order: orders },
    } } }), 'tmall', 'ssd', 'new');
    expect(result([order]).orders[0].record).toMatchObject({ platform: 'tmall', priceCents: 79999, variantId: order.sku_id });
    expect(() => result([order, order])).toThrow(/单一/);
    expect(() => result([{ ...order, refund_status: 'SUCCESS' }])).toThrow(/退款/);
  });
  it('CSV 支持千位分隔、重复整单拒绝、分摊后金额优先', () => {
    const row = '"GPU, X",123456,1,"1,499.20",2025-01-02,交易成功,无';
    expect(parse(header + '\n' + row).orders[0].record.priceCents).toBe(149920);
    expect(parse(header + ',订单编号\n' + row + ',5555\n' + row + ',5555').orders).toHaveLength(0);
    expect(parse(header + ',分摊后实付金额\n' + row + ',888.88').orders[0].record.priceCents).toBe(88888);
  });
  it('历史实付与当前核实报价分开计数', () => {
    expect(describePrice({ priceEvidence: { level: 'paid_order', priceSourceType: 'tmall' } })).toMatchObject({
      label: '天猫历史实付', paid: true, verified: false,
    });
  });
});
