import { useEffect, useState } from 'react';
import { api, type PublicDealsReport } from '../api/client';
import { formatYuan } from '../domain/money';

export function ComparePrice({part,apply}:{part:{id:string;name:string};apply?:(cents:number,model:string)=>void}) {
  const [data,setData]=useState<PublicDealsReport>();
  useEffect(()=>{ void api.publicDeals().then(setData).catch(()=>{}); },[]);
  const q=encodeURIComponent(part.name);
  return <div className="nx-compare-price">
    <a className="nx-link" href={'https://search.jd.com/Search?enc=utf-8&keyword='+q} target="_blank" rel="noreferrer">京东比价 ↗</a>
    <a className="nx-link" href={'https://list.tmall.com/search_product.htm?q='+q} target="_blank" rel="noreferrer">天猫比价 ↗</a>
    {data?.references.filter(r=>r.ids.includes(part.id)).map(r=><div key={r.model}>
      {r.model} · 30 天促销中位价 <strong>{formatYuan(r.cents)}</strong>（{r.count} 条）
      {apply && <button type="button" className="nx-link" onClick={()=>apply(r.cents,r.model)}>填入手动报价</button>}
    </div>)}
  </div>;
}
