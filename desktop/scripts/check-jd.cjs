const {launchShop}=require('../chrome-shop.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const {allowedPage,productLink}=await import('../../src/shop-price.mjs');
  const {runBatch}=await import('../../src/shop-batch.mjs');
  const html=`<meta charset="utf-8"><div class="sku-name">AMD 锐龙 CPU 9600X 盒装</div>
  <div id="choose-attrs"><div class="item selected">5600F 盒装</div>
  <div class="item" onclick="choose(this)">9600X 盒装</div></div>
  <div class="summary-price"><span class="p-price">￥589</span></div>
  <script>function choose(el){
    document.querySelector('.selected').classList.remove('selected');
    el.classList.add('selected');history.replaceState({},'', '/12345678902.html');
    setTimeout(()=>document.querySelector('.p-price').innerText='券后价 ￥1099',500)
  }</script>`;
  const wc=await launchShop({platform:'jd',profile:path.resolve(__dirname,'../../.runtime/jd-shop-fixture'),
    allowedPage,productLink,onState:()=>{},onClose:()=>{},
    fixture:async ctx=>ctx.route('**/*',route=>route.fulfill({
      body:route.request().url().startsWith('https://item.jd.com/')?html:'<a href="https://item.jd.com/12345678901.html">AMD 9600X</a>',
      contentType:'text/html; charset=utf-8'
    }))
  });
  try {
    await assert.rejects(wc.loadURL('https://www.tmall.com/'));
    await wc.loadURL('https://www.jd.com/');
    const files={};
    const store={read:async(f,d)=>files[f]||d,write:async(f,v)=>{files[f]=v},withLock:async(_,fn)=>fn()};
    await runBatch({wc,platform:'jd',store,controller:new AbortController(),input:{mode:'custom',targets:'9600X'},progress:console.log});
    assert.equal(files['jd-batch.json'].count,1);
    const row=files['jd-offers.json'][0];
    assert.equal(row.cents,109900);
    assert.equal(row.url,'https://item.jd.com/12345678902.html');
    assert.equal(row.platform,'jd');
    assert.equal(files['tmall-batch.json'],undefined);
    console.log('JD Chrome fixture passed');
  } finally {await wc.close();}
})().catch(e=>{console.error(e);process.exitCode=1});