import test from 'node:test';
import assert from 'node:assert/strict';
import { referencePrices, matchDeals, saveWatch, tracking } from '../src/deal-tracking.mjs';

const catalog = ['AMD Ryzen 7 9700X','Intel 酷睿 i5 14600KF','Intel 酷睿 Ultra 7 270K','SN7100（1TB）']
  .map(name => ({ name, market: 'cn', category: name.startsWith('SN') ? 'SSD' : 'CPU' }));
test('型号匹配隔离后缀、容量、套装与包装', () => {
  const titles = ['AMD R7-9700X 盒装','AMD 锐龙7 9700X 散片','AMD R7 9700X3D','AMD R7 9700X搭主板',
    'Intel 酷睿i5-14600KF','Intel 酷睿i5-14600K','英特尔 Ultra 7 270K Plus','SN7100固态硬盘1TB','SN7100固态硬盘1TB 2tbSSD','AMD R7 9700X 9800X3D'];
  const result = matchDeals(titles.map(title => ({ title })), catalog);
  assert.deepEqual(result.map(r => r.model ?? null), ['RYZEN 9700X · 盒装','RYZEN 9700X · 散片',null,null,
    'I5-14600KF · 包装未注明',null,null,'SN7100 1TB',null,null]);
});

test('目标价包含等价，过期帖子不触发，可更新或取消失去样本的提醒', async () => {
  const now = Date.now();
  const report = { rows: [{ title: 'AMD R7 9700X 盒装', publishedAt: new Date(now).toISOString(), id: '1', cents: 150000 }] };
  let saved = [];
  const store = { read: async () => saved, write: async (_, data) => { saved = data; }, withLock: (_,fn) => fn() };
  const model = 'RYZEN 9700X · 盒装';
  const save = cents => saveWatch(store, report, catalog, { model, cents });
  assert.deepEqual((await save(149999)).alerts, []);
  assert.deepEqual((await save(150000)).alerts, ['1']);
  assert.equal(saved.length, 1);
  assert.deepEqual((await tracking(store, report, catalog, now + 49*3600000)).alerts, []);
  await assert.rejects(save(-1));
  await assert.rejects(saveWatch(store, report, catalog, { model: '未知', cents: 1 }));
  report.rows = [];
  assert.deepEqual((await save(null)).watches, []);
});

test('公开参考价按型号和包装分组，去重并排除异常和过期记录',()=>{
  const now=Date.now();
  const model='RYZEN 9700X · 盒装';
  const rows=[10000,11000,12000,35000].map((cents,id)=>({id,cents,model,catalogIds:['part'],publishedAt:new Date(now).toISOString()}));
  assert.deepEqual(referencePrices([...rows,rows[0],{...rows[0],id:4,caution:'疑似套装'},
    {...rows[0],id:5,publishedAt:new Date(now-31*86400000).toISOString()}],now),
    [{model,cents:11000,count:3,ids:['part'],postIds:[0,1,2]}]);
  assert.deepEqual(referencePrices([rows[0],rows[1],{...rows[2],model:'RYZEN 9700X · 散片'}],now),[]);
});
