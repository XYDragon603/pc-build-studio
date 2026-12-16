// 公开促销线索，不写个人报价、成交记录或参考价目录。
import { setTimeout as delay } from 'node:timers/promises';
import { invalid } from './api-error.mjs';

export const feeds = { CPU: 'tr0l0re', MOTHERBOARD: 'tdovop2', SSD: 't9v4p6o', STORAGE: 't5vo7k5', PC: 'tkmyyd9' };
const origin = 'https://www.smzdm.com';
const file = 'public-deals.json';
const day = 86400000;
const text = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&times;/g, '×').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const merchant = name => /^京东(商城|自营|国际)?$/.test(name) ? 'jd' : /^天猫(精选|超市|国际|国际官方直营)?$/.test(name) ? 'tmall' : null;
function dateOf(raw, now) {
  const china = new Date(now + 8 * 3600000).toISOString();
  let stamp = raw.trim().replace(/\//g, '-').replace(/^今天\s*/, '');
  if (/^\d\d:\d\d$/.test(stamp)) stamp = china.slice(0, 10) + ' ' + stamp;
  const partial = /^\d\d-\d\d \d\d:\d\d$/.test(stamp);
  if (partial) stamp = china.slice(0, 4) + '-' + stamp;
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(stamp)) return null;
  let time = Date.parse(stamp.replace(' ', 'T') + ':00+08:00');
  if (partial && time > now) time = Date.parse((Number(stamp.slice(0, 4)) - 1) + stamp.slice(4).replace(' ', 'T') + ':00+08:00');
  return time <= now && now - time <= 30 * day ? new Date(time).toISOString() : null;
}

function deal({ id, title, label, shop, publishedAt, feed }, now) {
  const platform = merchant(shop);
  const match = label.match(/^(\d+(?:\.\d{1,2})?)\s*元(?!起)/);
  if (!platform || !match || !title || !publishedAt || !Number.isFinite(Date.parse(publishedAt)) ||
      Date.parse(publishedAt) > now || now - Date.parse(publishedAt) > 30 * day) return null;
  const cents = Math.round(Number(match[1]) * 100);
  if (cents < 100 || cents > 100000000 || /已过期|已结束|定金|订金|每月|过期爆料/.test(title + label)) return null;
  if (feed === 'PC' && !/显卡|主板|散热器|机箱|电脑电源|内存条|硬盘|处理器|DDR[45]|RTX\s*\d|RX\s*\d/i.test(title)) return null;
  return { id, title: title.slice(0, 220), platform, shop, cents, label: label.slice(0, 100), publishedAt,
    feed, url: origin + '/p/' + id + '/', kind: 'promotion' };
}

export function parseDeals(html, feed, now = Date.now()) {
  const results = [];
  for (const block of html.split(/<div\s+data-position\s*=/i).slice(1)) {
    const heading = block.match(/<h3\b[^>]*class=["']itemName["'][^>]*>([\s\S]*?)<\/h3>/i)?.[1];
    if (!heading) continue;
    const link = heading.match(/\bhref=["']https:\/\/www\.smzdm\.com\/p\/(\d+)\/["'][^>]*>([\s\S]*?)<span\s+class=["']red["']>([\s\S]*?)<\/span>/i);
    if (!link || !block.includes('data-article-id="' + link[1] + '"')) continue;
    const shop = text(block.match(/<a\b[^>]*class=["']mall["'][^>]*>([^<]*)<\/a>/i)?.[1]);
    const when = text(block.match(/class=["']lrTime["'][^>]*>([^<]+)/i)?.[1]);
    const row = deal({ id: link[1], title: text(link[2]), label: text(link[3]), shop, publishedAt: dateOf(when, now), feed }, now);
    if (row) results.push(row);
  }
  return results;
}

export function parsePost(html, id, now = Date.now()) {
  const nodes = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/ig)) {
    try {
      const data = JSON.parse(match[1]);
      nodes.push(...[].concat(data['@graph'] ?? data));
    } catch { /* 缺少结构化信息时跳过 */ }
  }
  const article = nodes.find(n => n?.['@type'] === 'Article');
  const product = nodes.find(n => n?.['@type'] === 'Product' && n.offers?.url === origin + '/p/' + id + '/');
  const offer = product?.offers;
  if (!article || typeof article.datePublished !== 'string' || offer?.['@type'] !== 'Offer' || offer.priceCurrency !== 'CNY' ||
      (offer.priceValidUntil && Date.parse(offer.priceValidUntil) < now)) return [];
  const row = deal({ id, title: text(product.name), label: String(offer.price) + '元', shop: text(offer.seller?.name),
    publishedAt: article.datePublished, feed: 'POST' }, now);
  return row ? [row] : [];
}

export function findDeals(rows, query) {
  const norm = s => s.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '');
  const keys = query.trim().split(/\s+/).map(norm).filter(Boolean);
  return rows.filter(row => keys.every(k => norm(row.title).includes(k)));
}

async function readPage(url, fetchFn) {
  const response = await fetchFn(url, { redirect: 'manual', signal: AbortSignal.timeout(9000),
    headers: { Accept: 'text/html', 'User-Agent': 'PCBuildStudio/2.3 personal-price-watch' } });
  if (response.status !== 200) throw Error('HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 3000000) throw Error('页面过大');
    chunks.push(Buffer.from(chunk));
  }
  const html = Buffer.concat(chunks).toString('utf8');
  if (/__captcha|TencentCaptcha|访问过于频繁|安全验证/.test(html) && html.length < 30000) throw Error('需要验证，已停止');
  return html;
}

function annotate(row) {
  const caution = /整机|主机/.test(row.title) ? '可能为整机' : /套装|搭配|主板搭|板U/i.test(row.title) ? '可能为套装'
    : /[/／+]|多规格|多款|\d+[GT]B?\s+\d+[GT]B?/i.test(row.title) ? '核对规格' : '';
  return { ...row, caution };
}

export function tmallOnly(report) {
  return { ...report, rows: report.rows.filter(r => r.platform === 'tmall') };
}

export async function recentDeals(store, now = Date.now()) {
  const { updatedAt, sources, rows } = await readCache(store, now);
  return { updatedAt, sources, rows };
}

async function readCache(store, now) {
  const data = await store.read(file, { rows: [], updatedAt: null, sources: [] });
  return { ...data, rows: data.rows
    .filter(r => now - Date.parse(r.publishedAt) <= 30 * day).map(annotate) };
}

export async function refreshDeals(store, { tmall = false, pages = 1, post = '', fetchFn = fetch, wait = delay, now = Date.now } = {}) {
  if (![1,2,3].includes(pages) || (post && !/^\d{6,12}$/.test(post))) throw invalid('页数为 1–3，原帖编号须为 6–12 位数字');
  return store.withLock('public-deals.lock', async () => {
    const old = await readCache(store, now());
    const tasks = [];
    if (post) tasks.push({ url: origin + '/p/' + post + '/', feed: 'POST' });
    else for (let page = 1; page <= pages; page++) for (const [feed, tag] of Object.entries(feeds)) {
      tasks.push({ feed, url: origin + '/tag/' + tag + '/' + (page === 1 ? '' : 'p' + page + '/') });
    }
    const rows = new Map(old.rows.map(row => [row.id, row]));
    const sources = [];
    for (const { url, feed } of tasks) {
      const last = (old.cache ?? old.sources).find(s => s.url === url && !s.error && now() - Date.parse(s.at) < 15 * 60000);
      if (last) { sources.push({ ...last, cached: true }); continue; }
      if (sources.some(s => !s.cached)) await wait(2500);
      const at = new Date(now()).toISOString();
      try {
        const html = await readPage(url, fetchFn);
        if (!post && !html.includes('itemName')) throw Error('未识别到促销列表');
        const found = post ? parsePost(html, post, now()) : parseDeals(html, feed, now());
        for (const row of found) if (!tmall || row.platform === 'tmall') rows.set(row.id, { ...row, observedAt: at });
        sources.push({ url, feed, count: found.length, tmallCount: found.filter(r => r.platform === 'tmall').length, at });
      } catch (error) {
        const reason = error.cause?.code ?? error.message;
        sources.push({ url, feed, error: reason, at });
        if (/403|429|需要验证|ENOTFOUND/.test(reason)) break;
      }
    }
    const report = { updatedAt: new Date(now()).toISOString(), sources,
      rows: [...rows.values()].sort((a,b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 600) };
    report.rows = report.rows.map(annotate);
    const cache = [...sources, ...(old.cache ?? old.sources).filter(s => !sources.some(t => t.url === s.url))]
      .filter(s => !s.error && now() - Date.parse(s.at) < 15 * 60000).slice(0, 100);
    await store.write(file, { ...report, cache });
    return report;
  });
}
