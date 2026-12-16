const el = id => document.getElementById(id);
if(new URLSearchParams(location.search).get('platform')==='jd'){
  document.title='装机工作台 · Chrome 京东查价';
  el('tmall').textContent='京东首页';
  el('url').placeholder='配件型号（如 9700X 盒装）或京东商品链接';
  el('msg').textContent='请在专用 Chrome 窗口登录京东。采集时保持窗口打开，关闭控制面板会一并关闭查价浏览器。';
}
const say = s => { el('msg').textContent = s; el('msg').title = s; };
function reset() {
  el('found').replaceChildren(new Option('未读取',''));
  el('spec').value = el('note').value = '';
}
window.shop.listen(({ host, product }) => {
  el('site').textContent = '当前域名  ' + host + (product ? ' · 商品详情页' : ' · 非商品页，暂停读取');
  reset();
});
for (const action of ['clear','tmall','open','refresh','retry','read','save']) el(action).onclick = async () => {
  if(action==='clear' && !confirm('清除查价专用 Chrome 的 Cookie 并退出登录？报价和进度将保留。')) return;
  const button = el(action);
  button.disabled = true;
  try {
    if (action !== 'save') reset();
    const data = await window.shop.send(action, { url: el('url').value, spec: el('spec').value, note: el('note').value, index: el('found').value });
    if (data.offers) {
      el('found').replaceChildren(new Option('请选择核对后的价格',''), ...data.offers.map((o,i) => new Option(o.label + ' ¥' + (o.cents/100).toFixed(2),String(i))));
    }
    if (action === 'open') el('url').value = '';
    if (data.saved) reset();
    say(data.message);
  } catch { say('操作失败，请重新打开商品页。'); }
  finally { button.disabled = false; }
};

el('mode').onchange = () => { el('targets').hidden = el('mode').value !== 'custom'; };
function progress({status, text}) {
  const busy = status === 'running' || status === 'paused';
  for (const id of ['clear','batch','targets','mode','tmall','open','retry','refresh','read','save']) el(id).disabled = busy;
  el('resume').hidden = status !== 'paused';
  el('stop').hidden = !busy;
  el('progress').textContent = el('progress').title = text;
  if (status === 'paused') say('请在专用 Chrome 窗口完成登录或验证，再点「验证后继续」。');
}
window.shop.progress(progress);
window.shop.send('checkpoint').then(b=>{
  if(!b || el('batch').disabled) return;
  el('mode').value='all';
  progress({status:'done',text:'全目录已处理 '+b.done+'/'+b.total+'，点击一键更新继续'});
});
for (const type of ['batch','resume','stop']) el(type).onclick = async () => {
  if(type === 'batch') {
    if(el('mode').value === 'all' && !confirm('全目录将接续未完成的进度，访问间隔至少 12 秒。可随时停止，是否继续？')) return;
    reset();
    progress({status:'running',text:'准备目录…'});
  }
  try { await window.shop.send(type,{mode:el('mode').value, targets:el('targets').value}); }
  catch { progress({status:'done',text:'启动失败，请重试'}); }
};
