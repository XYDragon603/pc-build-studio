const path=require('node:path');
const {launchShop}=require('../chrome-shop.cjs');
const assert = require('node:assert/strict');
(async()=>{
  const {runBatch}=await import('../../src/shop-batch.mjs');
  const {allowedPage,productLink}=await import('../../src/shop-price.mjs');
  const id='https://detail.tmall.com/item.htm?id=1234567890';
  const html=`<meta charset="utf-8"><h1>AMD 9700X/9600X/9800X3D 盒装处理器</h1>
    <div class="price">平台加补后 ￥589.44</div>
    <div data-vid="0" class="valueItem selected">AMD 5600F 盒装</div>
    <div data-vid="1" class="valueItem"><span class="valueItemText">AMD 9700X 盒装</span></div>
    <div data-vid="2" class="valueItem">AMD 9600X 盒装</div>
    <div data-vid="3" class="valueItem">AMD 9800X3D 盒装</div>
    <script>
    const select = el=>{
      document.querySelector('.selected').classList.remove('selected');
      el.classList.add('selected');
      const i=Number(el.dataset.vid);
      history.replaceState({},'', '/item.htm?id=1234567890&skuId='+(123450+i));
      setTimeout(()=>{document.querySelector('.price').innerText=(i===2?'￥':'平台加补后 ￥')+['589.44','1602.24','1099','2899'][i]},500);
    };
    for(const el of document.querySelectorAll('[data-vid]')) el.onclick=()=>select(el);
    select(document.querySelector('[data-vid]'));
    </script>`;
  const wc=await launchShop({
    profile:path.resolve(__dirname,'../../.runtime/chrome-shop-fixture'),allowedPage,productLink,
    onState:()=>{},onClose:()=>{},
    fixture:async ctx=>ctx.route('**/*',route=>{
      const url=route.request().url();
      const body=url.startsWith(id) ? html : '<meta charset="utf-8"><a href="'+id+'">AMD CPU 盒装</a>';
      return route.fulfill({body,contentType:'text/html; charset=utf-8'});
    })
  });
  try {
  await assert.rejects(wc.loadURL('https://example.org/'));
  await wc.loadURL('https://www.tmall.com/');
  const files={};
  const store={read:async(f,d)=>files[f]||d,write:async(f,v)=>{files[f]=v},withLock:async(_,fn)=>fn()};
  const controller=new AbortController();
  await assert.rejects(runBatch({wc,store,controller,input:{mode:'default'},progress:()=>{
    if(files['tmall-batch.json']?.results.length===1) controller.abort();
  }}),{name:'AbortError'});
  assert.equal(files['tmall-progress-default.json'].results.length,1);
  await runBatch({wc,store,controller:new AbortController(),input:{mode:'default'},progress:console.log});
  assert.deepEqual(files['tmall-batch.json'].results.map(r=>r.cents),[160224,109900,289900]);
  assert.equal(files['tmall-batch.json'].results[1].kind,'listed-price');
  assert.equal(new Set(files['shop-offers.json'].map(r=>r.url)).size,3);
  assert.equal(files['shop-offers.json'].length,3);
  console.log('Chrome batch and checkpoint test passed');
  } finally {await wc.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
