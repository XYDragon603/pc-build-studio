const { app, WebContentsView } = require('electron');
const assert = require('node:assert/strict');
app.whenReady().then(async()=>{
  const {visibleOffer,offers} = await import('../../src/shop-price.mjs');
  const view = new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const wc = view.webContents;
  for(const [markup,cents] of [
    ['<div class="summary-price">京东价 ¥2000 <span>预估到手价 ¥1,599.90</span></div>',159990],
    ['<div class="Price--abc"><strong>券后价</strong><span>￥989.50</span></div>',98950],
    ['<div class="Price"><div class="price"><span>平台加补后</span><span>￥</span><span>4409.1</span></div><span>起</span><span>优惠前￥5499起</span></div>',null],
    ['<div class="Price">平台加补后 ￥4409.1 优惠前￥5499</div>',440910],
    ['<div class="price">登录查看到手价</div>',null],
  ]) {
    const html = '<meta charset=utf-8><h1>示例 CPU</h1>'+markup+'<aside><div class="price">到手价99</div></aside><div style="display:none" class="price">券后价 88</div>';
    await wc.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
    const result=await wc.executeJavaScriptInIsolatedWorld(1001,[{code:'('+visibleOffer.toString()+')()'}]);
    assert.equal(result.title,'示例 CPU');
    assert.deepEqual(offers(result.parts).map(o=>o.cents),cents?[cents]:[]);
  }
  wc.close();
  console.log('Electron: 5 shop fixtures passed');
  app.quit();
}).catch(e=>{console.error(e.message);app.exit(1);});