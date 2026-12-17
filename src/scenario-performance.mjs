import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadScenarioPerformance(directory) {
  const builtIn = JSON.parse(readFileSync(new URL('../data/scenario-performance.json', import.meta.url), 'utf8'));
  let local = { cohorts: [] };
  if (directory) {
    try { local = JSON.parse(readFileSync(join(directory, 'scenario-performance.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const cohorts = new Map();
  for (const set of [builtIn, local]) for (const row of set.cohorts ?? []) {
    if (!row.id || !row.task || !row.unit || !row.conditions || !/^https:\/\//.test(row.sourceUrl) ||
      !Number.isFinite(Date.parse(row.publishedAt)) || Date.parse(row.publishedAt) > Date.now() ||
      (row.reference != null && (!Number.isFinite(row.reference) || row.reference <= 0)) ||
      !row.results || !Object.keys(row.results).length || !Object.values(row.results).every(value => Number.isFinite(value) && value > 0)) {
      throw new Error(`Invalid scenario benchmark cohort: ${row.id ?? '(missing ID)'}`);
    }
    if (row.p1Fps !== undefined && (row.unit !== 'fps-average' || !row.p1Fps ||
        typeof row.p1Fps !== 'object' || Array.isArray(row.p1Fps) ||
        Object.entries(row.p1Fps).some(([key, fps]) => !Object.hasOwn(row.results, key) ||
          !Number.isFinite(fps) || fps <= 0 || fps > row.results[key]))) {
      throw new Error('Invalid 1st percentile FPS: ' + row.id);
    }
    cohorts.set(row.id, row);
  }
  return {
    metadata: [...cohorts.values()].map(({ results, p1Fps, ...details }) => ({
      ...details,
      ...(p1Fps ? { frameSamples: Object.entries(p1Fps).map(([model, low]) =>
        ({ model, average: results[model], low })) } : {}),
    })),
    forGpu: (key, capacityGB) => [...cohorts.values()].flatMap(({ results, p1Fps, ...details }) => {
      const variant = `${key} ${capacityGB}GB`;
      const model = Object.hasOwn(results, variant) ? variant : key;
      if (!Object.hasOwn(results, model)) return [];
      return [{ ...details, value: results[model], ...(p1Fps?.[model] ? { p1Fps: p1Fps[model] } : {}),
        scope: 'chip-model benchmark' }];
    }),
  };
}

export function matchingBenchmark(item, workload) {
  if (!workload.benchmarkId) return null;
  const normalize = value => value?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return item?.performance?.benchmarks?.find(b => b.id === workload.benchmarkId && b.task === workload.task &&
    (!workload.game || [b.game, ...(b.gameAliases ?? [])].some(game => normalize(game) === normalize(workload.game))) &&
    (!workload.quality || normalize(b.quality) === normalize(workload.quality)) &&
    (!workload.model || normalize(b.model) === normalize(workload.model))) ?? null;
}
