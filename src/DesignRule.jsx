import React,{useState} from 'react';
import {Dialog,Issues} from './ui.jsx';
import {DESIGN,designDefaults,designMatch,designTargets,checkDesignRule} from '../shared/design-confirm.js';
import './design-work.css';

export default function DesignRule({schema,onChange,onClose}){
  const [r,set]=useState(()=>schema.designSync||designDefaults());
  const internal=schema.source?.internalTarget==='a2-internal';
  const patch=v=>set({...r,...v});
  const next={...schema,designSync:r};
  const issues=checkDesignRule(next,DESIGN);
  const toggle=(id,title)=><label><input type="checkbox" checked={r[id]} onChange={e=>patch({[id]:e.target.checked})}/>{title}</label>;
  return <Dialog title="设计确认与进度回写" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" disabled={!!issues.length} onClick={()=>{onChange(next);onClose();}}>应用到设计稿</button></>}>
    <div className="dc-rule">
      <div className="dc-strip"><strong>{internal?'外单及内部单':'A1'}设计分配 → 钣金设计确认单 → 订单进度</strong>{toggle('enabled','启用设计确认')}</div>
      <p>外单由主管分配后，指定技术人员和有权主管可选择生效、非历史且净数量大于 0 的待设计明细。暂存不回写。</p>
      {internal&&<p>内部单办结后，仅指定钣金技术员可提交确认。按内部订单编号更新柜体规格、组合键和设计进度，成套产品规格保持原值。主管可在排产前退回。免设计只跳过确认。</p>}
      <label>匹配方式<select value={r.match} onChange={e=>patch({match:e.target.value})}>
        {Object.entries(designMatch).map(([v,t])=><option key={v} value={v}>{t}</option>)}
      </select></label>
      <p>{r.match==='group'?'使用原订单号、名称、柜型、规格组成的键查找全部匹配行。影响未选行时，提交人须先确认范围。':'本站扩展。仅更新本次勾选的来源行，不联动同规格的其他行。'}</p>
      <div className="dc-options">{toggle('allowReturn','允许主管退回已确认的设计（本站扩展）')}{toggle('requireDrawing','每行必须上传图纸')}</div>
      <Issues items={issues}/>
      {internal&&<strong>外部订单回写范围</strong>}
      <table className="pilot-table"><thead><tr><th>写入内容</th><th>写入范围</th><th>规则</th></tr></thead>
        <tbody>{designTargets.map(([k,t,v])=><tr key={k}><td>{k}</td><td>{r.match==='line'?t.replace('全部匹配行','选中行'):t}</td><td>{v}</td></tr>)}</tbody>
      </table>
      <p>保存并发布后对新确认单生效。退回按原确认版本恢复，记录原因和修订历史。不改报价、金额及其他审批待办。</p>
    </div>
  </Dialog>;
}
