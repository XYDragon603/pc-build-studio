// Exercise Chromium storage across launches in a test-only profile with no live account.
const { app, WebContentsView } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const folder = path.resolve(__dirname,'../../.runtime/test-shop-profile');
fs.mkdirSync(folder,{recursive:true});
app.setPath('userData',folder);
app.setPath('sessionData',folder);
app.whenReady().then(async()=>{
  const view=global.testView=new WebContentsView({webPreferences:{partition:'persist:test-shop',sandbox:true}});
  const wc=view.webContents;
  assert.ok(wc.session.isPersistent());
  wc.session.protocol.handle('https',()=>new Response('<html>fixture</html>',{headers:{'Content-Type':'text/html'}}));
  await wc.loadURL('https://shop.example.test/');
  if(process.argv.includes('--write')){
    await wc.executeJavaScript("localStorage.setItem('test','shop')");
    wc.session.flushStorageData();
    console.log('test profile saved');
  }else{
    assert.equal(await wc.executeJavaScript("localStorage.getItem('test')"),'shop');
    await wc.loadURL('about:blank');
    await wc.session.clearData();
    await wc.loadURL('https://shop.example.test/');
    assert.equal(await wc.executeJavaScript("localStorage.getItem('test')"),null);
    console.log('test profile restored and cleared');
  }
  wc.close();
  app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
