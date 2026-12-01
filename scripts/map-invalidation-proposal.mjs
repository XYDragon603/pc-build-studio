// 研究方失效提案（research-invalidation-v1）→ 数据补丁格式（docs/DATA_PATCH_SCHEMA.json，op INVALIDATE）。
// 用法：node scripts/map-invalidation-proposal.mjs <INVALIDATED_FIELDS.json> <输出补丁.json> [补丁ID]
// 只做字段映射，不改动值：reason → notes（附证据等级、来源 ID、受影响方案），evidence_grade → confidence（A 高 / B 中 / C 低）。
import { readFileSync, writeFileSync } from 'node:fs';
import { validateRecord } from '../src/data-patches.mjs';

const [input, output, idArg] = process.argv.slice(2);
const proposal = JSON.parse(readFileSync(input, 'utf8'));
if (proposal.format !== 'research-invalidation-v1') throw new Error(`不支持的提案格式 ${proposal.format}`);
const confidence = { A: 'high', B: 'medium', C: 'low' };
const records = proposal.records.map(r => {
  if (r.op !== 'INVALIDATE') throw new Error(`提案中只应有 INVALIDATE（${r.component_id} 为 ${r.op}）`);
  return {
    op: 'INVALIDATE', component_id: r.component_id, category: r.category, manufacturer_model: r.manufacturer_model, manufacturer_sku: r.manufacturer_sku ?? null,
    hardware_revision: r.hardware_revision ?? null, field_path: r.field_path, old_value: r.old_value, source_url: r.source_url, source_type: 'other',
    observed_at: r.observed_at, confidence: confidence[r.evidence_grade] ?? 'low', verification_status: 'conflict',
    notes: `${r.reason}（研究方证据等级 ${r.evidence_grade}；来源 ${(r.source_ids ?? []).join('、')}；提案状态 ${r.proposed_state}；影响方案 ${(r.affected_plans ?? []).join('、')}）`,
  };
});
const errors = records.map((r, i) => ({ i, id: r.component_id, errors: validateRecord(r) })).filter(x => x.errors.length);
if (errors.length) { console.error(JSON.stringify(errors, null, 2)); process.exit(1); }
const patch = { id: idArg ?? `${proposal.id}-${proposal.base.slice(0, 7)}`, source: `${proposal.id}（研究方失效提案，base ${proposal.base}），由 map-invalidation-proposal.mjs 映射`, records };
writeFileSync(output, JSON.stringify(patch, null, 2) + '\n');
console.log(`映射 ${records.length} 条 INVALIDATE → ${output}`);
