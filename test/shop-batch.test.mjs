import { checkpointFile, resumeResults } from '../src/shop-batch.mjs';
import { reviewBatch, reviewReason } from '../src/shop-review.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planBatch, matches, verifiedQuote, runBatch } from '../src/shop-batch.mjs';

const items = ['9700X','9600X','9800X3D'].map((v,i)=>({id:'cpu-'+i,category:'CPU',name:'AMD Ryzen 7 '+v,market:'cn',estimatedPriceCents:200000}));
const [item] = planBatch(items,{mode:'default'});
const page = {
  variants:[{selected:false,spec:'AMD 锐龙 5 5600F 盒装'},{selected:true,spec:'AMD 锐龙 7 9700X 盒装'}],
  title:'AMD 锐龙 5600/9600X/9700X/9800X3D 盒装处理器CPU',
  parts:['平台加补后 ￥1602.24 优惠前￥2599'],url:'https://detail.tmall.com/item.htm?id=1101766154207&skuId=6161287968442'
};
test('批量目录按准确型号选取、去重，未知型号不执行',()=>{
  assert.equal(planBatch(items,{mode:'default'}).length,3);
  assert.deepEqual(planBatch(items,{mode:'custom',targets:'9700X，9700X'}),[item]);
  assert.throws(()=>planBatch(items,{mode:'custom',targets:'9700'}));
  assert.equal(planBatch([...items,...items],{mode:'all'}).length,3);
});
test('只收取单一选中规格与可核实 SKU 的价格',()=>{
  assert.equal(verifiedQuote(item,page).cents,160224);
  for(const patch of [{sold:true},{gate:true},{url:page.url.split('&')[0]},{variants:[]},
    {variants:page.variants.map(v=>({...v,selected:true}))},{variants:[{selected:true,spec:'AMD 锐龙 5 5600F 盒装'}]},
    {parts:['券后价 999元起']},{parts:['会员价 800','券后价 900']},{parts:['平台加补后 10元']},
    {title:'9700X 主板套装'}]) assert.equal(verifiedQuote(item,{...page,...patch}),undefined);
  for(const spec of ['9700X3D 盒装','9700X 散片','9700X 盒装+主板','9700X 盒装 9800X3D','9700X 盒装 二手']) assert.equal(matches(item,page.title,spec),false);
});
test('显卡区分相近料号和不同显存版本',()=>{
  const gpu={mpn:'DUAL-RTX5060TI-O16G',name:'ASUS Dual 5060Ti 16GB'};
  assert.ok(matches(gpu,'华硕显卡','DUAL-RTX5060TI-O16G'));
  assert.ok(!matches(gpu,'华硕显卡','DUAL-RTX5060TI-O8G'));
});
test('登录门槛暂停，停止后不会继续导航或保存',async()=>{
  const controller = new AbortController();
  const events=[];
  const wc={getURL:()=> 'https://login.taobao.com/',executeJavaScriptInIsolatedWorld:async()=>({gate:true})};
  const promise=runBatch({wc,controller,input:{mode:'default'},store:{read:async()=>[]},progress:status=>{
    events.push(status);
    if(status==='paused') queueMicrotask(()=>controller.abort());
  }});
  await assert.rejects(promise,{name:'AbortError'});
  assert.deepEqual(events,['paused']);
});

test('单件标价独立标识，含起价、多个金额或错误 SKU 时不写入',()=>{
  const listing={...page,parts:[],amounts:[165600]};
  assert.equal(verifiedQuote(item,listing).kind,'listed-price');
  assert.equal(verifiedQuote(item,listing).label,'商品页标价');
  assert.equal(verifiedQuote(item,{...listing,parts:['券后价 999元起']}),undefined);
  assert.equal(verifiedQuote(item,{...listing,amounts:[165600,90800]}),undefined);
  assert.equal(verifiedQuote(item,{...listing,variants:[{selected:true,spec:'9500F 散片'}]}),undefined);
});

test('偏离参考价的自动报价转为待核对，保留原值与断点',()=>{
  const catalog=[{id:'gpu16',estimatedPriceCents:459900},{id:'gpu8',estimatedPriceCents:378900},...items];
  const batch={mode:'all',total:catalog.length,results:[{id:'gpu16',cents:1034900},{id:'gpu8',cents:703900},{id:'cpu-0',cents:160224,kind:'displayed-offer'}]};
  const reviewed=reviewBatch(batch,catalog);
  assert.equal(reviewed.count,1);
  assert.equal(reviewed.discounted,1);
  assert.equal(reviewed.results[0].reviewCents,1034900);
  assert.equal(batch.results[0].cents,1034900);
  assert.equal(resumeResults(batch,catalog,'all',catalog).length,3);
  assert.equal(resumeResults(batch,catalog,'default',catalog).length,0);
  assert.equal(resumeResults(batch,[...catalog].reverse(),'all',catalog).length,0);
  assert.notEqual(checkpointFile('custom',items),checkpointFile('custom',items.slice(1)));
  assert.ok(reviewReason(999,0));
  assert.ok(reviewReason(399,1000));
  assert.equal(reviewReason(1600,1000),'');
  assert.equal(verifiedQuote({...item,base:90000},page),undefined);
});
