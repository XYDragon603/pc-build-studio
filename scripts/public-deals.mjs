import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { LocalStore } from '../src/store.mjs';
import { recentDeals, refreshDeals, findDeals } from '../src/public-deals.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  pages: { type: 'string', default: '1' }, post: { type: 'string' }, offline: { type: 'boolean' },
} });
const store = new LocalStore();
const report = values.offline ? await recentDeals(store) : await refreshDeals(store, { pages: Number(values.pages), post: values.post });
for (const s of report.sources) console.log(s.feed, s.error || ((s.count + ' 条') + (s.cached ? '（缓存）' : '')));
const rows = findDeals(report.rows, positionals.join(' '));
console.log({ jd: rows.filter(r=>r.platform==='jd').length, tmall: rows.filter(r=>r.platform==='tmall').length });
const md = ['# 京东和天猫公开促销线索', '', '最近 30 天公开爆料，可能过期或需要优惠券、会员、补贴。请核对型号及原帖，不代表真实订单实付或当前库存。', '',
  '最近查询时间 ' + (report.updatedAt ?? '暂无记录'), '', '| 发布时间（北京时间） | 平台 | 商品 | 爆料价与条件 |', '|---|---|---|---|'];
const clean = s => s.replace(/[<>\[\]|\\]/g, ' ');
for (const row of rows) {
  const time = new Date(row.publishedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  md.push('| ' + time + ' | ' + row.shop + ' | [' + clean(row.title) + '](' + row.url + ') | ' + clean(row.label) + (row.caution ? ' · ' + row.caution : '') + ' |');
}
if (!rows.length) md.push('', '没有匹配记录。');
md.push('', '## 采集状态', '', ...report.sources.map(s => '- [' + s.feed + '](' + s.url + ') ' + (s.error ?? (s.tmallCount == null ? '混合缓存' : s.tmallCount + ' 条')) + ' ' + s.at));
await mkdir('reports', { recursive: true });
await writeFile('reports/public-deals.local.md', md.join('\n') + '\n');
console.log('reports/public-deals.local.md');
if (!values.offline && report.sources.every(s => s.error)) process.exitCode = 1;
