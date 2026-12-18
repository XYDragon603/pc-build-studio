// 界面冒烟（2.3.0）：用无界面 Edge / Chrome 打开已构建的前端，逐页走一遍主要操作并检查结果。
// 隔离存储启动正式 API（只读目录数据），不碰用户的方案、草稿和价格记录。
// 用法：npm --prefix web run build 后执行 node scripts/smoke-ui.mjs [截图目录]
// 临时文件放在 mess/tmp（已忽略），结束时删除；可用 PC_SMOKE_TMP 指定其他目录，BROWSER 指定浏览器路径。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApiServer } from '../src/api.mjs';

const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
const TMP = resolve(process.env.PC_SMOKE_TMP ?? 'mess/tmp');
const PORT = 9400 + Math.floor(Math.random() * 400);
const BROWSERS = [process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
const browserPath = BROWSERS.find(p => existsSync(p));
if (!browserPath) { console.error('找不到 Edge / Chrome，可用 BROWSER 环境变量指定'); process.exit(2); }
if (!existsSync(resolve('web/dist/index.html'))) { console.error('缺少 web/dist，请先运行 npm --prefix web run build'); process.exit(2); }

await mkdir(TMP, { recursive: true });
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const dataDir = await mkdtemp(join(TMP, 'pc-smoke-ui-'));
const profile = await mkdtemp(join(TMP, 'edge-smoke-ui-'));
const server = createApiServer({ directory: dataDir, catalogDirectory: resolve('.runtime'), staticDir: resolve('web/dist') });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const pageErrors = [];
let ws;

async function cleanup() {
  try { ws?.close(); } catch {}
  try {
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    const bw = new WebSocket(webSocketDebuggerUrl);
    await new Promise((r, j) => { bw.addEventListener('open', r); bw.addEventListener('error', j); });
    bw.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    await sleep(2000);
  } catch { try { browser.kill(); } catch {} }
  server.close();
  // 浏览器配置每次约 150MB，用完即删
  for (const dir of [profile, dataDir]) for (let i = 0; i < 15; i++) { try { await rm(dir, { recursive: true, force: true }); break; } catch { await sleep(1000); } }
}
const hard = setTimeout(async () => { console.error('✗ 总超时（10 分钟）'); await cleanup(); process.exit(1); }, 600000);

let targets;
for (let i = 0; i < 75; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.some(t => t.type === 'page')) break; } catch {} await sleep(200); }
const page = targets?.find(t => t.type === 'page');
if (!page) { console.error('✗ 浏览器没有启动'); await cleanup(); process.exit(1); }
ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? m.params.exceptionDetails?.text);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(250); } return false; };
const click = text => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => !b.disabled && b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b; })()`);
const nav = label => js(`(() => { const b = [...document.querySelectorAll('.nx-nav button')].find(b => b.textContent.includes(${JSON.stringify(label)})); b?.click(); return !!b; })()`);
const shot = async name => {
  if (!SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  if (r.result?.data) await writeFile(join(SHOTS, name + '.png'), Buffer.from(r.result.data, 'base64'));
};
async function check(name, fn) {
  const t = Date.now();
  let error = null;
  try { error = await fn(); } catch (e) { error = e.message; }
  results.push({ name, passed: !error, error, ms: Date.now() - t });
  console.log(`${error ? '✗' : '✓'} ${name}${error ? ` — ${error}` : ''} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
}

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });

  await check('首页打开', async () => (await waitFor(`!!document.querySelector('#nx-budget')`, 60000)) ? null : '没有预算输入框');
  await check('生成三档方案', async () => {
    await click('生成方案');
    if (!(await waitFor(`document.querySelectorAll('.nx-plan-card, .nx-plan-row').length > 0`, 240000))) return '没有方案卡片';
    const n = await js(`document.querySelectorAll('.nx-plan-card, .nx-plan-row').length`);
    await shot('01-home');
    return n === 3 ? null : `方案数 ${n}`;
  });
  await check('方案详情页并返回', async () => {
    if (!(await click('查看详情'))) return '没有“查看详情”';
    if (!(await waitFor(`!!document.querySelector('.nx-detail .nx-detail-table tbody tr')`))) return '详情页没有配件清单';
    await shot('02-detail');
    await click('返回三档方案');
    return (await waitFor(`document.querySelectorAll('.nx-plan-card, .nx-plan-row').length === 3`)) ? null : '返回后方案不见了';
  });
  await check('选择方案进入配置编辑', async () => {
    await click('选择此方案');
    if (!(await waitFor(`!!document.querySelector('.nx-editor')`))) return '没有进入配置编辑';
    await click('关闭换件');
    if (!(await waitFor(`!!document.querySelector('.nx-build-inspector .nx-pill')`))) return '右侧没有兼容状态';
    const rows = await js(`[...document.querySelectorAll('.nx-build-table tbody .nx-row-body strong')].filter(s => s.textContent !== '选择配件').length`);
    await shot('03-editor');
    return rows >= 8 ? null : `只有 ${rows} 件配件`;
  });
  await check('配置编辑导出清单', async () => {
    await click('导出清单');
    return (await waitFor(`/清单已导出/.test(document.querySelector('.toast')?.textContent ?? '')`, 10000)) ? null : '没有导出提示';
  });
  await check('保存方案并在“我的方案”看到', async () => {
    await click('保存方案');
    if (!(await waitFor(`/已保存/.test(document.querySelector('.toast')?.textContent ?? '')`, 15000))) return '没有保存提示';
    await nav('我的方案');
    if (!(await waitFor(`document.querySelectorAll('.nx-saved-list li').length >= 1`))) return '列表为空';
    await shot('04-saved');
    await click('导出备份');
    return (await waitFor(`/已导出 1 份方案/.test(document.querySelector('.toast')?.textContent ?? '')`, 10000)) ? null : '方案备份没有导出';
  });
  await check('从配置编辑带到旧机升级并分析', async () => {
    await click('继续编辑');
    if (!(await waitFor(`!!document.querySelector('.nx-editor')`))) return '没有回到配置编辑';
    await click('当作原机升级');
    if (!(await waitFor(`!!document.querySelector('.nx-up-setup')`))) return '没有打开旧机升级';
    const missing = await js(`document.querySelector('.nx-up-missing')?.textContent ?? ''`);
    if (missing) return missing;
    await click('分析升级方案');
    if (!(await waitFor(`!!document.querySelector('.nx-up-advice, .nx-up-empty')`, 240000))) {
      return (await js(`document.querySelector('.nx-up-goals [role=alert]')?.textContent`)) ?? '没有升级建议';
    }
    await shot('05-upgrade');
    return null;
  });
  await check('配件库筛选与详情', async () => {
    await nav('配件库');
    if (!(await waitFor(`document.querySelectorAll('.nx-lib-table tbody tr').length > 0`))) return '列表为空';
    await js(`document.querySelector('.nx-lib-table tbody .nx-btn')?.click()`);
    if (!(await waitFor(`!!document.querySelector('dialog[open], [role=dialog]')`, 10000))) return '详情没有打开';
    await shot('06-library');
    await click('关闭');
    return null;
  });
  await check('价格与规格四个分页', async () => {
    await nav('价格与规格');
    if (!(await waitFor(`!!document.querySelector('.nx-prices')`))) return '页面没有打开';
    for (const tab of ['京东 / 天猫实付', '价格采集', '硬件维护', '个人报价']) {
      await js(`[...document.querySelectorAll('.nx-prices-tools button')].find(b => b.textContent === ${JSON.stringify(tab)})?.click()`);
      if (!(await waitFor(`document.querySelector('.nx-prices-tools [aria-pressed=true]')?.textContent === ${JSON.stringify(tab)} && document.querySelectorAll('.nx-prices .nx-panel').length > 0`, 10000))) return tab + ' 没有打开';
      await sleep(400);
    }
    await shot('07-prices');
    return null;
  });
  await check('页面没有脚本错误', async () => pageErrors.length ? pageErrors.slice(0, 3).join('；') : null);
} catch (e) {
  results.push({ name: '运行', passed: false, error: e.message });
  console.error('✗ 运行中断', e.message);
} finally {
  clearTimeout(hard);
  await cleanup();
}
const failed = results.filter(r => !r.passed).length;
console.log(`界面冒烟：${results.length - failed}/${results.length} 通过`);
process.exit(failed ? 1 : 0);
