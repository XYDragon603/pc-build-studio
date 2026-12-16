import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRamCapacity } from '../src/ram-capacity.mjs';
import { enrichSpecs } from '../src/specs-enrich.mjs';
import { correctHardware } from '../src/catalog-corrections.mjs';

test('导入与读取旧内存缓存使用一致的容量和条数', () => {
  assert.deepEqual(parseRamCapacity('套装（２×２４gb）'), { modules: 2, capacityGB: 48 });
  assert.deepEqual(parseRamCapacity('48GB x 2'), { modules: 2, capacityGB: 96 });
  assert.deepEqual(parseRamCapacity('16GB/32GB'), {});
  const specs = enrichSpecs({ category: 'RAM', rawParams: { 容量描述: '16gb' } });
  assert.equal(specs.capacityGB, 16);
  assert.equal(specs.modules, 1);
});

test('标题总量和乘积一致才修正冲突，人工复核优先', () => {
  const item = { id: 'kit', category: 'RAM', name: '48GB（2×24GB）', specs: { capacityGB: 248, modules: 2 }, rawParams: { 容量描述: '套装（2×124GB）' } };
  const specs = enrichSpecs(item);
  assert.equal(specs.capacityGB, 48);
  assert.match(correctHardware({ ...item, specs }).summary, /48GB.*待核对/);
  assert.equal(enrichSpecs({ ...item, name: '48GB（2×32GB）' }).capacityGB, 248);
  const reviewed = correctHardware({ ...item, specs }, { kit: { specs: { capacityGB: 64 } } });
  assert.equal(reviewed.specs.capacityGB, 64);
  assert.equal(reviewed.specs.capacityConflict, undefined);
});

test('固态盘只补充明确的质保年限，已有数据优先', () => {
  const read = (value, specs = {}) => enrichSpecs({ category: 'SSD', specs, rawParams: { 质保期限: value } }).warrantyYears;
  assert.equal(read('5年'), 5);
  assert.equal(read('3年或5年'), undefined);
  assert.equal(read('5年', { warrantyYears: 3 }), 3);
});
