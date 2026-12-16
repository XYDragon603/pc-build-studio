const { chromium } = require('playwright-core');

// The dedicated Chrome profile is separate from both the user's regular browser
// and the legacy Electron partition. Only the active shop tab is inspected.
async function launchShop({platform='tmall',profile, allowedPage, productLink, onState, onClose, fixture}) {
  const context = await chromium.launchPersistentContext(profile,{
    channel:'chrome', headless:!!fixture, viewport:null, acceptDownloads:false,
    ...(fixture ? {serviceWorkers:'block'} : {}),
  });
  if(fixture) await fixture(context);
  const allowed = url=>allowedPage(url,platform);
  let page, closed=false, clearing=false;
  function report(){
    const url=page?.url()||'about:blank';
    onState({host:allowed(url)?new URL(url).hostname:'等待商城页面',product:productLink(url)?.platform===platform});
  }
  function watch(tab){
    tab.on('framenavigated',frame=>{
      if(frame!==tab.mainFrame() || clearing) return;
      if(allowed(tab.url())) {
        if(tab===page || !page || page.isClosed() || productLink(tab.url())) page=tab;
        if(tab===page) report();
      } else if(tab===page) report();
    });
    tab.on('popup',popup=>{
      if(allowed(popup.url())){page=popup;report();}
    });
    tab.on('close',()=>{
      if(tab!==page || clearing) return;
      page=context.pages().filter(p=>!p.isClosed() && allowed(p.url())).at(-1);
      report();
    });
  }
  context.on('close',()=>{closed=true;onClose();});
  context.on('page',watch);
  for(const tab of context.pages()) watch(tab);
  page=context.pages()[0] || await context.newPage();
  const home=platform==='jd'?'https://www.jd.com/':'https://www.tmall.com/';
  async function loadURL(url) {
    if(!allowed(url)) throw Error('仅支持商城商品或搜索页');
    if(!page || page.isClosed()) page=await context.newPage();
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:22000});
    report();
  }
  return {
    getURL:()=>page?.url()||'about:blank',
    loadURL,
    async show(){ if(page && !page.isClosed()) await page.bringToFront(); },
    async evaluateShop(code){
      const tab=page;
      if(!tab || tab.isClosed() || !allowed(tab.url())) throw Object.assign(Error('shop unavailable'),{publicMessage:'请回到 Chrome 商城标签页'});
      const host=new URL(tab.url()).hostname;
      if(/^(login|passport|verify|sec)\./i.test(host)) return {gate:true};
      const before=tab.url();
      const result=await tab.evaluate(code);
      if(tab!==page || !allowed(tab.url())) throw Error('商品页已变化');
      if(before!==tab.url() && result!==true) return {};
      return result;
    },
    async clear(){
      clearing=true;
      try {
        for(const tab of context.pages()) {
          if(allowed(tab.url())) await tab.goto('about:blank');
        }
        await context.clearCookies();

      } finally { clearing=false; }
      await loadURL(home);
    },
    async close(){ if(!closed) await context.close(); }
  };
}
module.exports={launchShop};
