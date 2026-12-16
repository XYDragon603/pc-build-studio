import test from 'node:test';
import assert from 'node:assert/strict';
import { tmallTarget, offerScope, allowedPage, productLink, offers, hasStartingPrice, saveOffer } from '../src/shop-price.mjs';

test('商品链接保留 SKU，剔除追踪参数和片段，拒绝非商品页', () => {
  const jd = 'https://item.jd.com/product/P1v1mUNZZMMi7YHNd38fgQ.html';
  const tm = 'https://detail.tmall.com/item.htm?id=818203254341&skuId=1234567';
  assert.equal(productLink(jd+'?from=search#share').url,jd);
  assert.equal(productLink(tm+'&tracking=123').url,tm);
  assert.equal(productLink('https://item.jd.com/123456.html').platform,'jd');
  for(const url of ['https://passport.jd.com/','https://detail.tmall.com/item.htm?id=foo','https://item.jd.com.example.org/123456.html','http://item.jd.com/123456.html']) assert.equal(productLink(url),null);
  assert.equal(allowedPage('https://login.taobao.com/','tmall'),true);
  assert.equal(allowedPage('https://passport.jd.com/','tmall'),false);
  assert.equal(allowedPage('https://notjd.com/','jd'),false);
  assert.equal(allowedPage('https://passport.jd.com/','jd'),true);
});

test('按明确的优惠标签解析，拒绝标价、区间、定金和推荐', () => {
  assert.deepEqual(offers(['预估到手价 ¥1,599.00','预估到手价 1599','券后价：￥999.98']),[
    {label:'预估到手价',cents:159900},{label:'券后价',cents:99998}
  ]);
  for(const s of ['京东价 ¥1999','登录查看到手价 1899','推荐商品 券后价999','到手价999元起','定金100 到手价800','券后价 123.456','到手价 1.99 - 9.99','到手价 89元/期','会员价 7折']) assert.deepEqual(offers([s]),[],s);
});

test('展示价独立保存，最多保留 500 条',async()=>{
  let saved;
  const store={withLock:(_,fn)=>fn(),read:async()=>Array(500).fill({}),write:async(file,rows)=>{saved={file,rows};}};
  await saveOffer(store,{cents:10000,kind:'displayed-offer'});
  assert.equal(saved.file,'shop-offers.json');
  assert.equal(saved.rows.length,500);
  assert.equal(saved.rows[0].cents,10000);
});

test('天猫多配置整机的起售价覆盖嵌套的不完整价格片段',()=>{
  const parts = ['平台加补后 ￥ 4409.1','平台加补后\n￥\n4409.1\n起\n优惠前￥5499起'];
  assert.equal(hasStartingPrice(parts),true);
  assert.deepEqual(offers(parts),[]);
  assert.deepEqual(offers(['平台加补后 ￥ 4409.1 优惠前￥5499']),[{label:'平台加补后',cents:440910}]);
});

test('天猫模式支持具体型号与商品链接，拒绝京东及整机混价',()=>{
  assert.equal(tmallTarget('https://item.jd.com/123456.html'),null);
  assert.equal(tmallTarget('https://detail.tmall.com/item.htm?id=123456&foo=1'),'https://detail.tmall.com/item.htm?id=123456');
  const search = new URL(tmallTarget('9700X 盒装'));
  assert.equal(search.hostname,'list.tmall.com');
  assert.equal(search.searchParams.get('q'),'9700X 盒装');
  assert.equal(offerScope({title:'AMD DIY组装机台式电脑套件'}),'整机参考');
  assert.equal(offerScope({spec:'配置二 整机'}),'整机参考');
  assert.equal(offerScope({title:'主板CPU套装'}),'套装参考');
  assert.equal(offerScope({title:'AMD 9700X 盒装'}),'待核对单件规格');
});
