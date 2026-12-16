const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const { launchShop } = require('./chrome-shop.cjs');
const root = path.resolve(__dirname,'..');
const load = name => import(pathToFileURL(path.join(root,'src',name+'.mjs')).href);
const platform=process.argv.includes('--tmall')?'tmall':'jd';
const home=platform==='jd'?'https://www.jd.com/':'https://www.tmall.com/';
const shopName=platform==='jd'?'京东':'天猫';
app.setName('PCBuilderShop');
const profile = path.join(app.getPath('appData'),'PCBuilderShop','chrome-panel-'+platform);
fs.mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.on('second-instance',()=>{
  const win=BrowserWindow.getAllWindows()[0];
  if(win){ if(win.isMinimized()) win.restore(); win.show(); win.focus(); }
});
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const { allowedPage, shopTarget, offerScope, productLink, visibleOffer, offers, hasStartingPrice, saveOffer } = await load('shop-price');
  const { LocalStore } = await load('store');
  const store = new LocalStore(path.join(root,'.runtime'));
  const win = new BrowserWindow({ width:1160, height:276, minWidth:920, minHeight:260,
    autoHideMenuBar:true, webPreferences:{ preload:path.join(__dirname,'shop-preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false } });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  let candidate, job, closing=false;
  let lastProduct=home;
  const wc=await launchShop({
    platform,profile:path.join(app.getPath('appData'),'PCBuilderShop','chrome-'+platform),
    allowedPage,productLink,
    onState:state=>{
      candidate=null;
      if(state.product) lastProduct=productLink(wc.getURL()).url;
      if(!win.isDestroyed()) win.webContents.send('state',state);
    },
    onClose:()=>{
      job?.abort();
      if(!closing && !win.isDestroyed()) win.close();
    }
  });
  async function read() {
    const link = productLink(wc.getURL());
    if (link?.platform !== platform) return null;
    const result = await wc.evaluateShop('('+visibleOffer.toString()+')()');
    if (!result.parts || productLink(wc.getURL())?.url !== link.url) return null;
    return {...link, title:result.title, starting:hasStartingPrice(result.parts), offers:offers(result.parts)};
  }

  function progress(status,text) {
    if (win.isDestroyed()) return;
    win.webContents.send('progress',{status,text});
    console.log(status,text);
    if(status === 'paused') win.flashFrame(true);
  }
  ipcMain.handle('shop',async (event,type,value) => {
    if (event.senderFrame !== win.webContents.mainFrame) throw Error('本地工具栏专用');
    if(type === 'checkpoint'){
      const b=await store.read(platform+'-progress-all.json',null) || await store.read(platform+'-batch.json',null);
      if(b?.mode==='all' && b.results.length < b.total) return {done:b.results.length,total:b.total};
      return null;
    }
    if(type === 'stop') { job?.abort(); return; }
    if(type === 'resume') { win.flashFrame(false); job?.resume?.(); return; }
    if(job) return {message:'正在批量查价'};
    if(type === 'clear'){
      candidate=null;
      await wc.clear();
      return {message:'已清除查价专用 Chrome 的 Cookie，保留采集进度和报价。'};
    }
    if(type === 'batch') {
      candidate = null;
      const controller = job = new AbortController();
      const moduleURL = pathToFileURL(path.join(root,'src','shop-batch.mjs'));
      moduleURL.searchParams.set('v',Date.now());
      import(moduleURL.href).then(m=>m.runBatch({platform,wc,store,controller,progress,input:value}))
        .then(text=>progress('done',text))
        .catch(e=>progress('done',controller.signal.aborted?'已停止，已保存的报价保留':e.publicMessage || '批量查价失败，请检查网络或目录'))
        .finally(()=>{job=null;});
      return;
    }
    if (type === 'refresh') {
      candidate = null;
      await wc.loadURL(allowedPage(wc.getURL(),platform) ? wc.getURL() : home);
      return {message:'正在刷新商品页。'};
    }
    if (type === 'retry') {
      await wc.loadURL(lastProduct);
      return {message:'正在用原会话重试商品页。如果仍返回登录页，请检查平台登录提示。'};
    }
    if (type === 'open' || type === 'tmall') {
      const url = type === 'open' ? shopTarget(value.url,platform) : home;
      if (!url) return {message:'请输入具体配件型号，或粘贴 当前平台的电脑端商品链接。'};
      await wc.loadURL(url);
      await wc.show();
      return {message:'请在官网完成登录，选好规格后读取。切换型号或优惠时请重新读取。'};
    }
    if (type === 'read') {
      candidate = await read();
      if (!candidate) return {message:'请先完成登录并等待商品详情页加载完毕。'};
      if (offerScope(candidate).endsWith('参考')) { candidate = null; return {message:'此商品为整机或套装，请选择具体单件的商品详情页。'}; }
      if (candidate.starting) return {message:'当前显示的是起售价。请选齐规格，等价格旁的“起”消失后再读取。'};
      if (!candidate.offers.length) return {message:'没有识别到明确的到手价。请核对登录、商品规格及优惠区，标价不会自动代替到手价。'};
      return {offers:candidate.offers, message:'请对照页面确认价格与条件 · '+candidate.title};
    }
    if (type === 'save') {
      const old = candidate;
      const option = old?.offers[value.index];
      if (!option || !value.spec.trim()) return {message:'请选择页面显示的价格并填写商品型号及规格。'};
      if (offerScope({ ...old, spec:value.spec }).endsWith('参考')) return {message:'整机与套装不能保存为配件报价。'};
      const fresh = await read();
      if (!fresh || candidate !== old || old.url !== fresh.url || old.title !== fresh.title ||
          !fresh.offers.some(o=>o.cents===option.cents && o.label===option.label)) return {message:'页面或价格已变化，请重新读取。'};
      candidate = null;
      await saveOffer(store,{platform:fresh.platform,url:fresh.url,title:fresh.title,...option,
        spec:value.spec.trim().slice(0,120),note:value.note.trim().slice(0,80),observedAt:new Date().toISOString(),kind:'displayed-offer'});
      return {saved:true,message:'已保存到本机。回到价格采集页刷新登录查价记录即可查看。'};
    }
    throw Error('未知操作');
  });
  win.on('close',event=>{
    if(closing) return;
    event.preventDefault();
    closing=true;
    job?.abort();
    wc.close().catch(()=>{}).finally(()=>{ win.destroy(); app.quit(); });
  });
  await win.loadFile(path.join(__dirname,'shop.html'),{query:{platform}});
  await wc.loadURL(platform==='jd'?'https://item.jd.com/product/P1v1mUNZZMMi7YHNd38fgQ.html':home).catch(()=>progress('done','页面加载失败，请点击商城首页重试'));
  await wc.show();
  console.log('Chrome 查价已启动');
}).catch(error=>{
  console.error(String(error.message).split('\n')[0].slice(0,180));
  dialog.showErrorBox(shopName+'查价无法启动','请确认 Google Chrome 已安装，并检查查价专用窗口是否已打开。');
  app.quit();
});
