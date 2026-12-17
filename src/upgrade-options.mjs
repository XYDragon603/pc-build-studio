import { invalid } from './api-error.mjs';
import { evaluateBuild, FAIL, powerEstimate, gpuPowerCheck } from './compat-rules.mjs';
import { accessoryCost } from './accessories.mjs';
import { capacityCovers, coolingCapacity } from './thermal-evidence.mjs';
import { boardCaseStatus, gpuPowerWatts, sustainedPower } from './hardware-specs.mjs';
import { productStatus, statusAllowed } from './product-status.mjs';

const slots = ['CPU', 'GPU', 'MOTHERBOARD', 'RAM', 'SSD', 'PSU', 'CASE', 'COOLER'];
const upgradeSlots = ['CPU', 'GPU', 'RAM', 'SSD'];

function extras(parts) {
  return accessoryCost({
    cpuW: sustainedPower(parts.CPU.specs, parts.MOTHERBOARD.specs),
    gpuW: gpuPowerWatts(parts.GPU?.specs), pc: parts.CASE.specs, psu: parts.PSU.specs,
    board: parts.MOTHERBOARD.specs, cooler: parts.COOLER?.specs,
  });
}

export function upgradeMeasure({metric = "gaming", benchmarkId}) {
  return (slot, item) => {
    if (slot === 'RAM' || slot === 'SSD') return item?.specs.capacityGB;
    if (benchmarkId && (slot === 'GPU' || slot === 'p1Fps')) {
      const sample = item?.performance?.benchmarks?.find(b => b.id === benchmarkId && b.unit === 'fps-average');
      return slot === 'GPU' ? sample?.value : sample?.p1Fps;
    }
    if (slot === 'p1Fps') return undefined;
    return metric === 'gaming' ? item?.performance?.gaming?.index : item?.performance?.blender?.score;
  };
}

// 旧件购入价为沉没成本。不计二手残值，不修改原方案。
export function upgradeOptions(items, input) {
  const { parts, locked = [], budgetCents, metric = 'gaming', benchmarkId } = input ?? {};
  if (!Number.isSafeInteger(budgetCents) || budgetCents <= 0 || budgetCents > 100000000 ||
    !parts || !Array.isArray(locked) || !locked.every(k => slots.includes(k)) ||
    !['gaming', 'blender'].includes(metric) || (benchmarkId != null && typeof benchmarkId !== 'string')) throw invalid('升级预算或配置参数无效');
  const catalog = new Map(items.map(i => [i.id, i]));
  const base = {};
  for (const slot of slots) {
    if ((slot === 'GPU' && parts.GPU === 'igpu') || (slot === 'COOLER' && parts.COOLER === 'stock')) continue;
    const part = catalog.get(parts[slot]);
    if (!part || part.category !== slot) throw invalid('请先从配件库补齐原机配置，缺少或不匹配的槽位为 ' + slot);
    base[slot] = part;
  }
  const before = extras(base);
  const options = [], messages = [], comparisons = [];
  const available = Object.fromEntries(slots.map(slot => [slot, []]));
  for (const i of items) {
    if (!Object.hasOwn(available, i.category) || locked.includes(i.category) || parts[i.category] === i.id ||
        i.market !== 'cn' || !(i.estimatedPriceCents > 0 && i.estimatedPriceCents <= budgetCents) ||
        i.possiblyStale || i.workstation || i.specs.capacityConflict || ['class-median', 'series-low'].includes(i.estimateBasis) ||
        !statusAllowed(i.productStatus ?? productStatus(i).status)) continue;
    available[i.category].push(i);
  }
  const price = item => item.estimatedPriceCents;
  for (const list of Object.values(available)) list.sort((a,b) => price(a) - price(b) || a.id.localeCompare(b.id));
  const measure = upgradeMeasure(input);
  const original = Object.fromEntries(upgradeSlots.map(k => [k, measure(k, base[k])]));
  const unit = k => ['RAM','SSD'].includes(k) ? 'GB' : k === 'GPU' && benchmarkId ? '平均 FPS' : metric === 'gaming' ? '游戏指数' : 'Blender 分';
  for (const k of upgradeSlots) {
    const old = original[k];
    if (!locked.includes(k) && base[k] && !(old > 0)) messages.push(k + ' 缺少原机同口径数据，暂不计算该项提升。');
    // 原卡显存未知时无法确认新卡不缩水，保持不推荐，但要说明原因
    else if (k === 'GPU' && !locked.includes(k) && base.GPU && !(base.GPU.specs.capacityGB > 0)) messages.push('原显卡缺少显存容量数据，无法确认新卡显存不缩水，暂不比较显卡升级。');
    available[k] = available[k].filter(i => {
      const v = measure(k, i);
      if (!base[k]) return v > 0;
      if (k === 'RAM') return old > 0 && v >= old; // 跨代套装允许等容量替换
      if (k === 'SSD') return old > 0 && v > old;
      return old > 0 && v >= old * 1.1 && (k !== 'GPU' || i.specs.capacityGB >= base.GPU.specs.capacityGB);
    });
  }
  const costOf = changes => Object.values(changes).reduce((n,i) => n + price(i), 0);
  const check = next => evaluateBuild(next, { igpu: !next.GPU, stockCooler: !next.COOLER });
  function evaluate(changes, checks = check({ ...base, ...changes })) {
    const subtotal = costOf(changes);
    if (subtotal > budgetCents || checks.some(c => c.status === FAIL)) return null;
    const next = { ...base, ...changes };
    const after = extras(next);
    if (after.priceStatus === 'unknown') return null;
    // 旧机已有的附件可复用，不能用省下的风扇费用抵扣新购的转接支架。
    const extrasAdded = after.required.flatMap(a => {
      const prev = before.required.find(b => b.id === a.id);
      const delta = a.priceCents - (prev?.priceCents ?? 0);
      return delta > 0 ? [{ name: a.name, priceCents: delta }] : [];
    });
    const extraCents = extrasAdded.reduce((n,a) => n + a.priceCents, 0);
    const totalCents = subtotal + extraCents;
    if (totalCents > budgetCents) return null;
    const gains = upgradeSlots.filter(k => changes[k]).map(slot => {
      const old = original[slot] ?? null, value = measure(slot, next[slot]);
      return { slot, old, value, ...(slot === 'GPU' ? { p1Fps: measure('p1Fps', next.GPU) } : {}), unit: unit(slot), percent: old > 0 ? Math.round((value / old - 1) * 1000) / 10 : null };
    });
    const warnings = checks.filter(c => c.status === 'UNKNOWN' || c.status === 'CONDITIONAL').map(c => c.label + ' · ' + c.detail);
    const additionalCosts = after.required.filter(a => a.priceCents > 0).map(({ id, name, quantity, unitPriceCents, priceCents, priceSource, estimatedRangeCents, basis }) =>
      ({ id, name, quantity, unitPriceCents, priceCents, priceSource, estimatedRangeCents, basis }));
    return { changes, gains, additionalCosts, totalCents, extraCents, extrasAdded, blocked: checks.some(c => c.blocking), warnings };
  }

  // 同一目标内比较不同预算方案。双核心按两者中较小的相对提升衡量均衡程度，不相加。
  function shortlist(rows, label, targets) {
    if (!rows.length) return;
    const ready = rows.filter(x => !x.blocked);
    const pool = ready.length ? ready : rows;
    const score = row => Math.min(...targets.map(k => {
      const g = row.gains.find(v => v.slot === k);
      return g.old ? g.value / g.old - 1 : g.value;
    }));
    const byPrice = (a,b) => a.totalCents - b.totalCents || a.warnings.length - b.warnings.length;
    const efficient = pool.sort((a,b) => score(b) / b.totalCents - score(a) / a.totalCents || byPrice(a,b))[0];
    const highest = pool.sort((a,b) => score(b) - score(a) || byPrice(a,b))[0];
    for (const row of [efficient, ...(score(highest) > score(efficient) ? [highest] : [])]) {
      const kind = row === efficient ? '性价比' : targets.length > 1 ? '均衡提升' : '更高提升';
      comparisons.push({ ...row, label, kind });
      if (Object.keys(row.changes).length === 1) {
        const g = row.gains[0];
        options.push({ ...row, ...g, item: row.changes[g.slot], efficiency: (g.value - (g.old ?? 0)) / row.totalCents, label: kind });
      }
    }
  }
  const names = { CPU: '单换 CPU', GPU: '单换显卡', RAM: '单换内存', SSD: '单换硬盘' };
  for (const k of upgradeSlots) {
    if (k === 'CPU' && !base.COOLER) continue;
    const list = available[k].filter(i => k !== 'RAM' || measure(k,i) > original[k]);
    shortlist(list.map(i => evaluate({ [k]: i })).filter(Boolean), names[k], [k]);
  }

  // 保留不同价位、插槽、能效的代表，限制组合规模。
  function representatives(slot) {
    const distinct = new Map();
    for (const i of available[slot]) {
      const key = [i.specs.socket, measure(slot,i), i.specs.capacityGB, i.specs.ratedWatts, i.specs.boardPowerWatts, i.specs.maxPowerWatts].join('/');
      if (!distinct.has(key)) distinct.set(key,i);
    }
    const rows = [...distinct.values()];
    const gain = i => (measure(slot,i) - (original[slot] ?? 0)) / price(i);
    return [...new Set([...rows.slice(0,4), ...rows.sort((a,b) => gain(b)-gain(a)).slice(0,6),
      ...rows.sort((a,b) => measure(slot,b)-measure(slot,a)).slice(0,4)])];
  }
  const gpuChoices = representatives('GPU');
  const cpuChoices = representatives('CPU');
  const coolerCache = new Map();
  function coolerChoices(next) {
    const watts = sustainedPower(next.CPU.specs, next.MOTHERBOARD.specs);
    const socket = next.CPU.specs.socket;
    const key = socket + '/' + watts;
    if (!coolerCache.has(key)) {
      const fit = available.COOLER.filter(c => {
        const tests = evaluateBuild({ CPU: next.CPU, COOLER: c, CASE: base.CASE });
        return tests.some(t => t.id === 'coolerSocket' && t.status === 'PASS') &&
          !tests.some(t => t.status === FAIL);
      });
      const covering = fit.filter(c => capacityCovers(coolingCapacity(c.specs, { cpu: next.CPU.specs, requiredWatts: watts }), watts));
      coolerCache.set(key, [...new Set([...covering.slice(0,2), ...fit.slice(0,2)])]);
    }
    return coolerCache.get(key);
  }
  const powerIds = new Set(['psuWatts','gpuPower','psu12v','psuLength','psuFormat','psuCable']);
  const coolerIds = new Set(['coolerSocket','coolerHeight','radiator','radiatorLayout','cpuCooling']);
  function complete(changes) {
    if (costOf(changes) > budgetCents) return null;
    const next = { ...base, ...changes };
    const checks = check(next);
    if (checks.some(c => c.status === FAIL && !powerIds.has(c.id) && !coolerIds.has(c.id))) return null;
    const needs = ids => checks.some(c => ids.has(c.id) && (c.blocking || c.status === FAIL));
    const stockSwap = changes.CPU && !base.COOLER;
    const coolers = stockSwap ? coolerChoices(next) : needs(coolerIds) ? [null, ...coolerChoices(next)] : [null];
    const power = [null];
    if (needs(powerIds)) {
      const min = powerEstimate(next.CPU.specs, next.GPU?.specs, { igpu: !next.GPU }).recommended;
      power.push(...available.PSU.filter(p => p.specs.ratedWatts >= min && (!next.GPU || gpuPowerCheck(next.GPU.specs,p.specs).status !== FAIL)).slice(0,6));
    }
    let best;
    for (const cooler of coolers) for (const psu of power) {
      const full = { ...changes, ...(cooler && { COOLER: cooler }), ...(psu && { PSU: psu }) };
      if (costOf(full) > budgetCents) continue;
      const row = evaluate(full, !cooler && !psu ? checks : undefined);
      if (!row) continue;
      if (!best || Number(row.blocked) < Number(best.blocked) || (row.blocked === best.blocked && row.totalCents < best.totalCents)) best = row;
      if (!psu && !cooler && !best.blocked) return best;
    }
    return best;
  }
  const routes = new Map();
  function collect(changes, label, targets) {
    const row = complete(changes);
    if (!row || Object.keys(row.changes).length < 2) return;
    if (!routes.has(label)) routes.set(label,{ rows: [], targets });
    routes.get(label).rows.push(row);
  }
  // 容量升级只比较套装容量，不归入处理器或显卡跑分。
  const capacityChoices = k => options.filter(o => o.slot === k).map(o => o.item);
  for (const RAM of capacityChoices('RAM')) for (const SSD of capacityChoices('SSD')) {
    collect({ RAM, SSD }, '内存与硬盘', ['RAM','SSD']);
  }
  for (const GPU of gpuChoices) collect({ GPU }, '显卡与配套件', ['GPU']);
  for (const CPU of cpuChoices) {
    const platforms = [{ CPU }];
    if (CPU.specs.socket && CPU.specs.socket !== base.MOTHERBOARD.specs.socket) {
      platforms.length = 0;
      const counts = new Map();
      for (const MOTHERBOARD of available.MOTHERBOARD) {
        const { socket, memoryType } = MOTHERBOARD.specs;
        if (socket !== CPU.specs.socket || !memoryType || boardCaseStatus(MOTHERBOARD.specs, base.CASE.specs) === FAIL) continue;
        if ((counts.get(memoryType) ?? 0) >= 3) continue;
        counts.set(memoryType, (counts.get(memoryType) ?? 0) + 1);
        if (memoryType === base.RAM.specs.memoryType) platforms.push({ CPU, MOTHERBOARD });
        else {
          const RAM = available.RAM.find(r => r.specs.memoryType === memoryType && r.specs.modules <= MOTHERBOARD.specs.memorySlots);
          if (RAM) platforms.push({ CPU, MOTHERBOARD, RAM });
        }
      }
    }
    for (const platform of platforms) {
      collect(platform, platform.MOTHERBOARD ? '更换 CPU 平台' : 'CPU 与配套件', ['CPU']);
      for (const GPU of gpuChoices) collect({ ...platform, GPU }, platform.MOTHERBOARD ? '平台与显卡' : 'CPU 与显卡', base.GPU ? ['CPU','GPU'] : ['GPU']);
    }
  }
  for (const [label, { rows, targets }] of routes) shortlist(rows, label, targets);
  comparisons.sort((a,b) => Number(a.blocked)-Number(b.blocked) || a.totalCents-b.totalCents);
  // 仅在同一组指标上提示可省的钱，不能用 CPU 跑分抵消显存或容量损失。
  for (const row of comparisons) {
    const alternative = comparisons.findIndex(other =>
      !other.blocked && other.totalCents < row.totalCents &&
      other.warnings.length <= row.warnings.length &&
      ((other.changes.GPU ?? base.GPU)?.specs.capacityGB ?? 0) >= ((row.changes.GPU ?? base.GPU)?.specs.capacityGB ?? 0) &&
      row.gains.every(g => (other.gains.find(v => v.slot === g.slot)?.value ?? original[g.slot] ?? 0) >= g.value));
    if (alternative >= 0) row.cheaperIndex = alternative;
  }
  if (!comparisons.some(row => row.gains.length > 1 || Object.keys(row.changes).length > 1)) {
    messages.push('当前预算、锁定状态和已知规格下未找到可比较的多件组合。');
  }
  const prices = Object.fromEntries(Object.entries(base).map(([slot, item]) => [slot,
    item.market === 'cn' && !item.possiblyStale && !['series-low','class-median'].includes(item.estimateBasis) &&
      price(item) > 0 ? price(item) : null]));
  return { options, comparisons, messages, current: { scores: { ...original, p1Fps: measure('p1Fps', base.GPU) }, prices } };
}
