// 研究补丁独立核验（2.2.4 集成）：身份核对（类别 + 名称 / 料号 / 版本标识）+ 导入试运行，分别在多个目录快照上执行。
// 不写覆盖层（dryRun）。用法：node scripts/verify-research-patch.mjs <补丁.json> <输出.json> <目录目录1> [目录目录2 …]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createCatalog } from '../src/catalog.mjs';
import { applyPatch, validateRecord } from '../src/data-patches.mjs';

const [patchFile, outFile, ...dirs] = process.argv.slice(2);
const patch = JSON.parse(readFileSync(patchFile, 'utf8'));
const overlayPath = fileURLToPath(new URL('../data/hardware-patches.json', import.meta.url));
const norm = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9一-龥]/g, '');
const out = { patch: patch.id, records: patch.records.length, schemaErrors: patch.records.map((r, i) => ({ i, errors: validateRecord(r) })).filter(x => x.errors.length), snapshots: [] };
for (const dir of dirs) {
  const sha = createHash('sha256').update(readFileSync(`${dir}/zol-catalog.json`)).digest('hex');
  const items = createCatalog(dir, undefined, { patchOverlay: overlayPath }).all();
  const byId = new Map(items.map(i => [i.id, i]));
  const identity = [...new Map(patch.records.map(r => [r.component_id, r])).values()].map(r => {
    const it = byId.get(r.component_id);
    const hay = it ? norm(`${it.name} ${it.mpn ?? ''} ${(it.partNumbers ?? []).join(' ')}`) : '';
    const tokens = String(r.manufacturer_model ?? '').toUpperCase().match(/[A-Z]*\d+[A-Z0-9]*|[A-Z]{3,}/g) ?? [];
    const hits = tokens.filter(t => hay.includes(norm(t))).length;
    const skuHit = r.manufacturer_sku ? hay.includes(norm(r.manufacturer_sku)) : null;
    return { component_id: r.component_id, research: r.manufacturer_model, catalog: it?.name ?? null, catalogCategory: it?.category ?? null, market: it?.market ?? null,
      verdict: !it ? 'MISSING' : it.category !== r.category ? 'CATEGORY_MISMATCH' : hits >= Math.min(2, tokens.length) || skuHit ? 'MATCH' : 'NAME_CHECK', tokenHits: `${hits}/${tokens.length}`, skuHit };
  });
  const dry = applyPatch(patch, { catalogItems: items, overlayPath, dryRun: true });
  out.snapshots.push({ dir, zolSha256: sha, identity, dryRun: { applied: dry.applied.length, conflicts: dry.conflicts.map(c => ({ id: c.record.component_id, field: c.record.field_path, reason: c.reason })), rejected: dry.rejected.map(r => ({ id: r.record.component_id, field: r.record.field_path, errors: r.errors })), unresolved: dry.unresolved.length } });
  console.log(`${dir}  zol ${sha.slice(0, 12)}  identity ${identity.filter(x => x.verdict === 'MATCH').length}/${identity.length} MATCH  dry-run applied ${dry.applied.length} conflicts ${dry.conflicts.length} rejected ${dry.rejected.length}`);
  for (const x of identity.filter(x => x.verdict !== 'MATCH')) console.log('   ', x.verdict, x.component_id, x.research, '→', x.catalog);
  for (const c of dry.conflicts) console.log('    CONFLICT', c.record.component_id, c.record.field_path, c.reason);
}
writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
console.log('schema errors', out.schemaErrors.length);
