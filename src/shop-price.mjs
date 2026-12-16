export function productLink(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  if (u.hostname === 'item.jd.com' && /^\/(?:\d{5,20}|product\/[a-zA-Z0-9_-]{8,100})\.html$/.test(u.pathname)) {
    return { platform: 'jd', url: u.origin + u.pathname };
  }
  if (u.hostname === 'detail.tmall.com' && u.pathname === '/item.htm' && /^\d{5,20}$/.test(u.searchParams.get('id'))) {
    const sku = u.searchParams.get('skuId');
    return { platform: 'tmall', url: u.origin + u.pathname + '?id=' + u.searchParams.get('id') + (/^\d{5,20}$/.test(sku) ? '&skuId=' + sku : '') };
  }
  return null;
}

export function tmallTarget(input) { return shopTarget(input,'tmall'); }

export function shopTarget(input,platform) {
  const value = input.trim();
  if (!value || value.length > 2048) return null;
  const link = productLink(value);
  if (link) return link.platform === platform ? link.url : null;
  if (value.length > 100 || /[:：/?#@]|\.com\b/i.test(value) || !/[a-z0-9\u4e00-\u9fff]/i.test(value)) return null;
  if(platform==='jd') return 'https://search.jd.com/Search?enc=utf-8&keyword='+encodeURIComponent(value);
  return 'https://list.tmall.com/search_product.htm?q=' + encodeURIComponent(value);
}

export function offerScope(row) {
  const text = [row.title,row.spec].join(' ');
  if (/整机|电脑主机|游戏主机|组装机|台式机主机|电脑套件|准系统/.test(text)) return '整机参考';
  if (/板[Uu]|主板套装|主板搭|CPU套装|搭配主板/i.test(text)) return '套装参考';
  return '待核对单件规格';
}

export function allowedPage(raw, platform) {
  try {
    const u = new URL(raw);
    const roots = platform === 'jd' ? ['jd.com'] : ['tmall.com','taobao.com'];
    return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
      roots.some(root => u.hostname === root || u.hostname.endsWith('.' + root));
  } catch { return false; }
}

// 在隔离世界执行，只收集主商品价格区的可见短文本和商品标题。
export function visibleOffer() {
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const title = [...document.querySelectorAll('.sku-name, h1, [class*="mainTitle"], [class*="skuName"]')]
    .find(el => visible(el) && el.innerText?.trim())?.innerText || document.title;
  const parts = [];
  for (const el of document.querySelectorAll('#choose-attr-1 ~ .summary-price, .summary-price, .p-price, [class*="rice"], [class*="价"]')) {
    if (!visible(el) || el.closest('aside,footer,[class*="recommend" i],[class*="guess" i],[class*="related" i],[class*="similar" i]')) continue;
    const s = el.innerText?.trim();
    if (s && s.length <= 180 && /平台加补后|到手|券后|补贴后|会员价|PLUS价|折后|实付/.test(s)) parts.push(s);
    if (parts.length >= 25) break;
  }
  return { title: title.trim().replace(/\s+/g,' ').slice(0,150), parts };
}

export function hasStartingPrice(parts) {
  return parts.some(raw => /(?:平台加补后|到手价?|券后价?|补贴后价?|会员价|PLUS价|折后价?|实付价?)\s*:?\s*¥?\s*[\d,.]+\s*元?\s*起/i.test(raw.normalize('NFKC')));
}

export function offers(parts) {
  if (hasStartingPrice(parts)) return [];
  const result = new Map();
  for (const raw of parts) {
    const text = raw.normalize('NFKC').replace(/\s+/g,' ').replace(/(\d),(\d{3})/g,'$1$2');
    if (/登录|推荐|相似|猜你喜欢|定金|订金|月供|分期|尾款|已失效|已结束/.test(text)) continue;
    const token = /((?:预计|预估|活动|券后|补贴后|PLUS|会员|88VIP)?(?:平台加补后|到手价?|券后价?|补贴后价?|会员价|PLUS价|折后价?|实付价?))\s*[:：]?\s*(?:[¥￥]|RMB)?\s*(\d{1,7}(?:\.\d{1,2})?)(?![\d.,])(?!\s*(?:元\s*)?(?:起|至|[-~—]|折|%|\/|每期|每月))/gi;
    for (const m of text.matchAll(token)) {
      const cents = Math.round(Number(m[2])*100);
      if (cents >= 100 && cents <= 100000000) result.set(m[1]+cents, { label:m[1], cents });
    }
  }
  return [...result.values()].slice(0,8);
}

export async function saveOffer(store, record) {
  return store.withLock('shop-offers.lock', async () => {
    const file = record.platform==='jd' ? 'jd-offers.json' : 'shop-offers.json';
    const rows = await store.read(file, []);
    await store.write(file, [record, ...rows].slice(0,500));
  });
}
