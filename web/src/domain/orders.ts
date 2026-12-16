import type { PriceCondition, PriceRecordInput } from '../api/client';

export type Platform = 'jd' | 'tmall';
type Row = Record<string, string>;
export const header = '商品名称,商品编号,数量,含运费实付金额,付款时间,订单状态,退款状态';
export const platforms = { jd: '京东', tmall: '天猫' };
export interface OrderRow {
  title: string;
  payment: string;
  record: PriceRecordInput;
}

// 订单只在前端解析。保留标识符为文本，禁止把长编号当浮点数。
function table(text: string): Row[] {
  const sep = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const matrix: string[][] = [];
  let line: string[] = [], field = '', quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (ch === sep || ch === '\n' || ch === '\r')) {
      line.push(field.trim()); field = '';
      if (ch !== sep) {
        if (line.some(Boolean)) matrix.push(line);
        line = [];
      }
    } else field += ch;
  }
  if (quoted) throw Error('CSV 引号未闭合');
  const keys = matrix.shift() ?? [];
  if (keys.length < 2 || new Set(keys).size !== keys.length) throw Error('请粘贴带表头的 CSV 或表格，列名不能重复');
  return matrix.map(cols => {
    if (cols.length !== keys.length) throw Error('表格列数不一致，请检查逗号和双引号');
    return Object.fromEntries(keys.map((key, i) => [key, cols[i]]));
  });
}

function fields(text: string, platform: Platform): Row[] {
  if (text.startsWith('{')) {
    if (platform !== 'tmall') throw Error('京东请使用表格或带字段名的订单文本');
    const trade = JSON.parse(text).trade_fullinfo_get_response?.trade;
    const orders = trade?.orders?.order;
    if (!Array.isArray(orders) || orders.length !== 1) throw Error('仅支持单一子订单的天猫交易详情 JSON');
    const o = orders[0];
    if (trade.status !== 'TRADE_FINISHED' || o.status !== 'TRADE_FINISHED' || o.refund_status !== 'NO_REFUND') {
      throw Error('仅接受已完成且无退款的交易');
    }
    if (String(trade.payment) !== String(o.payment)) throw Error('主单与子单实付不一致，请核对');
    if ([o.num_iid, o.sku_id].some(v => typeof v === 'number' && !Number.isSafeInteger(v))) throw Error('请将长商品编号以字符串导出');
    return [{ 商品名称: String(o.title ?? ''), 商品编号: String(o.num_iid ?? ''), 规格编号: String(o.sku_id || ''),
      数量: String(o.num), 含运费实付金额: String(trade.payment), 付款时间: String(trade.pay_time),
      订单状态: '交易成功', 退款状态: '无' }];
  }
  if (/^[^,\t\n]{1,36}[：:]/.test(text) || /^(京东|天猫)[|｜]/.test(text)) {
    const row: Row = {};
    for (const entry of text.split(/[\r\n|｜]+/).map(s => s.trim()).filter(Boolean)) {
      if (entry === platforms[platform]) continue;
      const match = entry.match(/^([^：:]+)[：:](.*)$/);
      if (!match || Object.hasOwn(row, match[1].trim())) throw Error('请每次粘贴一个商品，使用“字段名：值”分行填写');
      row[match[1].trim()] = match[2].trim();
    }
    return [row];
  }
  return table(text);
}

function read(row: Row, ...keys: string[]) {
  const values = [...new Set(keys.map(k => row[k]).filter(Boolean))];
  if (values.length > 1) throw Error(keys[0] + '存在多个值，请先核对');
  return values[0] ?? '';
}

function toCents(value: string) {
  const s = value.replace(/^[¥￥]\s*/, '').replace(/\s*元$/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) throw Error('实付金额须为人民币元，最多两位小数');
  const [whole, fraction = ''] = s.replaceAll(',', '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw Error('金额超出范围');
  return cents;
}

function paidTime(text: string) {
  const match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) throw Error('缺少付款时间或格式错误，示例 2026-01-16 15:30:00');
  const digits = match.slice(1).map(v => (v || '0').padStart(2, '0'));
  const [y, m, d, hh, mm, ss] = digits;
  const local = y + '-' + m + '-' + d + 'T' + hh + ':' + mm + ':' + ss;
  const dt = new Date(local + '+08:00');
  if (!Number.isFinite(+dt) || new Date(+dt + 28800000).toISOString().slice(0, 19) !== local || +dt > Date.now()) {
    throw Error('付款时间无效或晚于当前时间');
  }
  return dt.toISOString();
}

export function parseOrders(raw: string, platform: Platform, componentId: string, condition: PriceCondition) {
  if (!raw.trim() || raw.length > 1000000) throw Error('请提供 1 MB 以内的订单明细');
  const rows = fields(raw.trim(), platform);
  if (!rows.length || rows.length > 200) throw Error('每次可预览 1–200 行订单');
  // 只在内存比较重复的整单标识，不把该标识带进预览或保存记录。
  const orderKey = (row: Row) => row.订单号 || row.订单编号 || row.主订单编号 || '';
  const groupCounts = new Map<string, number>();
  for (const row of rows) {
    const key = orderKey(row);
    if (key) groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
  }
  const orders: OrderRow[] = [];
  const errors: string[] = [];
  rows.forEach((row, index) => {
    try {
      if (row.平台 && row.平台 !== platforms[platform]) throw Error('与所选平台不一致');
      const title = read(row, '商品名称', '商品标题', '宝贝标题', '商品', '宝贝名称');
      if (!title) throw Error('缺少商品名称');
      const status = read(row, '订单状态', '交易状态');
      if (!['已完成','交易成功','交易完成','订单完成','已签收并完成'].includes(status)) throw Error('只接收已完成的订单');
      const refund = read(row, '退款状态', '退款', '售后状态');
      if (!['无','无退款','未退款','无售后','未申请退款','未申请售后'].includes(refund) ||
          ['退款金额','已退款金额','成功退款金额'].some(k => row[k] && toCents(row[k]) > 0)) throw Error('有退款或退款状态不明确');
      const qty = read(row, '数量','商品数量','购买数量','宝贝数量');
      if (!/^[1-9]\d{0,2}$/.test(qty)) throw Error('数量须为 1–999 的整数');
      const paidQuantity = Number(qty);
      const split = row.分摊后实付金额;
      if (!split && ((groupCounts.get(orderKey(row)) ?? 0) > 1 || Number(row.商品种类数 || row.子订单数) > 1)) {
        throw Error('混合订单需提供分摊后实付金额，不能直接使用整单金额');
      }
      if (row.币种 && !['CNY','RMB','人民币'].includes(row.币种)) throw Error('仅支持人民币');
      const amount = split || read(row, '含运费实付金额', '实付金额', '实付款', '买家实际支付金额', '实际付款', '实付');
      if (!amount) throw Error('缺少实际付款金额，不能使用应付金额或商品标价');
      const paidTotalCents = toCents(amount);
      const priceCents = Math.round(paidTotalCents / paidQuantity);
      if (priceCents < 1 || priceCents > 100000000) throw Error('折算单价超出范围');
      const payment = read(row, '付款时间','支付时间','订单付款时间','付款日期','实际付款时间');
      const observedAt = paidTime(payment);
      const productId = platform === 'jd' ? read(row,'商品编号','SKU','SKU编码','京东SKU','商品ID') : read(row,'商品编号','商品ID','宝贝ID','宝贝编号');
      const variantId = platform === 'tmall' ? read(row,'规格编号','SKU ID','SKU编号','skuId') : '';
      if ([productId, variantId].some(s => s && !/^[1-9]\d{3,23}$/.test(s)) || (variantId && !productId)) throw Error('请核对平台商品编号，非订单号');
      orders.push({ title, payment, record: { componentId, platform, productId, variantId, priceType: 'paid',
        sourceName: platforms[platform] + '订单实付', condition, observedAt, paidTotalCents, paidQuantity, priceCents } });
    } catch (error) { errors.push('第 ' + (index + 1) + ' 条 · ' + (error instanceof Error ? error.message : '解析失败')); }
  });
  return { orders, errors };
}
