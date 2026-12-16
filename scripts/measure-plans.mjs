// 使用本机目录，隔离用户数据。连续请求同一套方案，记录包含 JSON 传输的端到端耗时。
import { createApiServer } from '../src/api.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const directory = await mkdtemp(join(tmpdir(), 'pc-plan-measure-'));
const server = createApiServer({ directory, catalogDirectory: resolve('.runtime') });
await new Promise(r => server.listen(0, '127.0.0.1', r));
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/plans';
  for (const [yuan, scenario] of [[8000, '2k'], [2000, 'office']]) {
    let previous;
    for (const status of ['miss', 'hit']) {
      const start = performance.now();
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budgetCents: yuan * 100, scenarios: [scenario] }) });
      const { plans, meta, error } = await response.json();
      const elapsedMs = Math.round(performance.now() - start);
      assert.ok(response.ok, error?.message);
      assert.equal(meta.scheduler.status, status);
      if (previous) assert.deepEqual(plans, previous);
      previous = plans;
      const items = plans.flatMap(p => p.picks.map(pick => pick.item));
      assert.ok(items.length, '请检查本机目录');
      console.log({ yuan, scenario, elapsedMs, ...meta.scheduler, evidence: items.filter(i => i.priceEvidence).length, items: items.length });
    }
  }
} finally { server.close(); }
