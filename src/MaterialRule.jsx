import React,{useState} from 'react';
import {configureMaterials,checkMaterials,materialDefaults} from '../shared/materials.js';
import {Dialog,Issues} from './ui.jsx';
import './materials.css';

export default function MaterialRule({schema,onChange,onClose}){
  const [rule,set]=useState(()=>schema.materialRule||materialDefaults());
  let next,errors=[];
  try{next=configureMaterials(schema,rule);errors=checkMaterials(next,'a1-contract');}
  catch{errors=['缺少 A1 物料申购字段，请先恢复 V26 的设计。'];}
  const option=(id,label,help)=><label className="ma-option">
    <input type="checkbox" checked={rule[id]} onChange={e=>set({...rule,[id]:e.target.checked})}/>
    <span>{label}<small>{help}</small></span></label>;
  return <Dialog wide title="物料申购与订单进度" onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" disabled={errors.length>0} onClick={()=>{onChange(next);onClose();}}>应用到设计稿</button>
  </>}>
    <div className="ma-settings">
      <h3>A1 V26 · 原流程</h3>
      <p>技术负责人或离职后续负责人申报。非标喷塑选“是”时，交钣金半成品检验岗确认，采购由钣金采购负责人办理。</p>
      <p className="ma-warning">采购单打印只在“提前采购”为空时触发。该字段在申报时必填，正常填写不会进入打印节点。</p>
      <h3>独立站扩展</h3>
      {option('directPurchase','提前采购为“是”时，另发采购确认待办','在流程图增加申报到采购确认的直接连线。可与非标塑粉同时办理，保留原打印连线。')}
      {option('branchReturn','允许采购和塑粉分别退回技术员补正','只重办退回的分支。共用需求日期在两支同时需要时锁定。')}
      {option('progress','同步申报、采购和塑粉状态到订单','使用订单同步的同一事务，记录变更前后值。暂存不推进进度，未填到货结果不会显示已到货。')}
      <p>采购申请模板用于物料计划申报、采购单打印、采购确认三个节点。图纸、金额与审批意见均不进入模板。</p>
      <Issues items={errors}/>
      <small>保存并发布后只对新合同生效，原合同沿用原版本。</small>
    </div>
  </Dialog>;
}
