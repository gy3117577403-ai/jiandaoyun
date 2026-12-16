import React, { useState } from 'react';
import { api, Dialog, Issues } from './ui.jsx';
import { access, lookupChange, uid, defaultValues } from '../shared/model.js';
import { matchCostFields, priceEdit } from '../shared/quote-pilot.js';

export function PriceHistory({doc, values, change, append}) {
  const [list,setList]=useState(null), [error,setError]=useState(''), [filter,setFilter]=useState({q:'',product:''});
  const [busy,setBusy]=useState(false);
  const search=async()=>{
    setError('');setBusy(true);
    try {setList(await api('/quote-prices?'+new URLSearchParams({...filter,customer:append?values.customer||'':''})));}
    catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const load=async(item,line)=>{
    try {
      setError('');setBusy(true);
      const source=await api('/records/'+item.id);
      if(source.quotation?.edition!==item.edition) throw Error('原报价已更新，请重新查询');
      if(append){
        const units=doc.sources.contractOptions?.rows.filter(r=>r.values.optionType==='unit' && r.values.optionName===line.unit);
        if(units?.length!==1) throw Error('原单位已停用或重名，请核对单位资料');
        append({offerItem:line.name,offerSpec:line.spec,offerUnit:units[0].id,offerQty:line.qty,offerPrice:line.price});
      } else {
        let v={...values,_labels:{...values._labels}};
        for(const id of ['customer','issuer','project','projectType','briefNote']) {
          const f=doc.schema.fields.find(f=>f.id===id);
          if(!f || access(doc.schema,doc.permissionNode,f)!=='edit' || !Object.hasOwn(source.values,id)) continue;
          const value=source.values[id];
          if(f.type==='lookup') {
            const row=doc.sources[f.source]?.rows.find(r=>r.id===value);
            if(!row) throw Error(f.label+'不可引用，请先检查基础资料');
            v=lookupChange(f,value,v,doc.sources);
            v._labels={...v._labels,[id]:row.values[f.display]};
          } else v[id]=value;
        }
        if(!window.confirm('覆盖当前客户、报价单位、项目资料和要求？请复核人员和期限。原编号、附件、成本、审批及结案结果均不会复制。')) return;
        change(v);
      }
      setList(null);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const title=append?'历史单价':'复制历史报价';
  return <>
    <button className={append?'text-btn':'btn mini'} onClick={()=>{setList([]);search();}}>{title}</button>
    {list && <Dialog wide title={title} onClose={()=>{if(!busy)setList(null);}}>
      <div className="pilot-bar">
        {append && values.customer ? '当前客户' : <input aria-label="按客户或项目查询" placeholder="客户 / 项目 / 报价编号" value={filter.q} onChange={e=>setFilter({...filter,q:e.target.value})}/>}
        <input aria-label="查找历史产品" placeholder="产品名称或规格" value={filter.product} onChange={e=>setFilter({...filter,product:e.target.value})}/>
        <button className="btn" disabled={busy} onClick={search}>查询</button>
      </div>
      <p className="field-help">仅列出有权导出的最近 30 份匹配批准单。过期价格仅作参考，使用前请复核税别和数量。</p>
      <Issues items={error?[error]:[]}/>
      {busy?'正在读取…':!list.length?'没有符合条件的历史报价':list.map(q=><div className="price-hit" key={q.id}>
        <strong>{q.project} · {q.customer}</strong><span>{q.number} V{q.edition}　{q.date}　{q.tax} ¥{q.total}{q.until?' · 有效至 '+q.until:''}</span>
        {!append?<button className="btn mini" onClick={()=>load(q)}>复制备案资料</button>:q.lines.map((l,i)=>
          <div key={i}><span>{l.name}　{l.spec}　{l.qty} {l.unit}　¥{l.price} / {l.unit}</span>
          <button className="text-btn" onClick={()=>load(q,l)}>追加此行</button></div>)}
      </div>)}
    </Dialog>}
  </>;
}

export function PriceBatch({schema,node,table,data,rows,apply,selected,reset}) {
  const [mode,setMode]=useState(''),[by,setBy]=useState('');
  const costs=matchCostFields(schema,node) && !!data.lines?.length;
  const fromCost=mode==='markup';
  let draft, error;
  if(mode) try {
    draft=priceEdit(fromCost?data.lines:rows,selected,mode,by);
    if(fromCost && rows.length+draft.output.length>500) throw Error('合计超过 500 行，请分批办理');
  } catch(e){error=e.message;}
  function commit(){
    const out=fromCost ? [...rows,...draft.output.map(v=>({...defaultValues(table.columns),...v,_row:uid('row')}))] : draft.output;
    apply(out); reset(); setMode('');
  }
  function open(key){setMode(key);setBy('');}
  return <>
    {costs && <button className="text-btn" onClick={()=>open('markup')}>按成本加价</button>}
    {rows.length>0 && <button className="text-btn" disabled={!selected.size} onClick={()=>open('rate')}>批量调价（{selected.size}）</button>}
    {mode && <Dialog title={fromCost?'从成本明细生成报价':'批量调价'} onClose={()=>setMode('')} footer={
      <button className="btn primary" disabled={!!error} onClick={commit}>{fromCost?'追加到报价明细':'确认修改选中行'}</button>}>
      <p className="field-help">{fromCost?'按每行原始成本单价加价，保留已有报价行。不带入成本备注或内部编码。':'按当前单价调整，负数表示降价。预览后再应用。'}</p>
      <div className="pilot-bar">
        {fromCost?'加价比例（%）':<select aria-label="调价方式" value={mode} onChange={e=>setMode(e.target.value)}><option value="rate">增减比例（%）</option><option value="delta">增减单价（元）</option></select>}
        <input aria-label="调整数值" inputMode="decimal" autoFocus placeholder="输入数值" value={by} onChange={e=>setBy(e.target.value)}/>
      </div>
      {error && by && <Issues items={[error]}/>}
      {!error && <div className="price-scroll"><table className="pilot-table"><thead><tr><th>行</th><th>产品</th><th>{fromCost?'原成本':'原单价'}</th><th>新单价</th></tr></thead>
        <tbody>{draft.changed.map(r=><tr key={r.index}><td>{r.index}</td><td>{r.name}</td><td>{r.old}</td><td>{r.price}</td></tr>)}</tbody></table></div>}
    </Dialog>}
  </>;
}
