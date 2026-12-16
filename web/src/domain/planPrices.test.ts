import { expect, test } from 'vitest';
import { describePrice, planPrices, reviewChecks } from './planPrices';

test('只有有效核实报价进入核实数，过期、存疑、手填和参考价均需复查', () => {
  const priceEvidence = { level: 'verified_quote' as const, quotedAt: '2026-01-02T10:00:00Z' };
  expect(describePrice({ priceEvidence })).toMatchObject({ verified: true, date: '2026-01-02' });
  expect(describePrice({ priceEvidence, priceStale: true }).verified).toBe(false);
  expect(describePrice({ priceEvidence: { ...priceEvidence, suspect: true } }).verified).toBe(false);
  expect(describePrice({ priceSource: 'user' }).verified).toBe(false);
  expect(describePrice({ priceEvidence: { level: 'reference' } }).verified).toBe(false);
});

test('附件单独统计，用户确认的附件不算估算', () => {
  const result = planPrices({ picks: [], additionalCosts: [
    { id: 'a', name: '风扇', priceCents: 1000, priceSource: 'estimate' },
    { id: 'b', name: '风扇', priceCents: 2000, priceSource: 'user' },
  ] });
  expect(result.items).toHaveLength(0);
  expect(result.estimatedExtras).toHaveLength(1);
});

test('优先展示关键未知项，普通待核实排在条件项前，已通过项不重复展示', () => {
  const check = { id: 'fit', label: '安装', detail: '核对尺寸', critical: false };
  const rows = reviewChecks({ overall: 'UNKNOWN', checks: [
    { ...check, status: 'PASS' }, { ...check, status: 'CONDITIONAL' },
    { ...check, status: 'UNKNOWN' }, { ...check, status: 'UNKNOWN', critical: true },
  ] });
  expect(rows.map(r => [r.state, r.urgent])).toEqual([['待核实', true], ['待核实', false], ['有条件通过', false]]);
  expect(reviewChecks(undefined)).toEqual([]);
});
