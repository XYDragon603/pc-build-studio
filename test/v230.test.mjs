import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyPatch, loadOverlay, overlayView, rollbackPatch } from '../src/data-patches.mjs';
import { hardwareDetails, storageLink } from '../src/hardware-specs.mjs';
import { applyPriceMode } from '../src/prices.mjs';

test('厂商接口概要可回滚，不补造通道数、整卡功耗或 SATA 冲突', () => {
  const patch = JSON.parse(readFileSync(new URL('../data/v230-evidence.json', import.meta.url)));
  const overlayPath = join(mkdtempSync(join(tmpdir(), 'pc-v230-')), 'overlay.json');
  const catalogItems = [...new Map(patch.records.map(r => [r.component_id, {
    id: r.component_id, name: r.manufacturer_model, category: r.category, specs: {},
  }])).values()];
  const result = applyPatch(patch, { catalogItems, overlayPath });
  assert.equal(result.applied.length, 4);
  assert.equal(result.unresolved.length, 1);
  const view = overlayView(loadOverlay(overlayPath));
  const board = hardwareDetails(view.updates.get('zol-1654621'));
  const drive = { pcieLink: { gen: 4, lanes: 4 } };
  const link = storageLink({}, board, drive);
  assert.equal(link.status, 'UNKNOWN');
  assert.match(link.detail, /PCIe 4.0/);
  assert.equal(storageLink({}, board, { interface: 'SATA' }).status, 'UNKNOWN');
  assert.equal(view.updates.get('zol-1949849').boardPowerWatts, undefined);
  assert.throws(() => hardwareDetails({ m2Summary: { count: -1 } }));
  assert.equal(rollbackPatch(patch.id, { overlayPath }).records, 4);
  assert.equal(overlayView(loadOverlay(overlayPath)).updates.size, 0);
});

test('目录参考页和厂家规格页不能提升用户报价等级', () => {
  for (const sourceUrl of ['https://detail.zol.com.cn/x', 'https://www.huntkey.cn/product/x', 'https://jginyue.com.cn/index/Article/x', 'https://www.xfx.com.cn/graphic_cards/x']) {
    const record = { componentId: 'a', condition: 'new', priceType: 'verified', priceCents: 100, shippingCents: 0,
      observedAt: '2026-12-15', quotedAt: '2026-12-15', sourceUrl };
    const [item] = applyPriceMode([{ id: 'a' }], [record], { mode: 'manual', now: Date.parse('2026-12-16') });
    assert.equal(item.priceEvidence.level, 'user_quote');
    assert.equal(item.estimateBasis, 'manual');
  }
});
