import React,{useState,useEffect} from 'react';
import {Search} from 'lucide-react';
import {contractFromQuote} from '../shared/contract-from-quote.js';
import {api,Dialog,Issues} from './ui.jsx';

export default function ContractQuote({doc,values,change,busy}){
  const [open,setOpen]=useState(false), [q,setQ]=useState(''),[hits,setHits]=useState([]),[loading,setLoading]=useState(false);
  const [error,setError]=useState(''),[picked,setPicked]=useState(null);
  useEffect(()=>{
    if(!open)return;
    let valid=true;
    setLoading(true);setError('');setHits([]);
    const timeout=setTimeout(()=>api('/orders/quotes?q='+encodeURIComponent(q.trim())+'&target='+doc.form)
      .then(r=>{if(valid)setHits(r);}).catch(e=>{if(valid)setError(e.message);}).finally(()=>{if(valid)setLoading(false);}),200);
    return ()=>{valid=false;clearTimeout(timeout);};
  },[q,open,doc.form]);
  const select=hit=>{
    try {
      const next=contractFromQuote(doc,values,hit);
      change(next);setPicked(hit);setOpen(false);
    }catch(e){setError(e.message);}
  };
  const mismatch=picked&&(values.quoteRef!==picked.id||values.buyer!==picked.buyer||values.supplier!==picked.supplier||values.hasQuote!=='yes');
  return <div className="pilot-bar">
    {!picked?<><button className="btn" disabled={busy} onClick={()=>setOpen(true)}>从中标报价带入</button>
      <span>空白登记可带入供需方和订货明细。合同仍按原规则单独取号。</span></>:
      <><b>已带入 {picked.number} · V{picked.edition}</b><span>{picked.lines.length} 行 · 成交 {picked.deal} 元（{picked.basis||'税别待核'}）</span>
        {picked.warning&&<strong className="pilot-urgent">{picked.warning}</strong>}
        {mismatch&&<strong role="alert" className="pilot-urgent">关联报价或供需方已更换，请重新核对来源与各行单价。</strong>}
        <span>请核对项目号、编码、柜型、单位、交期和含税单价。</span></>}
    {open&&<Dialog title="从已结案的中标报价带入" wide onClose={()=>setOpen(false)}>
      <div className="pilot-bar"><Search size={16}/><input type="search" style={{flex:1}} aria-label="查找中标报价" placeholder="输入报价编号、客户或项目名称" value={q} onChange={e=>setQ(e.target.value)}/></div>
      <p className="pilot-muted">只列出有权引用和导出、供需方资料匹配的最近 30 条结果。带入后请核对合同条款，系统不会自动提交或回写下单。</p>
      {error&&<Issues items={[error]}/>}
      {loading?<p role="status">查询中…</p>:!hits.length&&!error?<p>没有符合条件的中标报价</p>:hits.map(hit=>
        <section key={hit.id} className="price-hit">
          <div><b>{hit.number} · V{hit.edition}　{hit.project}</b>
            <button className="btn mini" onClick={()=>select(hit)} disabled={busy}>带入 {hit.lines.length} 行</button></div>
          <span>{hit.customer}　·　{hit.issuer}　·　成交 {hit.deal} 元（{hit.basis||'税别待核'}）</span>
          {hit.linked&&<strong className="pilot-urgent">已有可见合同关联此报价，请核对是否重复登记。</strong>}
          {hit.warning?<strong className="pilot-urgent">{hit.warning}，单价留空。</strong>:<span>批准金额与成交一致，可带入含税单价。</span>}
        </section>)}
    </Dialog>}
  </div>;
}
