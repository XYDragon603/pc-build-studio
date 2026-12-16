// 新导入与旧缓存共用。保留原始参数，只有标题总量与套装乘积相符时才纠正冲突。
export function parseRamCapacity(value, name = '') {
  const text = String(value ?? '').normalize('NFKC').trim();
  const kit = text.match(/(\d+)\s*[×x*]\s*(\d+)\s*gb?/i);
  const reversed = text.match(/(\d+)\s*gb?\s*[×x*]\s*(\d+)/i);
  if (kit || reversed) {
    const modules = Number(kit?.[1] ?? reversed[2]);
    const capacityGB = modules * Number(kit?.[2] ?? reversed[1]);
    const title = String(name).normalize('NFKC').match(/(\d+)\s*GB\s*\(\s*(\d+)\s*[×x*]\s*(\d+)\s*GB\s*\)/i);
    if (title && +title[2] === modules && +title[1] === modules * +title[3] && +title[1] !== capacityGB) {
      return { modules, capacityGB: +title[1], capacityConflict: '标题总量与套装规格一致，参数表冲突，待核对' };
    }
    return { modules, capacityGB };
  }
  const single = text.match(/^(?:单条\s*)?\(?\s*(\d+)\s*gb?\s*\)?$/i);
  return single ? { modules: 1, capacityGB: Number(single[1]) } : {};
}

export function ramSummary(specs) {
  const count = specs.modules > 1 ? '（' + specs.modules + ' 条）' : '';
  return [specs.memoryType, specs.capacityGB && specs.capacityGB + 'GB' + count,
    specs.speedMTs && specs.speedMTs + ' MT/s', specs.casLatency && 'CL' + specs.casLatency,
    specs.capacityConflict].filter(Boolean).join(' · ');
}
