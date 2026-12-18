import type { CatalogItem, PlanResult } from '../api/client';

const labels = {
  verified_quote: '已核实报价', paid_order: '历史实付', user_quote: '我的价格', reference: '参考价',
  estimate: '估算价', suspect: '价格存疑', none: '缺少凭据',
};

export function describePrice(item: Pick<CatalogItem, 'priceEvidence' | 'priceSource' | 'priceStale'>) {
  const evidence = item.priceEvidence;
  const level = evidence?.suspect ? 'suspect' : evidence?.level ?? (item.priceSource === 'user' ? 'user_quote' : 'none');
  return {
    paid: level === 'paid_order',
    verified: level === 'verified_quote' && !item.priceStale,
    label: (level === 'paid_order' ? (evidence?.priceSourceType === 'jd' ? '京东' : evidence?.priceSourceType === 'tmall' ? '天猫' : '') : '') + labels[level] + (item.priceStale ? '（已过期或缺日期）' : ''),
    date: level === 'paid_order' && evidence?.observedAt
      ? new Date(evidence.observedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
      : (evidence?.quotedAt ?? evidence?.observedAt)?.slice(0, 10),
  };
}

export function planPrices(plan: Pick<PlanResult, 'picks' | 'peripherals' | 'additionalCosts'>) {
  const items = [...plan.picks, ...(plan.peripherals?.picks ?? [])].map(({ item }) => ({
    id: item.id, name: item.name, ...describePrice(item),
  }));
  const estimatedExtras = (plan.additionalCosts ?? []).filter(c => c.priceSource === 'estimate');
  const inStock = [...plan.picks, ...(plan.peripherals?.picks ?? [])]
    .filter(({ item }, i) => items[i].verified && item.priceRecord?.stockStatus === 'in_stock').length;
  return { items, paid: items.filter(i => i.paid).length, verified: items.filter(i => i.verified).length, inStock, estimatedExtras };
}

export function reviewChecks(compatibility: PlanResult['compatibility']) {
  return (compatibility?.checks ?? [])
    .filter(c => ['FAIL', 'UNKNOWN', 'CONDITIONAL'].includes(c.status))
    .map(c => ({
      ...c,
      urgent: c.status === 'FAIL' || (c.blocking ?? (c.status === 'UNKNOWN' && c.critical)),
      state: c.status === 'FAIL' ? '不兼容' : c.status === 'UNKNOWN' ? '待核实' : '需满足条件',
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(a.status === 'CONDITIONAL') - Number(b.status === 'CONDITIONAL'));
}
