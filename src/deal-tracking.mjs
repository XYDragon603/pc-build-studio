import { cpuKey } from './perfkeys.mjs';
import { invalid } from './api-error.mjs';

const file = 'deal-watches.json';
function cpu(title) {
  const t = title.normalize('NFKC').toUpperCase();
  const ryzen = t.match(/(?:AMD|锐龙|RYZEN)\s*(?:锐龙|RYZEN)?\s*R?[3579]?[\s-]*(\d{4}[A-Z0-9]*)(?![A-Z0-9])/);
  const key = ryzen ? 'RYZEN ' + ryzen[1] : cpuKey(t);
  return key && key + (/\bPLUS\b/.test(t) ? ' PLUS' : '');
}
function disk(title) {
  const t = title.normalize('NFKC').toUpperCase();
  const model = t.match(/(?:^|[^A-Z0-9])((?:SN|TIPRO|NM|NQ|CN|S|N)\d{3,4}[A-Z]*)(?![A-Z0-9])/);
  const sizes = new Set(Array.from(t.matchAll(/(\d+(?:\.\d+)?)\s*([GT])(?:B|(?=[^A-Z0-9]|$))/g), m => m[1] + m[2] + 'B'));
  return model && sizes.size === 1 ? model[1] + ' ' + [...sizes][0] : null;
}
function median(values) {
  const sorted = [...values].sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : Math.round((sorted[mid-1]+sorted[mid])/2);
}

export function referencePrices(rows,now=Date.now()) {
  const groups = new Map();
  for(const r of rows){
    const age = now-Date.parse(r.publishedAt);
    if(!r.model || r.caution || !Number.isSafeInteger(r.cents) || r.cents<=0 ||
       !Number.isFinite(age) || age<0 || age>30*86400000) continue;
    if(!groups.has(r.model)) groups.set(r.model,new Map());
    groups.get(r.model).set(r.id,r);
  }
  const refs=[];
  for(const [model,posts] of groups){
    const entries=[...posts.values()];
    const center=median(entries.map(r=>r.cents));
    const valid=entries.filter(r=>Math.abs(r.cents-center)<=center*0.35);
    if(valid.length<3) continue;
    refs.push({model,cents:median(valid.map(r=>r.cents)),count:valid.length,
      ids:valid[0].catalogIds || [],postIds:valid.map(r=>r.id)});
  }
  return refs;
}
function modelMap(items) {
  const models = new Map();
  for (const item of items) {
    if (item.market !== 'cn') continue;
    const key = item.category === 'CPU' ? cpu(item.name) : item.category === 'SSD' ? disk(item.name) : null;
    if (!key) continue;
    if(!models.has(key)) models.set(key,{category:item.category,items:[]});
    models.get(key).items.push(item);
  }
  return models;
}
export function matchDeals(rows, items) {
  const models = modelMap(items);
  return rows.map(row => {
    if (row.caution || /水冷|散热器|板U|整机|主机|套装|拆机|定金|租赁|主板|搭售|搭载|套件|笔记本处理器|准系统|二手|翻新|散片.*盒装|盒装.*散片/.test(row.title)) return row;
    const isDisk = /SSD|固态硬盘/i.test(row.title);
    const key = isDisk ? disk(row.title) : cpu(row.title);
    if (!key || models.get(key)?.category !== (isDisk ? 'SSD' : 'CPU')) return row;
    if (!isDisk) {
      const numbers = new Set(row.title.toUpperCase().match(/(?<!\d)\d{4,5}[A-Z0-9]*/g));
      if (numbers.size > 1) return row;
    }
    const pack = isDisk ? '' : ' · ' + (row.title.match(/盒装|散片/)?.[0] ?? '包装未注明');
    const candidates=models.get(key).items;
    const bases=candidates.map(i=>i.estimatedPriceCents).filter(n=>n>0);
    if(bases.length && Math.abs(row.cents-median(bases))>median(bases)*0.6)
      return {...row,caution:'偏离目录参考价超过 60%，仅供核对'};
    return { ...row, model: key + pack, catalogIds:candidates.map(i=>i.id).filter(Boolean) };
  });
}

export async function tracking(store, report, items, now = Date.now()) {
  const rows = matchDeals(report.rows, items);
  const watches = await store.read(file, []);
  const alerts = watches.flatMap(w => {
    const row = rows.find(r => r.model === w.model && r.cents <= w.cents &&
      Date.parse(r.publishedAt) >= now - 48 * 3600000 && Date.parse(r.publishedAt) <= now);
    return row ? [row.id] : [];
  });
  return { ...report, rows, watches, alerts, references:referencePrices(rows,now) };
}

export async function saveWatch(store, report, items, input) {
  const { model, cents } = input ?? {};
  if (typeof model !== 'string' || !model || (cents !== null &&
    (!Number.isSafeInteger(cents) || cents < 1 || cents > 100000000 ||
     !matchDeals(report.rows, items).some(r => r.model === model)))) throw invalid('请选取已匹配的型号并填写有效目标价');
  await store.withLock('deal-watches.lock', async () => {
    const watches = (await store.read(file, [])).filter(w => w.model !== model);
    if (cents !== null) watches.push({ model, cents });
    await store.write(file, watches);
  });
  return tracking(store, report, items);
}
