// 2.2.5 集成审核证据：data-quality.json、price-audit.json、candidate-search-traces.json、regression-results.json。
// 用法：node scripts/review-evidence.mjs <集成前覆盖层.json> <配置测试目录> <批量测试目录> <日志目录> <输出目录>
// 只读运行目录与测试输出，不写覆盖层。
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createCatalog } from '../src/catalog.mjs';
import { APP_VERSION, COMPATIBILITY_VERSION, ENGINE_VERSION, gitInfo } from '../src/version.mjs';

const [overlayBefore, configDir, batchDir, logDir, outDir] = process.argv.slice(2);
const before = createCatalog('.runtime', undefined, { patchOverlay: overlayBefore }).all();
const after = createCatalog('.runtime').all();
const forPlans = i => i.market === 'cn' && !i.possiblyStale && !i.workstation && i.estimateBasis !== 'series-low' && i.estimateBasis !== 'class-median';
const FIELDS = {
  PSU: ['connectorPowerRating', 'independentPcieCables', 'pcie8pinConnectors', 'native12v2x6', 'native12vhpwr', 'psuLengthMm', 'rail12vAmps'],
  MOTHERBOARD: ['m2Links', 'fanHeaders', 'memoryMaxMTs', 'memoryMaxMTsBasis', 'memoryOcMaxMTs', 'memoryQvl', 'biosFlashback'],
  CASE: ['maxPsuLengthMm', 'includedFans', 'frontIntake', 'gpuCableClearanceMm', 'maxGpuHeightMm', 'thermalTests', 'supportedBoardFormats', 'expansionSlots'],
  CPU: ['maxPowerWatts', 'basePowerWatts', 'cpuMemoryByModules'],
  GPU: ['boardPowerWatts', 'powerConnectorPosition', 'heightMm'],
};
const coverage = items => Object.fromEntries(Object.entries(FIELDS).map(([cat, fields]) => {
  const pool = items.filter(i => i.category === cat && forPlans(i));
  return [cat, { recommendablePool: pool.length, fields: Object.fromEntries(fields.map(f => [f, pool.filter(i => i.specs?.[f] != null).length])) }];
}));
const levels = items => items.filter(i => i.market === 'cn').reduce((m, i) => ({ ...m, [i.priceEvidence?.level ?? 'none']: (m[i.priceEvidence?.level ?? 'none'] ?? 0) + 1 }), {});
const byIdBefore = new Map(before.map(i => [i.id, i]));
const changed = after.filter(i => i.dataPatched || i.invalidatedSpecs || i.priceInvalidation).flatMap(i => {
  const b = byIdBefore.get(i.id);
  const fields = [...new Set([...Object.keys(i.specs ?? {}), ...Object.keys(b?.specs ?? {})])].filter(f => JSON.stringify(i.specs?.[f]) !== JSON.stringify(b?.specs?.[f]));
  const out = fields.map(f => ({ id: i.id, name: i.name, category: i.category, field: `specs.${f}`, before: b?.specs?.[f] ?? null, after: i.specs?.[f] ?? null, estimated: (i.estimatedSpecs ?? []).includes(f) }));
  if (i.priceInvalidation && !b?.priceInvalidation) out.push({ id: i.id, name: i.name, category: i.category, field: 'referencePriceCents', before: b?.referencePriceCents ?? null, after: i.referencePriceCents, evidenceBefore: b?.priceEvidence?.level, evidenceAfter: i.priceEvidence?.level, invalidatedBy: i.priceInvalidation.patchId });
  return out;
}).filter(x => JSON.stringify(x.before) !== JSON.stringify(x.after) || x.field === 'referencePriceCents');
const invalidated = after.filter(i => i.invalidatedSpecs?.length || i.priceInvalidation).map(i => ({ id: i.id, name: i.name, market: i.market,
  specs: (i.invalidatedSpecs ?? []).map(e => ({ field: e.field, invalidatedValue: e.value, by: e.patchId ?? `rule:${e.rule}`, runtimeValue: i.specs?.[e.field] ?? null, runtimeIsEstimate: (i.estimatedSpecs ?? []).includes(e.field) })),
  price: i.priceInvalidation ? { invalidatedValue: i.priceInvalidation.value, currentValue: i.priceInvalidation.currentValue, by: i.priceInvalidation.patchId } : null }));
const dataQuality = { generatedAt: new Date().toISOString(), git: gitInfo(), catalogItems: { before: before.length, after: after.length },
  recommendableFieldCoverage: { before: coverage(before), after: coverage(after) }, priceEvidenceLevels: { before: levels(before), after: levels(after) },
  fieldChanges: changed, invalidated };
writeFileSync(join(outDir, 'data-quality.json'), JSON.stringify(dataQuality, null, 2) + '\n');

// 价格审计：可疑 / 失效价格、受影响方案、研究方价格核实结论
const research = JSON.parse(readFileSync('.codex-delivery/PRICE_RESEARCH.json', 'utf8'));
const backup = JSON.parse(readFileSync(join(configDir, '全部方案_可导入备份.json'), 'utf8'));
const used = id => backup.builds.filter(b => b.slots.some(s => s.part?.catalogId === id)).map(b => b.name);
const suspects = after.filter(i => i.market === 'cn' && i.priceEvidence?.level === 'suspect').map(i => ({ id: i.id, name: i.name, category: i.category, referencePriceCents: i.referencePriceCents ?? null,
  estimatedPriceCents: i.estimatedPriceCents ?? null, reason: i.priceInvalidation ? 'invalidated' : i.priceAnomaly?.reason ?? 'stale-reference', priceSourceUrl: i.priceEvidence.priceSourceUrl, specSourceUrl: i.priceEvidence.specSourceUrl,
  observedAt: i.priceEvidence.observedAt, quotedAt: i.priceEvidence.quotedAt, inNewPlans: used(i.id).length }));
const priceLevelsInPlans = backup.builds.flatMap(b => b.slots.filter(s => s.part?.priceEvidence).map(s => s.part.priceEvidence.level)).reduce((m, l) => ({ ...m, [l]: (m[l] ?? 0) + 1 }), {});
const researchItems = (research.items ?? research.records ?? research.prices ?? []);
writeFileSync(join(outDir, 'price-audit.json'), JSON.stringify({ generatedAt: new Date().toISOString(), suspectCount: suspects.length, suspects,
  hero: suspects.find(s => s.id === 'buildcores-9dfeec26-2859-49ab-93bb-db7c92c26e98') ?? null, heroInNewPlans: used('buildcores-9dfeec26-2859-49ab-93bb-db7c92c26e98').length,
  priceEvidenceInNewPlans: priceLevelsInPlans, verifiedQuotesInNewPlans: priceLevelsInPlans.verified_quote ?? 0,
  researchPriceConclusions: Array.isArray(researchItems) ? researchItems.map(r => ({ component_id: r.component_id ?? r.id, name: r.manufacturer_model ?? r.name, conclusion: r.conclusion ?? r.status ?? r.op ?? null })) : researchItems,
  accessoryPricing: backup.builds.flatMap(b => b.slots.filter(s => s.part?.origin === 'auto-accessory').map(s => ({ build: b.name, item: s.part.model, unitCents: s.part.priceCents, quantity: s.part.quantity, priceSource: s.part.priceSource, rangeCents: s.part.priceRangeCents ?? null }))) }, null, 2) + '\n');

// 候选搜索轨迹：每套新方案的局部替换、保留显卡组合比较、结构性风险、CPU 价值守卫、安全备选、排除的可疑价格
const traces = [];
for (const f of readdirSync(configDir).filter(f => /^\d\d_.*\.json$/.test(f)).sort()) {
  const r = JSON.parse(readFileSync(join(configDir, f), 'utf8'));
  const meta = r.rawResponse.meta;
  for (const p of r.rawResponse.plans) traces.push({ case: f.replace(/\.json$/, ''), tier: p.id, totalCents: p.totalCents ?? null, targetCents: p.targetCents, recommendationStatus: p.recommendationStatus,
    overall: p.compatibility?.overall ?? null, blocking: p.assessment?.blockingChecks ?? [], picks: (p.picks ?? []).map(x => `${x.slot}:${x.item.name}`),
    riskSearch: p.riskSearch ?? null, safeAlternative: p.safeAlternative ? { totalCents: p.safeAlternative.totalCents, coreChangePercent: p.safeAlternative.coreChangePercent, picks: p.safeAlternative.picks.map(x => `${x.slot}:${x.item.name}`) } : null,
    diagnostics: p.diagnostics ? { appVersion: p.diagnostics.appVersion, compatibilityVersion: p.diagnostics.compatibilityVersion, catalogSnapshotId: p.diagnostics.catalogSnapshotId, dataSnapshotId: p.diagnostics.dataSnapshotId, strategy: p.diagnostics.strategy } : null,
    excludedSuspectPrices: meta.catalogFilter?.excluded?.filter(e => e.reason === 'suspect-price').map(e => `${e.category} ${e.name}`) ?? [], searchStats: meta.stats ? { candidates: meta.stats.candidates, combos: meta.stats.combos, completed: meta.stats.completed } : null });
}
const caseReplay = existsSync('.integration/case-replay.json') ? JSON.parse(readFileSync('.integration/case-replay.json', 'utf8')) : null;
writeFileSync(join(outDir, 'candidate-search-traces.json'), JSON.stringify({ generatedAt: new Date().toISOString(), plans: traces, caseCandidateReplay: caseReplay }, null, 2) + '\n');

// 回归结果
const tail = f => { try { return readFileSync(join(logDir, f), 'utf8'); } catch { return ''; } };
const count = (text, k) => Number(text.match(new RegExp(`ℹ ${k} (\\d+)`))?.[1] ?? NaN);
const backend = tail('backend-tests.log');
const vitest = tail('web-vitest.log').replace(/\x1b\[[0-9;]*m/g, '');
const batchSummary = JSON.parse(tail('batch-test.log').trim().split('\n').at(-1));
const tc = JSON.parse(readFileSync(join(configDir, '测试结果.json'), 'utf8'));
const batchLines = tail('batch-test.log').split('\n').filter(l => /^[✓✗] \[/.test(l));
const groups = batchLines.reduce((m, l) => { const g = l.match(/\[([a-z-]+)\]/)[1]; m[g] ??= { runs: 0, passed: 0 }; m[g].runs++; if (l.startsWith('✓')) m[g].passed++; return m; }, {});
writeFileSync(join(outDir, 'regression-results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), appVersion: APP_VERSION, engineVersion: ENGINE_VERSION, compatibilityVersion: COMPATIBILITY_VERSION, git: gitInfo(),
  backend: { tests: count(backend, 'tests'), pass: count(backend, 'pass'), fail: count(backend, 'fail') },
  web: { tests: Number(vitest.match(/Tests\s+\S*?(\d+) passed/)?.[1] ?? NaN), typecheck: tail('web-tsc.log').trim() === '' ? 'pass' : 'see log', build: /built in/.test(tail('web-build.log')) ? 'pass' : 'see log' },
  smoke: JSON.parse(tail('smoke-api.log').trim().split('\n').at(-1)),
  batch: { ...batchSummary, groups }, configurations: { cases: tc.caseCount, variants: tc.variantCount, unknown: tc.unknownCount, conditional: tc.conditionalCount, passed: tc.passedCount, constraintsSatisfied: tc.constraintsSatisfiedCount, restoreReadbackPassed: tc.restoreReadbackPassed, fingerprints: tc.fingerprints },
}, null, 2) + '\n');
console.log('ok', { changed: changed.length, invalidated: invalidated.length, suspects: suspects.length, traces: traces.length });
