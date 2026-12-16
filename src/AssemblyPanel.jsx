import React,{useState,useEffect} from 'react';
import Decimal from 'decimal.js';
import {upperRmb} from '../shared/registration.js';
import {api,Issues,Dialog} from './ui.jsx';
import {A2,INTERNAL,cutCodes} from '../shared/assembly.js';
import './production.css';
import './kit.css';
import './assembly.css';

export function AssemblyRule({schema,onChange,onClose}){
  const [enabled,set]=useState(schema.assembly.enabled);
  const id=schema.assembly.id;
  return <Dialog title="成套订单规则" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" onClick={()=>{onChange({...schema,assembly:{...schema.assembly,enabled}});onClose()}}>应用到设计稿</button>
  </>}>
    <div className="pp-settings">
      <h3>{schema.title}</h3>
      <label><input type="checkbox" checked={enabled} onChange={e=>set(e.target.checked)}/> 允许发起新单</label>
      <p>{id===A2?'合同评审通过后逐行建账。普通单跳过原站仅指定已离职提交人的总经理、通知与财务支路。技术负责人按柜码分批下内部单，设计完成与 C3 收货都确认后才能投产。':
        id===INTERNAL&&schema.assembly.internal?'按成套行分批下内部单。内部单全部办结后进入钣金设计与排产，免设计只免确认。包装、实收后才能转序。':
        id===INTERNAL?'仅合同指定的成套技术负责人可下单。一张内部单只占用一个订单行的柜码。按提前采购和非标喷塑分支确认，全部办结才可转序。':
        schema.assembly.internal?'每批限同一内部单的实收柜码，申请锁库，发错重送保留锁定，成套收货后扣库。C1 独立核算。':
        '每批来自同一张已办结的钣金内部单。先送货再收货，未收到或发错时退回原交货人重送，保留柜码占用，不计入收货。C1 独立核算。'}</p>
      <p>在设计器中设置字段、办理岗位和抄送对象。发布后在途单据保留原版本。报价“已下单”仍待核，当前不回写。</p>
    </div>
  </Dialog>;
}

export function CabinetSelection({codes,selected,onChange,disabled}){
  const selectedSet=new Set(selected);
  return <div className="a2-chooser">
    <div className="kit-pick-head"><strong>已选 {selected.length} / {codes.length} 台</strong>
      <button type="button" className="text-btn" disabled={disabled||!codes.length} onClick={()=>onChange(selected.length===codes.length?[]:codes)}>
        {selected.length===codes.length?'清空选择':'全选本批'}</button></div>
    <div>{codes.map(c=><label key={c} className={selectedSet.has(c)?'checked':''}>
      <input type="checkbox" checked={selectedSet.has(c)} disabled={disabled}
        onChange={e=>onChange(e.target.checked?[...selected,c]:selected.filter(k=>k!==c))}/>{c}
    </label>)}</div>
  </div>;
}

function pick(v,{ref,codes,line,source,...fields}){
  return {...v,...fields,_assemblyRef:ref,codes:'',quantity:'',sheetTotal:'',amountWords:''};
}
export function AssemblyPicker({doc,route,values:v,change,busy}){
  const [rows,set]=useState(null),[rev,refresh]=useState(0),[error,fail]=useState('');
  const internal=doc.form===INTERNAL;
  useEffect(()=>{
    let live=true;set(null);fail('');
    api('/assembly/options/'+doc.form).then(list=>{
      if(!live)return;
      set(list);
      if(!doc.id&&!v._assemblyRef&&route.task&&!rev){
        const hit=list.find(x=>x.ref===route.task);
        if(hit)change(pick(v,hit));else fail('原来源已不可用，请刷新台账。');
      }
    }).catch(e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[doc.id,doc.rev,doc.form,rev]);
  const selected=cutCodes(v.codes),source=rows?.find(r=>r.ref===v._assemblyRef);
  const n=String(selected.length||'');
  useEffect(()=>{
    if(!source||busy)return;
    const sheetTotal=n?new Decimal(source.sheetPrice).times(n).toFixed(2):'';
    let amountWords='';
    if(sheetTotal)try{amountWords=upperRmb(sheetTotal)}catch{amountWords='金额超出范围'}
    if((v.quantity||'')!==n||v.sheetTotal!==sheetTotal)change({...v,quantity:n,sheetTotal,amountWords});
  },[n,source,busy]);
  return <section className="pp-panel kit-pick">
    <div className="kit-pick-head"><strong>{internal?'从本人负责的成套订单选柜':doc.schema.assembly.internal?'从内部实收库存选柜':'从已办结的钣金内部单选柜'}</strong>
      <button className="text-btn" disabled={busy} onClick={()=>refresh(i=>i+1)}>刷新余量</button>
    </div>
    <Issues items={error?[error]:[]}/>
    {!rows&&!error?<p>读取可选柜码…</p>:!rows?.length?<p className="kit-warn">{internal?'暂无可下单柜码。请先完成合同评审和成套技术分配。':doc.schema.assembly.internal?'暂无可转序柜码。请在钣金生产完成包装后，由仓库确认实收。':'暂无可转序柜码。请先完成内部单的设计分配和物料审批。'}</p>:
      <label>{internal?'合同与产品编码':'内部订单与产品编码'}
        <select value={v._assemblyRef||''} disabled={busy||!!doc.id} onChange={e=>change(pick(v,rows.find(r=>r.ref===e.target.value)))}>
          <option value="" disabled>选择来源</option>
          {rows.map(r=><option key={r.ref} value={r.ref}>{r.internalNo||r.contractNo} · {r.productCode} · {r.itemName} · 可选 {r.codes.length} 台</option>)}
        </select>
      </label>}
    {v._assemblyRef&&rows&&!source&&<p className="kit-warn">此批柜码已被其他单据占用，请返回台账核对。</p>}
    {source&&<>
      <p>{source.customer}　{source.cabinet} · {source.spec}　按产品编码分批办理，一柜一套。</p>
      {!internal&&doc.schema.assembly.internal&&<p>申请时锁定所选库存，发错重送保持锁定，成套确认收货后扣库。</p>}
      <CabinetSelection codes={source.codes} selected={selected} disabled={busy}
        onChange={list=>change({...v,codes:list.join('\n'),quantity:String(list.length||'')})}/>
      {(new Set(selected).size!==selected.length||selected.some(c=>!source.codes.includes(c)))&&
        <p className="kit-warn">请移除重复或不在本批次的柜码。</p>}
    </>}
  </section>;
}
