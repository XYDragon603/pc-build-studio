// Historical records stay intact. Re-evaluate automated quotes against the local catalog.
export function reviewReason(cents, base) {
  if(!Number.isSafeInteger(cents) || cents<100) return '价格无效';
  if(!Number.isFinite(base) || base<=0) return '缺少目录参考价，待核对';
  if(cents > base*1.6 || cents < base*0.4) return '价格偏离目录参考价超过 60%，待核对';
  return '';
}

export function reviewBatch(report,items){
  const bases=new Map(items.map(i=>[i.id,i.estimatedPriceCents]));
  const results=report.results.map(r=>{
    if(!r.cents) return r;
    const reason=reviewReason(r.cents,bases.get(r.id));
    if(!reason) return r;
    const {cents,...rest}=r;
    return {...rest,reviewCents:cents,reason};
  });
  const count=results.filter(r=>r.cents).length;
  const listed=results.filter(r=>r.cents && r.kind==='listed-price').length;
  return {...report,results,count,listed,discounted:count-listed};
}
