import { useState } from 'react';
import type { CatalogItem, PriceCondition } from '../api/client';
import { api } from '../api/client';
import { downloadText } from '../domain/exportList';
import { formatYuan } from '../domain/money';
import { header, parseOrders, platforms, type OrderRow, type Platform } from '../domain/orders';

export function OrderImport({ part, onImported }: { part: CatalogItem; onImported: () => void }) {
  const [platform, setPlatform] = useState<Platform>('jd');
  const [condition, setCondition] = useState<PriceCondition>('new');
  const [raw, setRaw] = useState('');
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  function reset(text = '') {
    setRaw(text); setOrders([]); setMessages([]); setConfirmed(false); setSelected([]);
  }
  function preview() {
    reset(raw);
    try {
      const result = parseOrders(raw, platform, part.id, condition);
      setOrders(result.orders);
      setMessages(result.errors);
      setRaw('');
    } catch (e) {
      setMessages([e instanceof SyntaxError ? 'JSON 无法解析，请检查文件格式' : e instanceof Error ? e.message : '无法解析订单']);
    }
  }
  async function save() {
    setBusy(true);
    try {
      const records = selected.map(i => orders[i].record);
      const result = await api.importPrices('json', JSON.stringify(records));
      reset();
      setMessages(['已保存 ' + result.imported + ' 条历史成交价，跳过重复 ' + (result.skipped ?? 0) + ' 条。可在“个人报价”查看或删除。',
        ...result.errors.map(e => '第 ' + e.row + ' 条 · ' + e.message)]);
      onImported();
    } catch (e) { setMessages([e instanceof Error ? e.message : '保存失败']); }
    finally { setBusy(false); }
  }
  return <section className="nx-panel nx-order">
    <h2>导入订单实付</h2>
    <p className="nx-muted">只在本机解析。请先删去姓名、地址、电话、订单号及支付流水号。每次仅选择同一型号和规格的成交记录。</p>
    <div className="nx-price-form">
      <label>来源平台<select value={platform} disabled={busy} onChange={e => { reset(); setPlatform(e.target.value as Platform); }}>
        <option value="jd">京东</option><option value="tmall">天猫</option></select></label>
      <label>商品状况<select value={condition} disabled={busy} onChange={e => { reset(raw); setCondition(e.target.value as PriceCondition); }}>
        <option value="new">全新</option><option value="used">二手</option><option value="refurbished">翻新</option>
        <option value="old-stock">库存新品</option><option value="oem">拆机</option></select></label>
      <button className="nx-btn nx-btn-outline" onClick={() => downloadText(platforms[platform] + '实付模板.csv', '\uFEFF' + header + '\n', 'text/csv;charset=utf-8')}>下载 CSV 表头</button>
    </div>
    <p>一行对应同一商品的整行实付，含分摊运费，使用人民币元。付款时间按北京时间。混合订单请先分摊优惠和运费，不能把整单总额填给每件配件。</p>
    <label>选择 UTF-8 CSV、表格文本{platform === 'tmall' ? ' 或单笔天猫交易详情 JSON' : ''}
      <input type="file" disabled={busy} accept={platform === 'tmall' ? '.csv,.tsv,.txt,.json' : '.csv,.tsv,.txt'} onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        reset();
        if (file.size > 1000000) return setMessages(['文件不能超过 1 MB']);
        setBusy(true);
        try { setRaw(await file.text()); } catch { setMessages(['无法读取文件']); } finally { setBusy(false); }
      }}/>
    </label>
    <textarea disabled={busy} aria-label="订单明细" rows={6} value={raw} onChange={e => reset(e.target.value)}
      placeholder={'也可以在这里粘贴表格，或分行填写：\n商品名称：\n数量：\n实付款：\n付款时间：YYYY-MM-DD HH:mm:ss\n订单状态：已完成\n退款状态：无'}/>
    <div className="nx-prices-tools">
      <button className="nx-btn nx-btn-outline" disabled={busy} onClick={() => reset('商品名称：\n数量：\n实付款：\n付款时间：\n订单状态：\n退款状态：')}>填入空白格式</button>
      <button className="nx-btn nx-btn-primary" disabled={busy || !raw.trim()} onClick={preview}>解析并预览</button>
      <button className="nx-btn nx-btn-outline" disabled={busy} onClick={() => reset()}>清空</button>
    </div>
    <div role="status">{messages.map(m => <p key={m}>{m}</p>)}</div>
    {!!orders.length && <>
      <strong>{platforms[platform]} · 绑定至 {part.name}</strong>
      <div className="nx-review-list">{orders.map(({ title, payment, record }, i) => <label key={i}>
        <input type="checkbox" disabled={busy} checked={selected.includes(i)} onChange={() => {
          setConfirmed(false); setSelected(old => old.includes(i) ? old.filter(n => n !== i) : [...old, i]);
        }}/>
        <span>{title} {record.productId} {record.variantId} · {payment}</span>
        <span>{record.paidQuantity} 件实付 {formatYuan(record.paidTotalCents!)} → <b>{formatYuan(record.priceCents)}/件</b></span>
        <small>{Date.now() - Date.parse(record.observedAt!) > 30 * 86400000 ? '仅归档' : '近 30 天'}</small>
      </label>)}</div>
      <label><input type="checkbox" disabled={!selected.length || busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> 我已核对平台、型号、版本、数量及优惠后含运费实付，所选商品均已完成交易且无退款。</label>
      <button className="nx-btn nx-btn-primary" disabled={!selected.length || !confirmed || busy} onClick={() => void save()}>保存 {selected.length} 条成交记录</button>
    </>}
  </section>;
}
