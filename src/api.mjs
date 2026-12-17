import { upgradeOptions, upgradeMeasure } from './upgrade-options.mjs';
import { reviewBatch, reviewReason } from './shop-review.mjs';
import { offerScope } from './shop-price.mjs';
import { tracking, saveWatch } from './deal-tracking.mjs';
import { recentDeals, refreshDeals } from './public-deals.mjs';
import { priceCollection } from './price-collection.mjs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { ApiError, invalid } from './api-error.mjs';
import { BuildRepository, buildTemplate, calculateBuild, normalizeDraft, slotTypes } from './builds.mjs';
import { merchantUrl, parseTarget } from './normalization.mjs';
import { replayQuotes, searchQuotes } from './quotes.mjs';
import { BraveSearch } from './search.mjs';
import { LocalStore } from './store.mjs';
import { createCatalog } from './catalog.mjs';
import { PERIPHERAL_SLOTS, recommendPeripherals } from './peripherals.mjs';
import { JdUnion } from './jdunion.mjs';
import { SLOTS as RECOMMEND_SLOTS } from './recommend.mjs';
import { createPlanRunner } from './plan-runner.mjs';
import { normalizeSpecOverride } from './catalog-corrections.mjs';
import { validateWorkload, WORKLOAD_TASKS } from './workloads.mjs';
import { STRATEGIES } from './recommendation-strategy.mjs';
import { dataQualityReport } from './data-quality.mjs';
import { auditPrice, applyPriceMode, parseCsv, PriceStore, toCsv } from './prices.mjs';
import { readFile } from 'node:fs/promises';
import { APP_VERSION, COMPATIBILITY_VERSION, ENGINE_VERSION, BACKUP_FORMAT, catalogSnapshot, catalogSourceFiles, gitInfo, sourceStamp, webBuildInfo } from './version.mjs';
import { extname, join, normalize, sep } from 'node:path';

const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const bodyLimit = 64 * 1024;
const methods = 'GET, POST, PUT, DELETE, OPTIONS';
const buildPath = /^\/api\/v1\/builds\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const catalogPath = /^\/api\/v1\/catalog\/([a-z0-9-]{1,120})$/;
const pricePath = /^\/api\/v1\/prices\/([a-z0-9-]{8,64})$/;

/** 价格模式参数：estimate = 参考估算（默认），manual = 优先我的价格 */
function priceOptions({ priceMode = 'estimate', allowUsed = false }) {
  if (!['estimate', 'manual', 'paid'].includes(priceMode)) throw invalid('priceMode 只能是 estimate、manual 或 paid');
  if (typeof allowUsed !== 'boolean') throw invalid('allowUsed 必须为布尔值');
  return { mode: priceMode, allowUsed };
}

function localAddress(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && localHosts.has(url.hostname)
      && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
  } catch { return false; }
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(data));
}

async function readJson(request, maxBytes = bodyLimit) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', '请求必须使用 application/json');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new ApiError(413, 'BODY_TOO_LARGE', '请求体超过允许的大小');
    }
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw invalid('请求体不是有效的 JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('请求体必须为 JSON 对象');
  return data;
}

function quoteForClient(result) {
  const { title, category, model, capacityGB, priceCents, currency, observedAt, sku,
    status, autoEligible, reasonCodes, reasons, method, url } = result;
  return { title, category, model, capacityGB, priceCents, currency, observedAt, sku,
    status, autoEligible, reasonCodes, reasons, method, url: merchantUrl(url) };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2' };

/** 提供前端构建产物（web/dist）；找不到的路径回到 index.html。只允许读 staticDir 之内的文件 */
async function serveStatic(staticDir, pathname, response) {
  const safe = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  // 去掉结尾分隔符再比较，否则“dist/”会变成“dist\\”前缀，所有文件都回落成 index.html
  const root = normalize(staticDir).replace(/[\\/]+$/, '');
  let file = join(root, safe || 'index.html');
  if (!file.startsWith(root + sep)) file = join(root, 'index.html');
  let body;
  try { body = await readFile(file); }
  catch { file = join(root, 'index.html'); body = await readFile(file); }
  response.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable' });
  response.end(body);
}

/** 锁定的配件（硬约束）：{ CPU: { priceCents, specs, name? } … } */
function parseLocked(locked) {
  if (!locked || typeof locked !== 'object' || Array.isArray(locked)) throw invalid('locked 必须为对象');
  const lockedParts = {};
  for (const [slot, part] of Object.entries(locked)) {
    if (!RECOMMEND_SLOTS.includes(slot)) throw invalid('locked 只能包含标准槽位');
    if (!part || typeof part !== 'object' || (part.priceCents != null && !Number.isSafeInteger(part.priceCents))) throw invalid('locked 配件格式无效');
    if (part.name != null && (typeof part.name !== 'string' || part.name.length > 160)) throw invalid('locked 配件名称无效');
    lockedParts[slot] = { priceCents: part.priceCents ?? 0, specs: part.specs && typeof part.specs === 'object' ? part.specs : {}, name: part.name ?? '',
      ...(slot === 'GPU' && part.igpu === true ? { igpu: true } : {}) };
  }
  return lockedParts;
}

/** 自动配置只用较可靠的价格：系列起价、同类粗估、疑似旧价不参与；服务器 / 工作站 CPU 也不选 */
const forPlans = item => item.market === 'cn' && !item.possiblyStale && !item.workstation
  && item.estimateBasis !== 'series-low' && item.estimateBasis !== 'class-median';

export function createApiServer({ directory, catalogDirectory = directory, staticDir = null,
  provider = new BraveSearch(), inspect, readPricePage, jdUnion = new JdUnion({ directory }), onError = console.error, planWorker = true } = {}) {
  // 方案计算放在工作线程，计算期间其他请求（换件列表、草稿、保存）照常响应
  const planRunner = createPlanRunner({ inline: !planWorker });
  const store = new LocalStore(directory);
  const builds = new BuildRepository(store);
  const collection = priceCollection(catalogDirectory, readPricePage);
  // 2.2.5：目录数据源（ZOL / BuildCores 目录、补丁覆盖层、修正文件等）变化后自动重新构建目录，不需要重启程序；
  // 快照 ID 按文件内容计算（与修改时间无关），随推荐结果、健康检查和备份元数据一起返回。
  const sources = catalogSourceFiles(catalogDirectory === null ? null : catalogDirectory ?? '.runtime');
  let catalog = createCatalog(catalogDirectory);
  let catalogStamp = sourceStamp(sources);
  let catalogLoadedAt = new Date().toISOString();
  let catalogReloads = 0;
  let snapshotCache = null;
  const startedAt = new Date().toISOString();
  const git = gitInfo();
  const prices = new PriceStore(store);
  let knownIds = null;
  const refreshCatalog = () => {
    const stamp = sourceStamp(sources);
    if (stamp === catalogStamp) return;
    catalog = createCatalog(catalogDirectory);
    catalogStamp = stamp; catalogLoadedAt = new Date().toISOString(); catalogReloads++; knownIds = null; snapshotCache = null;
  };
  const snapshot = () => (snapshotCache ??= catalogSnapshot(sources));
  const runtimeInfo = () => ({ appVersion: APP_VERSION, engineVersion: ENGINE_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, backupFormat: BACKUP_FORMAT,
    git, startedAt, node: process.version, cwd: process.cwd(),
    storeDirectory: store.directory, catalogDirectory: catalogDirectory === null ? null : catalogDirectory ?? '.runtime',
    catalog: { snapshotId: snapshot().snapshotId, loadedAt: catalogLoadedAt, reloads: catalogReloads, itemCount: catalog.all().length, files: snapshot().files, patches: snapshot().patches },
    web: webBuildInfo(staticDir) });
  const catalogIds = () => (knownIds ??= new Set(catalog.all().map(item => item.id)));
  /** 按价格模式取自动配置用的配件（先套用户价格，再筛可靠价格） */
  const planItems = async options => applyPriceMode(catalog.all(), options.mode !== 'estimate' ? await prices.list() : [], options).filter(forPlans);
  let liveRequests = 0;

  const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (request, response) => {
    try {
      if (!localAddress('http://' + request.headers.host)) {
        throw new ApiError(403, 'HOST_NOT_ALLOWED', '请使用本机地址访问');
      }
      const origin = request.headers.origin;
      if (origin && !localAddress(origin)) throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', '仅接受本地前端请求');
      if (origin) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
      }
      if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw invalid('请求路径无效');
      const url = new URL(request.url, 'http://localhost');
      const { pathname } = url;
      if (pathname.startsWith('/api/')) refreshCatalog();
      const method = request.method;
      const singleBuild = buildPath.exec(pathname);
      const singleProduct = catalogPath.exec(pathname);
      const specProduct = /^\/api\/v1\/catalog\/([a-z0-9-]{1,120})\/specs$/.exec(pathname);
      const shopPlatform = url.searchParams.get('platform') === 'jd' ? 'jd' : 'tmall';
      if (pathname === '/api/v1/shop-batch' && method === 'GET') return json(response, 200, reviewBatch(await store.read(shopPlatform+'-batch.json', {results:[],count:0,total:0}),catalog.all()));
      if (pathname === '/api/v1/shop-offers' && method === 'GET') {
        const bases = new Map(catalog.all().map(i => [i.id,i.estimatedPriceCents]));
        const rows = (await store.read(shopPlatform==='jd'?'jd-offers.json':'shop-offers.json', [])).filter(r => r.platform === shopPlatform);
        return json(response, 200, rows.map(r => ({ ...r, scope: r.productId ?
          (reviewReason(r.cents,bases.get(r.productId)) || '自动匹配单件') : offerScope(r) })));
      }
      if (pathname === '/api/v1/deals' && method === 'GET') return json(response, 200, await tracking(store, await recentDeals(store), catalog.all()));
      if (pathname === '/api/v1/deals/watch' && method === 'POST') {
        const input = await readJson(request);
        return json(response, 200, await saveWatch(store, await recentDeals(store), catalog.all(), input));
      }
      if (pathname === '/api/v1/deals' && method === 'POST') {
        await readJson(request);
        return json(response, 200, await tracking(store, await refreshDeals(store, { pages: 2 }), catalog.all()));
      }
      if (pathname === '/api/v1/catalog/maintenance' && method === 'GET') {
        const category = url.searchParams.get('category');
        const field = url.searchParams.get('field');
        if (!field || !/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(field)) throw invalid('请选择规格字段');
        const { overrides } = await store.read('spec-overrides.json', { overrides: {} });
        const items = catalog.all().filter(i => i.category === category && i.market === 'cn');
        const missing = items.filter(i => i.specs[field] == null);
        const revised = items.filter(i => overrides[i.id]).sort((a, b) => overrides[b.id].updatedAt.localeCompare(overrides[a.id].updatedAt));
        const rows = url.searchParams.get('mode') === 'revised' ? revised : missing;
        const offset = Number(url.searchParams.get('offset') ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw invalid('无效的分页位置');
        return json(response, 200, { total: items.length, missing: missing.length, revised: revised.length,
          items: rows.slice(offset, offset + 8).map(i => ({ id: i.id, name: i.name, updatedAt: overrides[i.id]?.updatedAt ?? null })) });
      }
      if (pathname === '/api/v1/catalog/collection' && method === 'GET') {
        return json(response, 200, { history: catalogDirectory === null ? [] : await collection.history() });
      }
      if (pathname === '/api/v1/catalog/collection' && method === 'POST') {
        if (catalogDirectory === null || new LocalStore(catalogDirectory).directory !== store.directory) throw invalid('隔离目录不允许采集写入');
        const input = await readJson(request);
        if (input.action === 'preview') return json(response, 200, await collection.preview(input));
        if (!['apply', 'undo'].includes(input.action)) throw invalid('未知采集操作');
        const batch = await collection[input.action](input);
        refreshCatalog();
        return json(response, 200, batch);
      }
      if (specProduct && method === 'GET') {
        const id = specProduct[1];
        const item = catalog.get(id);
        const data = await store.read('spec-overrides.json', { overrides: {} });
        const current = data.overrides[id] ?? null;
        return json(response, 200, { item, current, previous: data.history?.[id]?.at(-1) ?? null });
      }
      if (specProduct && (method === 'PUT' || method === 'DELETE')) {
        catalog.get(specProduct[1]);
        let record;
        const input = method === 'PUT' ? await readJson(request) : null;
        const expected = input ? input.expected : url.searchParams.get('expected') ?? undefined;
        if (method === 'PUT') {
          try { record = normalizeSpecOverride(input); } catch (error) { throw invalid(error.message); }
        }
        const updatedOverrides = await store.withLock('spec-overrides.lock', async () => {
          const current = await store.read('spec-overrides.json', { overrides: {} });
          const id = specProduct[1];
          current.history ??= {};
          const history = current.history[id] ?? [];
          const previous = current.overrides[id];
          if (expected !== undefined && expected !== (previous?.updatedAt ?? '')) {
            throw new ApiError(409, 'SPEC_CHANGED', '已有其他修正，请重新选择配件后再操作');
          }
          if (record) {
            current.history[id] = [...history, previous ?? null].slice(-12);
            const fieldSources = previous?.fieldSources ? { ...previous.fieldSources } : Object.fromEntries(Object.keys(previous?.specs ?? {})
              .map(field => [field, { sourceUrl: previous.sourceUrl, updatedAt: previous.updatedAt }]));
            for (const field of Object.keys(record.specs)) fieldSources[field] = { sourceUrl: record.sourceUrl, ...(record.measurement ? { measurement: record.measurement } : {}), updatedAt: record.updatedAt };
            current.overrides[id] = { ...record, specs: { ...previous?.specs, ...record.specs }, fieldSources };
          } else {
            if (!previous && !history.length) throw new ApiError(404, 'NO_SPEC_OVERRIDE', '没有可回滚的规格修正');
            const prior = history.pop();
            current.history[id] = history;
            if (prior) current.overrides[id] = prior;
            else delete current.overrides[id];
          }
          if (record) {
            const effective = createCatalog(catalogDirectory, current.overrides).get(id);
            for (const [key, value] of Object.entries(record.specs)) {
              if (JSON.stringify(effective.specs[key]) !== JSON.stringify(value)) throw invalid('字段 ' + key + ' 与生效补丁或平台限制冲突，未保存');
            }
          }
          await store.write('spec-overrides.json', current);
          return current.overrides;
        });
        catalog = createCatalog(catalogDirectory, updatedOverrides);
        catalogReloads++; catalogStamp = sourceStamp(sources); catalogLoadedAt = new Date().toISOString(); knownIds = null; snapshotCache = null;
        return json(response, 200, catalog.get(specProduct[1]));
      }
      if (pathname === '/api/v1/catalog/quality-report' && method === 'GET') return json(response, 200, dataQualityReport(applyPriceMode(catalog.all(), await prices.list(), { mode: 'manual' })));
      if (pathname === '/api/v1/performance/scenarios' && method === 'GET') {
        return json(response, 200, { cohorts: catalog.performanceSources.scenarioCohorts });
      }

      if (method === 'OPTIONS' && pathname.startsWith('/api/v1/')) {
        response.writeHead(204, { 'Access-Control-Allow-Methods': methods, 'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '600' }).end();
        return;
      }
      if (pathname === '/api/v1/health' && method === 'GET') {
        const liveConfigured = Boolean(provider.apiKey?.trim());
        return json(response, 200, { status: 'ok', apiVersion: 'v1', currency: 'CNY',
          quotes: { liveConfigured, modes: ['replay', 'live'], categories: ['CPU', 'GPU'], jdUnionConfigured: jdUnion.configured }, runtime: runtimeInfo() });
      }
      if (pathname === '/api/v1/slot-types' && method === 'GET') return json(response, 200, { items: slotTypes });
      if (pathname === '/api/v1/catalog' && method === 'GET') {
        const result = catalog.list(url.searchParams);
        if (!['manual','paid'].includes(url.searchParams.get('priceMode'))) return json(response, 200, result);
        const options = priceOptions({ priceMode: url.searchParams.get('priceMode'), allowUsed: url.searchParams.get('allowUsed') === 'true' });
        return json(response, 200, { ...result, items: applyPriceMode(result.items, await prices.list(), options) });
      }
      // 价格记录（与规格分开存放）：列表、新增、删除、导入、导出
      if (pathname === '/api/v1/prices' && method === 'GET') {
        const records = await prices.list();
        const id = url.searchParams.get('componentId');
        const selected = id ? records.filter(r => r.componentId === id) : records;
        const byId = new Map(catalog.all().map(item => [item.id, item]));
        return json(response, 200, { records: selected.map(r => {
          const { evidence, stale } = auditPrice(byId.get(r.componentId), r);
          return { ...r, audit: { level: evidence.level, stale, notes: evidence.notes } };
        }) });
      }
      if (pathname === '/api/v1/prices' && method === 'POST') {
        const input = await readJson(request);
        if (!catalogIds().has(String(input.componentId ?? ''))) throw invalid('配件库里没有这个配件');
        return json(response, 201, await prices.add(input));
      }
      if (pathname === '/api/v1/prices/export' && method === 'GET') {
        const records = await prices.list();
        if (url.searchParams.get('format') === 'csv') {
          response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': 'attachment; filename="prices.csv"' });
          response.end('﻿' + toCsv(records));
          return;
        }
        return json(response, 200, { version: 1, exportedAt: new Date().toISOString(), records });
      }
      if (pathname === '/api/v1/prices/import' && method === 'POST') {
        const { format, content } = await readJson(request, 4 * 1024 ** 2);
        if (typeof content !== 'string' || !content.trim()) throw invalid('content 不能为空');
        let rows;
        if (format === 'csv') rows = parseCsv(content);
        else if (format === 'json') {
          let data;
          try { data = JSON.parse(content); } catch { throw invalid('JSON 格式无效'); }
          rows = Array.isArray(data) ? data : data?.records;
          if (!Array.isArray(rows)) throw invalid('JSON 需为记录数组，或带 records 数组的对象');
        } else throw invalid('format 只能是 csv 或 json');
        if (rows.length > 5000) throw invalid('一次最多导入 5000 条');
        return json(response, 200, await prices.importRecords(rows, catalogIds()));
      }
      const singlePrice = pricePath.exec(pathname);
      if (singlePrice && method === 'DELETE') {
        if (!(await prices.remove(singlePrice[1]))) throw new ApiError(404, 'PRICE_NOT_FOUND', '没有这条价格记录');
        response.writeHead(204).end();
        return;
      }
      if (pathname === '/api/v1/catalog/discovery' && method === 'GET') {
        const summary = catalogDirectory === null ? null : await new LocalStore(catalogDirectory).read('zol-discovery.json', null);
        return json(response, 200, summary);
      }
      if (pathname === '/api/v1/catalog/suggest' && method === 'GET') return json(response, 200, catalog.suggest(url.searchParams));
      if (singleProduct && method === 'GET') return json(response, 200, catalog.get(singleProduct[1]));
      if (pathname === '/api/v1/templates/demo' && method === 'GET') return json(response, 200, calculateBuild(buildTemplate('demo')));
      if (pathname === '/api/v1/draft' && method === 'GET') return json(response, 200, { draft: await store.read('draft.json', null) });
      if (pathname === '/api/v1/draft' && method === 'PUT') {
        const draft = normalizeDraft(await readJson(request));
        await store.withLock('draft.lock', () => store.write('draft.json', draft));
        response.writeHead(204).end();
        return;
      }
      if (pathname === '/api/v1/builds/backup' && method === 'GET') return json(response, 200, await builds.backup({ catalogSnapshotId: snapshot().snapshotId }));
      if (pathname === '/api/v1/builds/backup' && method === 'POST') {
        return json(response, 200, await builds.restore(await readJson(request, 16 * 1024 ** 2)));
      }
      if (pathname === '/api/v1/builds' && method === 'GET') return json(response, 200, { items: await builds.list() });
      if (pathname === '/api/v1/builds' && method === 'POST') {
        const build = await builds.create(await readJson(request));
        response.setHeader('Location', '/api/v1/builds/' + build.id);
        return json(response, 201, build);
      }
      if (singleBuild && method === 'GET') return json(response, 200, await builds.get(singleBuild[1]));
      if (singleBuild && method === 'PUT') return json(response, 200, await builds.replace(singleBuild[1], await readJson(request)));
      if (singleBuild && method === 'DELETE') {
        const { version } = await readJson(request);
        await builds.remove(singleBuild[1], version);
        response.writeHead(204).end();
        return;
      }
      if (pathname === '/api/v1/upgrades' && method === 'POST') {
        const input = await readJson(request);
        const all = catalog.all();
        const result = upgradeOptions(all, input);
        if (input.compareNew === true) {
          const group = catalog.performanceSources.scenarioCohorts.find(g => g.id === input.benchmarkId && g.unit === 'fps-average');
          const task = group?.task ?? (input.metric === 'blender' ? 'blender' : undefined);
          const scenario = Object.keys(WORKLOAD_TASKS).find(k => WORKLOAD_TASKS[k].includes(task))
            ?? (['1080p','2k','4k'].includes(input.scenario) ? input.scenario : '2k');
          result.historical = Boolean(group?.historical);
          try {
            const params = {
              budgetCents: input.budgetCents, exactBudget: true, scenarios: [scenario], tierRatios: { balanced: 1 }, maxOverPercent: 0,
              workload: { task, benchmarkId: group?.id },
            };
            // 新机不复用旧件，改变原机或锁定状态时仅重算升级路径。
            const key = JSON.stringify(['rebuild', catalogReloads, params]);
            const { plans: [plan] } = await planRunner.run(all.filter(forPlans), params, { key, itemsKey: `rebuild|${catalogReloads}` });
            const build = plan?.picks.length ? plan : plan?.alternative;
            if (build?.picks.length) {
              const measure = upgradeMeasure(input);
              result.rebuild = {
                scenario, totalCents: build.totalCents, stockCooler: build.stockCooler,
                blocked: Boolean(build.assessment?.blockingChecks?.length),
                pending: !build.assessment || build.assessment.needsConfirmation ||
                  build.assessment.requirements !== 'met' || build.assessment.budget === 'pending_accessory_price',
                scores: { p1Fps: measure('p1Fps', build.picks.find(p => p.slot === 'GPU')?.item),
                  ...Object.fromEntries(build.picks.filter(p => ['CPU','GPU','RAM','SSD'].includes(p.slot))
                  .map(p => [p.slot, measure(p.slot, p.item)])) },
                picks: build.picks.map(({slot,item}) => ({slot, name: item.name, priceCents: item.estimatedPriceCents})),
              };
            }
          } catch (error) {
            console.warn('新机对照生成失败', error.message);
            result.messages.push('新机对照暂不可用，仍可比较升级方案。');
          }
        }
        return json(response, 200, result);
      }
      if (pathname === '/api/v1/plans' && method === 'POST') {
        const { budgetCents, scenarios = [], peripherals = [], maxOverPercent = null, locked = {}, priceMode, allowUsed, allowModified = false, strategy = 'balanced', workload: workloadInput = {}, accessoryPricing: accessoryInput = {} } = await readJson(request);
        if (typeof allowModified !== 'boolean') throw invalid('allowModified 必须为布尔值');
        // 2.2.2：用户确认的附件单价 / 锁定机箱预装风扇数，改动后完整总价与预算重新计算
        if (!accessoryInput || typeof accessoryInput !== 'object' || Array.isArray(accessoryInput)) throw invalid('accessoryPricing 必须是对象');
        const accessoryPricing = {};
        for (const [k, max] of [['fanUnitCents', 100000], ['includedFans', 12]]) if (accessoryInput[k] != null) {
          if (!Number.isSafeInteger(accessoryInput[k]) || accessoryInput[k] < 0 || accessoryInput[k] > max) throw invalid(`accessoryPricing.${k} 无效`);
          accessoryPricing[k] = accessoryInput[k];
        }
        if (!STRATEGIES.includes(strategy)) throw invalid('strategy 只能是 value、balanced 或 performance');
        const options = priceOptions({ priceMode, allowUsed });
        if (!Number.isSafeInteger(budgetCents) || budgetCents < 100000 || budgetCents > 100000000) throw invalid('budgetCents 需为 1000–1000000 元之间的整数分');
        if (!Array.isArray(scenarios) || scenarios.length > 8 || !scenarios.every(s => typeof s === 'string' && s.length <= 32)) throw invalid('scenarios 格式无效');
        if (!Array.isArray(peripherals) || !peripherals.every(slot => PERIPHERAL_SLOTS.includes(slot))) throw invalid('peripherals 只能包含 MONITOR、KEYBOARD、MOUSE');
        // null = 不限；0 = 严格预算；1–50 = 允许超出的百分比
        if (maxOverPercent !== null && (!Number.isInteger(maxOverPercent) || maxOverPercent < 0 || maxOverPercent > 50)) throw invalid('maxOverPercent 需为 0–50 的整数或 null');
        const records = options.mode !== 'estimate' ? await prices.list() : [];
        const pricedCatalog = applyPriceMode(catalog.all(), records, options);
        const items = pricedCatalog.filter(forPlans);
        let workload;
        try { workload = validateWorkload(workloadInput, scenarios.find(s => s !== 'quiet') ?? 'office'); } catch (error) { throw invalid(error.message); }
        const params = { budgetCents, scenarios, maxOverPercent, locked: parseLocked(locked), workload, peripherals, strategy, allowUsed: options.allowUsed, allowModified, accessoryPricing };
        const runtime = { appVersion: APP_VERSION, engineVersion: ENGINE_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, catalogSnapshotId: snapshot().snapshotId, catalogLoadedAt, gitCommit: git?.commit ?? null };
        // 目录重载、价格记录变化和跨越有效期均使缓存失效。
        const key = createHash('sha256').update(JSON.stringify([
          catalogReloads, options, params, records, items.filter(i => i.priceStale).map(i => i.id),
        ])).digest('hex');
        // 配件版本与方案参数无关：换预算或场景时线程复用已载入的配件。
        const itemsKey = createHash('sha256').update(JSON.stringify([
          'plans', catalogReloads, options, records, items.filter(i => i.priceStale).map(i => i.id),
        ])).digest('hex');
        const controller = new AbortController();
        const cancel = () => controller.abort();
        response.once('close', cancel);
        if (response.destroyed) cancel();
        const { plans, meta } = await planRunner.run(items, params, { key, itemsKey, signal: controller.signal })
          .finally(() => response.off('close', cancel));
        // 2.2.5：排除清单覆盖全部类别的可疑价格（原来只列 CPU / 显卡）；价格来源与规格来源分开列出
        meta.catalogFilter = { initialCount: pricedCatalog.length, eligibleCount: items.length, reasons: { globalMarket: pricedCatalog.filter(i => i.market !== 'cn').length, suspectPrice: pricedCatalog.filter(i => i.possiblyStale).length, workstation: pricedCatalog.filter(i => i.workstation).length, broadEstimate: pricedCatalog.filter(i => ['class-median', 'series-low'].includes(i.estimateBasis)).length },
          excluded: pricedCatalog.filter(i => i.market === 'cn' && !forPlans(i) && (['CPU', 'GPU'].includes(i.category) || i.possiblyStale)).map(i => ({ id: i.id, name: i.name, category: i.category, priceCents: i.estimatedPriceCents ?? null, priceSourceUrl: i.priceEvidence?.priceSourceUrl ?? null, specSourceUrl: i.sourceUrl ?? null, priceEvidenceLevel: i.priceEvidence?.level ?? null, anomaly: i.priceAnomaly ?? null, reason: i.possiblyStale ? 'suspect-price' : i.workstation ? 'workstation' : 'broad-estimate' })) };
        meta.runtime = runtime;
        for (const plan of plans) if (plan.diagnostics) Object.assign(plan.diagnostics, { appVersion: APP_VERSION, engineVersion: ENGINE_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, catalogSnapshotId: meta.runtime.catalogSnapshotId });
        const priceMeta = { mode: options.mode, allowUsed: options.allowUsed, userPriced: items.filter(item => item.priceSource === 'user').length };
        return json(response, 200, { plans, priceMeta, meta });
      }
      // data/images/ 下的本地商品图（data/part-images.json 引用）
      const imageMatch = /^\/api\/v1\/images\/([\w.-]+\.(?:jpe?g|png|webp|gif))$/i.exec(pathname);
      if (imageMatch && method === 'GET') {
        const file = new URL(`../data/images/${imageMatch[1]}`, import.meta.url);
        let body;
        try { body = await readFile(file); } catch { throw new ApiError(404, 'IMAGE_NOT_FOUND', '没有这张图片'); }
        const ext = extname(imageMatch[1]).toLowerCase();
        response.writeHead(200, { 'Content-Type': { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[ext],
          'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        response.end(body);
        return;
      }
      if (staticDir && method === 'GET' && !pathname.startsWith('/api/')) {
        await serveStatic(staticDir, pathname, response);
        return;
      }
      if (pathname === '/api/v1/recommend' && method === 'POST') {
        const { budgetCents, scenarios = [], locked = {} } = await readJson(request);
        if (!Number.isSafeInteger(budgetCents) || budgetCents < 100000 || budgetCents > 100000000) throw invalid('budgetCents 需为 1000–1000000 元之间的整数分');
        if (!Array.isArray(scenarios) || scenarios.length > 8 || !scenarios.every(s => typeof s === 'string' && s.length <= 32)) throw invalid('scenarios 格式无效');
        const result = await planRunner.run(await planItems({ mode: 'manual' }), { budgetCents, scenarios, locked: parseLocked(locked), tierRatios: { balanced: 1 } });
        return json(response, 200, { ...result.plans[0], searchMeta: result.meta });
      }
      if (pathname === '/api/v1/quotes/jd' && method === 'POST') {
        const { skuIds } = await readJson(request);
        return json(response, 200, await jdUnion.lookup(skuIds));
      }
      if (pathname === '/api/v1/quotes/search' && method === 'POST') {
        const { category, query, mode = 'replay' } = await readJson(request);
        if (!['replay', 'live'].includes(mode)) throw invalid('mode 必须为 replay 或 live');
        let target;
        try { target = parseTarget(category, query); }
        catch (error) { throw invalid(error.message); }
        let report;
        if (mode === 'replay') report = await replayQuotes(target);
        else {
          if (liveRequests >= 2) throw new ApiError(429, 'SEARCH_BUSY', '已有查价任务正在处理，请稍后重试');
          liveRequests++;
          try { report = await searchQuotes(target, provider, inspect); }
          finally { liveRequests--; }
        }
        return json(response, 200, { ...report, target, results: report.results.map(quoteForClient) });
      }

      const allowed = singleBuild ? 'GET, PUT, DELETE' : pricePath.test(pathname) ? 'DELETE' : singleProduct && pathname !== '/api/v1/catalog/suggest' ? 'GET' : {
        '/api/v1/builds': 'GET, POST', '/api/v1/quotes/search': 'POST', '/api/v1/quotes/jd': 'POST', '/api/v1/recommend': 'POST', '/api/v1/plans': 'POST',
        '/api/v1/draft': 'GET, PUT', '/api/v1/builds/backup': 'GET, POST',
        '/api/v1/catalog': 'GET', '/api/v1/catalog/suggest': 'GET',
        '/api/v1/prices': 'GET, POST', '/api/v1/prices/export': 'GET', '/api/v1/prices/import': 'POST',
        '/api/v1/health': 'GET', '/api/v1/slot-types': 'GET', '/api/v1/templates/demo': 'GET',
      }[pathname];
      if (typeof allowed === 'string') {
        response.setHeader('Allow', allowed + ', OPTIONS');
        throw new ApiError(405, 'METHOD_NOT_ALLOWED', '此接口不支持该请求方法');
      }
      throw new ApiError(404, 'NOT_FOUND', '没有找到该接口');
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (error instanceof ApiError) return json(response, error.status, { error: { code: error.code, message: error.message } });
      onError(error);
      return json(response, 500, { error: { code: 'INTERNAL_ERROR', message: '服务处理请求失败' } });
    }
  });
  server.on('close', () => { planRunner.close(); });
  return server;
}
