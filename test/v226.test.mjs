import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPlanRunner } from '../src/plan-runner.mjs';
import { applyPriceMode } from '../src/prices.mjs';
import { APP_VERSION } from '../src/version.mjs';

test('应用、前端、桌面和锁文件版本一致', () => {
  for (const file of ['package.json', 'web/package.json', 'desktop/package.json', 'web/package-lock.json', 'desktop/package-lock.json']) {
    const pkg = JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
    assert.equal(pkg.version, APP_VERSION);
    if (pkg.packages) assert.equal(pkg.packages[''].version, APP_VERSION);
  }
});

test('旧报价重新录入仍过期', () => {
  const record = { componentId: 'foo', priceType: 'verified', condition: 'new', quotedAt: '2025-01-01', observedAt: '2025-05-01', priceCents: 100, shippingCents: 0 };
  const [item] = applyPriceMode([{ id: 'foo' }], [record], { mode: 'manual', now: Date.parse('2025-05-02') });
  assert.equal(item.priceStale, true);
});

test('同键只算一次，取消单一订阅不干扰其他请求，缓存隔离，满队列拒绝新任务', async t => {
  const runner = createPlanRunner({ maxJobs: 1 });
  t.after(() => runner.close());
  const run = (key, signal) => runner.run([], { budgetCents: 500000, scenarios: ['office'] }, { key, signal });
  const a = new AbortController();
  const first = run('a', a.signal);
  const second = run('a');
  const busy = run('b');
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(busy, { status: 429 });
  const result = await second;
  assert.equal(result.meta.scheduler.status, 'joined');
  result.meta.changed = true;
  const hit = await run('a');
  assert.equal(hit.meta.scheduler.status, 'hit');
  assert.equal(hit.meta.changed, undefined);
});

test('取消正在执行和排队的任务后仍能继续生成', async t => {
  const runner = createPlanRunner();
  t.after(() => runner.close());
  const controllers = [new AbortController(), new AbortController()];
  const jobs = controllers.map(({ signal }) => runner.run([], { budgetCents: 500000 }, { signal }));
  controllers.reverse().forEach(c => c.abort());
  await Promise.all(jobs.map(p => assert.rejects(p, { name: 'AbortError' })));
  assert.equal((await runner.run([], { budgetCents: 500000 })).meta.scheduler.status, 'miss');
});

test('同一配件版本只向计算线程发送一次配件，换版本或线程重启后重新发送', async t => {
  const runner = createPlanRunner();
  t.after(() => runner.close());
  const opts = { budgetCents: 500000, scenarios: ['office'] };
  await runner.run([], opts, { key: 'a', itemsKey: 'v1' });
  // 同一版本：线程复用已载入的配件，调用方给的配件不再发送（此处故意传 null）。
  const reused = await runner.run(null, { ...opts, budgetCents: 600000 }, { key: 'b', itemsKey: 'v1' });
  assert.equal(reused.meta.scheduler.status, 'miss');
  // 新版本必须带上配件；缺少时线程明确报错，而不是沿用旧配件。
  await assert.rejects(runner.run(null, opts, { key: 'c', itemsKey: 'v2' }), /缺少配件数据/);
  // 取消正在执行的任务会重启线程，之后同一版本重新发送配件。
  const ctrl = new AbortController();
  const cancelled = runner.run([], opts, { key: 'd', itemsKey: 'v3', signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  await assert.rejects(runner.run(null, opts, { key: 'e', itemsKey: 'v3' }), /缺少配件数据/);
  assert.equal((await runner.run([], opts, { key: 'f', itemsKey: 'v3' })).meta.scheduler.status, 'miss');
});
