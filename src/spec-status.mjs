// 配件库“规格状态”：兼容性检查依赖的关键字段是否齐全、是否为估算。
// 只说明数据是否完整，不代表逐项人工核实；兼容性在具体方案里判断。

const LABELS = {
  socket: '插槽', memoryType: '内存类型', maxPowerWatts: '最大功耗', tdpWatts: '功耗', lengthMm: '显卡长度', thicknessMm: '显卡厚度',
  powerConnectors: '供电接口', boardPowerWatts: '整卡功耗', formFactor: '板型', capacityGB: '容量', interface: '接口', ratedWatts: '额定功率',
  pcie8Count: 'PCIe 供电接口数', maxGpuLengthMm: '显卡限长', maxCoolerHeightMm: '散热器限高', maxBoardFormFactor: '主板板型', sockets: '支持插槽', heightMm: '散热器高度',
};

/** 每类配件的关键字段；数组表示任一即可 */
const KEY_FIELDS = {
  CPU: ['socket', 'memoryType', ['maxPowerWatts', 'tdpWatts']],
  GPU: ['lengthMm', 'thicknessMm', 'powerConnectors', ['boardPowerWatts', 'tdpWatts']],
  MOTHERBOARD: ['socket', 'memoryType', 'formFactor'],
  RAM: ['memoryType', 'capacityGB'],
  SSD: ['capacityGB', 'interface'],
  PSU: ['ratedWatts', 'pcie8Count'],
  CASE: ['maxGpuLengthMm', 'maxCoolerHeightMm', 'maxBoardFormFactor'],
  COOLER: ['sockets'],
};

const present = v => v != null && v !== '' && !(Array.isArray(v) && !v.length);

/** { state: 'complete' | 'partial', missing: 中文字段名[], estimated: 中文字段名[] } */
export function specStatus(item) {
  const specs = item.specs ?? {};
  const fields = [...(KEY_FIELDS[item.category] ?? [])];
  if (item.category === 'COOLER' && /风冷|air/i.test(String(specs.coolingType ?? ''))) fields.push('heightMm');
  const estimated = new Set([...(item.estimatedSpecs ?? []), ...(item.invalidatedSpecs ?? []).map(s => s.field)]);
  const missing = [], guessed = [];
  for (const f of fields) {
    const options = Array.isArray(f) ? f : [f];
    const found = options.find(k => present(specs[k]));
    if (!found) missing.push(LABELS[options[0]] ?? options[0]);
    else if (estimated.has(found)) guessed.push(LABELS[found] ?? found);
  }
  return { state: missing.length || guessed.length ? 'partial' : 'complete', missing, estimated: guessed };
}
