import {reviewBatch,reviewReason} from './shop-review.mjs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {createCatalog} from './catalog.mjs';
import {cpuKey} from './perfkeys.mjs';
import {productLink, shopTarget, tmallTarget, offers, visibleOffer, saveOffer} from './shop-price.mjs';

const clean = s => String(s || '').normalize('NFKC').toUpperCase().replace(/[\s_-]+/g,'');
const excluded = /整机|组装机|主机|板U|套装|搭配|搭售|二手|拆机|翻新|预售|定金|订金|散片|散装|工包|空盒|包装盒|代购|维修|租赁|仅供|补差|样品|工程版|测试版/i;
const defaults = ['9700X','9600X','9800X3D'];
const problem = publicMessage => Object.assign(new Error(publicMessage),{publicMessage});
export function planBatch(items,input) {
  const unique = new Map();
  for (const item of items) {
    if(item.market !== 'cn' || !item.name || excluded.test(item.name)) continue;
    const key = item.category === 'CPU' ? cpuKey(item.name) : null;
    const model = key?.split(/[- ]/).at(-1);
    const cpu = model && /^\d{3,5}[A-Z0-9]*$/.test(model) ? model + (/\bPLUS\b/i.test(item.name) ? ' PLUS' : '') : '';
    const query = cpu ? cpu+' 盒装' : item.name.replace(/[/:?#@]/g,' ').slice(0,100);
    if(!tmallTarget(query) || unique.has(clean(item.name))) continue;
    unique.set(clean(item.name),{id:item.id,name:item.name,category:item.category,cpu,query,mpn:item.mpn,base:item.estimatedPriceCents});
  }
  const all = [...unique.values()];
  if(input.mode === 'all') return all;
  const keys = input.mode === 'default' ? defaults : String(input.targets || '').split(/[,，;；\n]/).map(s=>s.trim()).filter(Boolean);
  if(!keys.length) throw problem('请输入完整目录名称或 CPU 型号');
  return [...new Set(keys.map(k=>{
    const found = all.filter(i=>[i.name,i.id,i.query,i.cpu].some(v=>v && clean(v)===clean(k)));
    if(found.length !== 1) throw problem('未能唯一匹配目录型号：'+k.slice(0,60));
    return found[0];
  }))];
}

export function matches(item, title, spec) {
  if(!title || !spec || /领券|购物车|下单|立即购买|立即支付|确认购买|提交订单|预订|预约|收藏|关注|支付|确定|兑换|订阅/.test(spec) || excluded.test(title+' '+spec) || /[\/／+]|或|随机|任选/.test(spec)) return false;
  if(item.cpu) {
    if(/水冷|散热器|主板|散热器支架|显卡|内存条|笔记本/.test(title+spec) || !/盒装|原盒|盒包/.test(spec)) return false;
    const codes = spec.toUpperCase().match(/(?<!\d)\d{3,5}[A-Z0-9]*(?:\s*PLUS)?/g) || [];
    return codes.length === 1 && clean(codes[0]) === clean(item.cpu) &&
      (clean(title).includes(clean(item.cpu)) || /处理器|CPU/i.test(title));
  }
  const mpn = clean(item.mpn);
  const exact = mpn.length >= 7 && /\d/.test(mpn) && /[A-Z]/.test(mpn) &&
    spec.toUpperCase().split(/[^A-Z0-9_-]+/).some(token=>clean(token)===mpn);
  return exact || clean(spec)===clean(item.name);
}

// These functions run in the shop page, with no access to Node or app storage.
export function inspectShop(clickSpec) {
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const gate = /^(?:login|passport|sec|verify)\./i.test(location.hostname) ||
    /安全验证|滑块验证|访问受限|访问过于频繁|请完成验证|验证码登录|扫码登录|请先登录|登录后查看|登录后再试|亲，请登录|亲,请登录|你好，请登录|你好,请登录|请拖动下方滑块|验证失败|访问验证|拖动滑块|验证后继续/.test(document.title+' '+(document.body?.innerText || '').slice(0,5000)) ||
    [...document.querySelectorAll('iframe[src*="login."], iframe[src*="captcha"], #nc_1_wrapper, #baxia-dialog-content')].some(visible);
  if(gate) return {gate:true};
  const jd=location.hostname.endsWith('.jd.com');
  if(jd && location.hostname!=='item.jd.com'){
    const links=[...document.querySelectorAll('a[href*="item.jd.com/"]')].filter(visible)
      .map(a=>({url:a.href.split('?')[0],title:(a.innerText || a.title || a.querySelector('img')?.alt || '').slice(0,180)}));
    for(const card of document.querySelectorAll('.gl-item[data-sku], [class*="goods"] [data-sku]')){
      if(visible(card) && /^\d{5,20}$/.test(card.dataset.sku)) links.push({url:'https://item.jd.com/'+card.dataset.sku+'.html',title:card.innerText.slice(0,180)});
    }
    return {links:links.slice(0,80)};
  }
  if(!jd && location.hostname !== 'detail.tmall.com') {
    const links = [...document.querySelectorAll('a[href*="detail.tmall.com/item.htm"]')].filter(visible)
      .slice(0,40).map(a=>({url:a.href.split('#')[0].split('?')[0]+'?id='+new URL(a.href).searchParams.get('id'),title:a.innerText.slice(0,180)}));
    return {links};
  }
  const jdOptions='#choose-attrs .item, [id^="choose-attr"] .item, [class*="skuAttr"] [data-sku], [class*="specItem"], [class*="attrItem"], [class*="skuItem"]';
  const nodes = [...document.querySelectorAll(jd ? jdOptions : '[data-vid], [class*="valueItem"], [class*="skuItem"], [class*="SkuItem"], [class*="skuValue"]')]
    .filter(e=>visible(e) && !e.closest('aside,footer,[class*="recommend" i]') && e.innerText?.trim() && e.innerText.length<120);
  // An option may contain another matching element for its text. Keep the outer option,
  // but never merge separate siblings bearing identical labels.
  const label = e=>e.innerText.trim().replace(/\s+/g,' ');
  const elements = nodes.filter(e=>!nodes.some(n=>n!==e && n.contains(e) && label(n)===label(e)));
  if(clickSpec) {
    const choices=elements.filter(e=>label(e)===clickSpec && !e.closest('a,button[type="submit"],form') &&
      !e.querySelector('a,button,input') && !/disabled|soldout/i.test(e.className) && e.getAttribute('aria-disabled')!=='true');
    if(choices.length!==1) return false;
    choices[0].click();
    return true;
  }
  const variants = elements.map(e=>({spec:e.innerText.trim().replace(/\s+/g,' '),
    selected:/selected|active|checked/i.test(e.className) || e.getAttribute('aria-checked')==='true' || e.getAttribute('aria-selected')==='true',
    disabled:/disabled|soldout/i.test(e.className) || e.getAttribute('aria-disabled')==='true'}));
  if(jd){
    const main=[...document.querySelectorAll('.sku-name, h1, [class*="skuName"], [class*="sku-name"]')].find(visible);
    const title=(main?.innerText||document.title).replace(/\s+/g,' ').trim();
    if(!variants.length && title && title.length<160 && !/优惠套餐|多规格|多款|可选|任选/.test(title))
      variants.push({spec:title,selected:true,disabled:false});
    const amounts=[];
    const prices=document.querySelectorAll('.summary-price .p-price, #jd-price, .p-price .price, [class*="priceWrap"] [class*="priceNum"], [class*="priceBox"] [class*="priceNum"], [class*="price-panel"] [class*="price"]');
    for(const el of prices){
      if(!visible(el)||el.closest('aside,footer,del,s,[class*="recommend" i],[class*="similar" i],a')) continue;
      const raw=el.innerText.normalize('NFKC').replace(/\s+/g,'').replace(/,/g,'');
      const match=raw.match(/^¥?(\d{1,6}(?:\.\d{1,2})?)元?$/);
      if(match && !/起|原价|定金|预售|划线价|分期|登录/.test(el.parentElement.innerText.slice(0,120))) amounts.push(Math.round(Number(match[1])*100));
    }
    return {amounts:[...new Set(amounts)],variants,sold:/已下架|该商品无货|暂不销售|此商品已售罄/.test(document.body.innerText.slice(0,2000))};
  }
  const amounts=[];
  const priceNodes=new Set(document.querySelectorAll('[class*="price" i]'));
  // The symbol and amount can be siblings in a block without a price class.
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let t=walker.nextNode();t;t=walker.nextNode()){
    if(!/^[\s￥¥]+[\d.,\s]*$/.test(t.data) || !/[￥¥]/.test(t.data)) continue;
    const symbol=t.parentElement;
    if(!visible(symbol) || symbol.closest('script,style,nav,header,a,button,[class*="cart" i],[class*="dialog" i]')) continue;
    for(let e=symbol,depth=0;e && depth<4;e=e.parentElement,depth++){
      if(e.innerText?.length>100) break;
      if([...e.querySelectorAll('span,b,strong,div')].some(n=>parseFloat(getComputedStyle(n).fontSize)>=22) || parseFloat(getComputedStyle(e).fontSize)>=22) priceNodes.add(e);
    }
  }
  for(const el of priceNodes) {
    if(!visible(el) || el.closest('del,s,aside,footer,[class*="recommend" i],[class*="related" i],[class*="original" i],[class*="oldPrice" i],[class*="linePrice" i],[class*="coupon" i],[class*="installment" i]')) continue;
    const raw=el.innerText?.normalize('NFKC').replace(/\s+/g,' ').trim();
    if(!raw || raw.length>90 || !/¥/.test(raw)) continue;
    if(el.querySelector('del,s') || getComputedStyle(el).textDecorationLine.includes('line-through')) continue;
    const context=el.parentElement?.innerText?.slice(0,180) || '';
    if(/优惠前|原价|划线价|定金|尾款|月供|起售|元?起(?:\s|$)|分期|推荐|登录查看|已下架|[¥￥]\s*[\d.]+\s*(?:元?起|至|[-~—])/.test(context)) continue;
    const match=raw.match(/^¥\s*(\d{1,6}(?:\.\d{1,2})?)\s*元?$/);
    if(match) amounts.push(Math.round(Number(match[1])*100));
  }
  return {amounts:[...new Set(amounts)],variants, sold:/已售罄|该商品已下架|当前规格无货|宝贝不存在/.test(document.body.innerText.slice(0,1800))};
}


export function verifiedQuote(item,page,onReject,platform='tmall') {
  const link = productLink(page.url);
  if(page.gate || page.sold || link?.platform!==platform || (platform==='tmall' && !link.url.includes('&skuId='))) return;
  if(!Array.isArray(page.parts)) return;
  const selected = page.variants?.filter(v=>v.selected) || [];
  if(selected.length!==1 || selected[0].disabled || !matches(item,page.title,selected[0].spec)) return;
  const prices = offers(page.parts);
  const listing = !prices.length && !page.parts.length && page.amounts?.length===1;
  if(listing && Number.isSafeInteger(page.amounts[0]) && page.amounts[0]>=100) prices.push({label:'商品页标价',cents:page.amounts[0]});
  if(prices.length!==1) return;
  const price = prices[0];
  const reason=reviewReason(price.cents,item.base);
  if(reason){ onReject?.(reason); return; }
  return {...link,...price,productId:item.id,spec:selected[0].spec,title:page.title,kind:listing?'listed-price':'displayed-offer',
    note:listing?'已核对 SKU，仅作标价参考，未确认优惠':'自动核对规格和商品链接，补贴及用券资格以结算为准'};
}

export function checkpointFile(mode,queue,platform='tmall') {
  const key=mode==='all' || mode==='default' ? mode :
    createHash('sha256').update(JSON.stringify(queue.map(i=>i.id))).digest('hex').slice(0,24);
  return platform+'-progress-'+key+'.json';
}
export function resumeResults(previous,queue,mode,items){
  if(previous?.mode!==mode || previous.total!==queue.length || previous.results.length>=queue.length ||
    !previous.results.every((r,i)=>r.id===queue[i].id)) return [];
  return reviewBatch(previous,items).results;
}

export async function runBatch({wc,store,controller,progress,input,platform='tmall'}) {
  if(!['jd','tmall'].includes(platform)) throw problem('不支持的平台');
  const jd=platform==='jd';
  const {signal}=controller;
  const wait=ms=>sleep(ms,undefined,{signal});
  const items=createCatalog().all();
  const queue=planBatch(items,input);
  if(!queue.length) throw problem('没有可查的目录型号');
  const rows=await store.read(jd?'jd-offers.json':'shop-offers.json',[]);
  const checkpoint=checkpointFile(input.mode,queue,platform);
  const latest=await store.read(platform+'-batch.json',null);
  if(latest?.results?.length) {
    await store.write(platform+'-batch-previous.json',latest);
    if(latest.mode==='all' && !await store.read(platform+'-progress-all.json',null))
      await store.write(platform+'-progress-all.json',latest);
  }
  const previous=await store.read(checkpoint,null) || latest;
  const results=resumeResults(previous,queue,input.mode,items);
  const known = new Map();
  const visited = new Set();
  const runCode=async code=>{
    signal.throwIfAborted();
    return wc.evaluateShop ? wc.evaluateShop(code) : wc.executeJavaScriptInIsolatedWorld(1001,[{code}]);
  };
  const inspect=async()=>{
    const raw=wc.getURL();
    if(/^https:\/\/(?:login|passport)\./i.test(raw)) throw problem('已进入登录页，请登录');
    if(/^https:\/\/(?:verify|sec)\./i.test(raw)) throw problem('平台要求安全验证');
    const page=await runCode('('+inspectShop.toString()+')()');
    if(page.gate) {
      await wait(1800);
      const check=await runCode('('+inspectShop.toString()+')()');
      if(check.gate) throw problem('检测到登录或验证提示，请检查页面');
      Object.assign(page,check,{gate:false});
    }
    if(page.variants && productLink(raw)?.platform===platform) Object.assign(page,await runCode('('+visibleOffer.toString()+')()'));
    if(wc.getURL()!==raw) return {};
    return {...page,url:raw};
  };
  let nextAccess=0;
  async function navigate(url,detail) {
    signal.throwIfAborted();
    if(detail && visited.has(url) && productLink(wc.getURL())?.url.split('&')[0]===url.split('&')[0]) return inspect();
    if(nextAccess>Date.now()) await wait(nextAccess-Date.now());
    await inspect();
    signal.throwIfAborted();
    nextAccess=Date.now()+12000;
    await Promise.race([wc.loadURL(url).catch(e=>{if(e.code!=='ERR_ABORTED') throw e;}),wait(24000).then(()=>{throw Error('timeout');})]);
    for(let i=0;i<10;i++){
      await wait(800);
      const page=await inspect();
      if(detail ? page.variants?.length : page.links?.length) return page;
    }
    return inspect();
  }
  const uniqueUrls = list=>[...new Set(list.map(u=>productLink(u)).filter(l=>l?.platform===platform).map(l=>l.url.split('&')[0]))];
  async function collect(item,show) {
    const pinned=rows.filter(r=>r.platform===platform && !reviewReason(r.cents,item.base) && (r.productId===item.id || matches(item,r.title,r.spec))).map(r=>r.url);
    const cached=Array.from(known).filter(([,p])=>p.variants.some(v=>matches(item,p.title,v.spec))).map(([url])=>url);
    const tried=new Set();
    let rejected='';
    let reason='未找到可核对的单件';
    for(let pass=0;pass<2;pass++){
      let urls=uniqueUrls([...pinned,...cached]);
      if(jd && item.id==='amd-ryzen-7-9700x') urls=uniqueUrls([...urls,'https://item.jd.com/product/P1v1mUNZZMMi7YHNd38fgQ.html']);
      if(pass===1){
        show(jd?'搜索京东':'搜索天猫');
        const list=await navigate(shopTarget(item.query,platform),false);
        urls=uniqueUrls((list.links||[]).filter(l=>!excluded.test(l.title) && (!item.cpu || !/主板|搭配/.test(l.title))).map(l=>l.url));
      }
      for(const url of urls.filter(u=>!tried.has(u)).slice(0,2)){
        tried.add(url);
        show('核对规格');
        await wait(1600);
        let p=await navigate(url,true);
        if(!p.variants || productLink(p.url)?.url.split('&')[0]!==url) continue;
        visited.add(url);
        known.set(url,p);

        const options=p.variants.filter(v=>!v.disabled && matches(item,p.title,v.spec));
        if(options.length!==1 || p.sold) {reason=p.sold?'商品已下架或缺货':options.length?'多个规格匹配，需人工核对':'未找到准确型号与规格（可见选项 '+p.variants.length+'）';continue;}
        const option=options[0];
        const before=productLink(p.url)?.url;
        if(!option.selected) {
          if(await runCode('('+inspectShop.toString()+')('+JSON.stringify(option.spec)+')')!==true) {reason='无法唯一选中规格'; continue;}
          await wait(2000);
        }
        const oldPrices=[...offers(p.parts),...(p.amounts||[]).map(cents=>({cents}))];
        let last;
        for(let i=0;i<5;i++){
          await wait(850);
          p=await inspect();
          const current=verifiedQuote(item,p,r=>{rejected=r;},platform);
          if(!current || ((!jd || option.selected) && current.url.split('&')[0]!==url) || current.spec!==option.spec || (!option.selected && (current.url===before || oldPrices.some(o=>o.cents===current.cents)))) {
            last=null;
            reason='未核实选中规格、SKU 或唯一优惠价';
            continue;
          }
          if(last && JSON.stringify(last)===JSON.stringify(current)) {
            signal.throwIfAborted();
            await saveOffer(store,{...current,observedAt:new Date().toISOString()});
            return {cents:current.cents,url:current.url,spec:current.spec,label:current.label,kind:current.kind};
          }
          last=current;
        }
      }
    }
    return {reason:rejected || reason};
  }
  let count=results.filter(r=>r.cents).length;
  let listed=results.filter(r=>r.cents && r.kind==='listed-price').length;
  for(const item of queue.slice(results.length)){
    const show=text=>progress('running',(results.length+1)+'/'+queue.length+' '+item.name+' · '+text);
    signal.throwIfAborted();
    let result;
    while(!result) {
      try {
        await inspect();
        result=await collect(item,show);
      } catch(e) {
        signal.throwIfAborted();
        if(e.publicMessage) {
          progress('paused',item.name+' · '+e.publicMessage);
          await new Promise((resolve,reject)=>{
            controller.resume=()=>{signal.removeEventListener('abort',abort);resolve();};
            function abort(){reject(signal.reason);}
            signal.addEventListener('abort',abort,{once:true});
          });
          controller.resume=null;
          show('重新核对');
        } else result={reason:'页面加载失败或已跳转'};
      }
    }
    if(result.cents) count++;
    if(result.kind==='listed-price') listed++;
    results.push({id:item.id,name:item.name,...result});
    const report={platform,at:new Date().toISOString(),mode:input.mode,total:queue.length,count,listed,discounted:count-listed,results};
    await store.write(checkpoint,report);
    await store.write(platform+'-batch.json',report);
    progress('running',results.length+'/'+queue.length+' '+item.name+' · '+(result.reason || result.label+' ¥'+(result.cents/100).toFixed(2)));
    if(results.length<queue.length) await wait(15000);
  }
  return '完成 · 标价 '+listed+' 件，优惠价 '+(count-listed)+' 件，跳过 '+(queue.length-count)+' 件，详见价格采集';
}
