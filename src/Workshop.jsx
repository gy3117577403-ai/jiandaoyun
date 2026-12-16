import React from 'react';
import {Check,RotateCcw} from 'lucide-react';
import {stages,stageIds} from '../shared/workshop.js';
import {jobTypes} from '../shared/production.js';
import './production.css';

const date=t=>t?.replace('T',' ');
const label=id=>stages[id]?.label;
export function batchLabel(b){
  if(!b.progress)return b.phase==='done'?'首道结束':'已下单';
  if(b.phase==='done')return '包装完工';
  if(b.progress.rework)return '返工 / 复检 · '+label(b.progress.rework);
  return '生产中';
}

export function WorkshopTotals({group,unit}){
  if(!group)return null;
  const rows=stageIds.filter(k=>group.totals[k]);
  return <div className="ws-totals">
    <strong>同组已包装 {group.finished} {unit} · {group.packages} 批</strong>
    {rows.length>0&&<details><summary>累计工序数量与最近完成时间</summary>
      <dl>{rows.map(id=><div key={id}><dt>{label(id)}</dt>
        <dd>{group.totals[id].quantity} {unit} · {date(group.totals[id].at)}</dd></div>)}</dl>
    </details>}
  </div>;
}

const notes={
  installBend:'按图纸、技术要求完成折弯。双支生产需等焊接也完成后才能一起送检。',
  weldBend:'确认后派给焊接班组。返工时也须重新焊接。',
  weld:'焊接和安装件折弯都完成后，本批一起送检。',
  spray:'核对颜色和图纸，填写喷涂面积，上传喷塑单。送喷涂时间同时记作喷涂到货完成时间。',
  assembly:'装配确认后送成品检验。返工时也须重新送检。',
  inspect:'确认通过后派给包装岗位，本步不计完工。',
  pack:'请核对包装及整批数量。正式提交后才将本批下单数计入完工。'
};
function Progress({steps,pending,unit}){
  const active=new Set(pending.map(t=>t.node));
  return <ol className="ws-steps">{steps.map(s=>{
    const waiting=active.has(s.id);
    return <li key={s.id} className={s.at?'complete':waiting?'waiting':''}>
      <span>{s.at&&<Check size={14}/>}{label(s.id)}</span>
      <small>{s.at?s.quantity+' '+(unit||'')+' · '+date(s.at):waiting?'待办理':'未到达'}</small>
    </li>;
  })}</ol>;
}
export function WorkshopGuide({doc,navigate}){
  const v=doc.values||{},current=doc.canAct?doc.permissionNode?.id:null;
  const {steps,correction}=doc.workshop||{},pending=doc.pendingTasks||[];
  const done=doc.phase==='done';
  return <section className="pp-panel">
    <div className="pp-row"><strong>{done?'本批已包装完工':label(current)||'生产进度'}</strong>
      {steps&&<span>已完成 {steps.filter(s=>s.at).length} / {steps.length} 道工序</span>}</div>
    <p>{[v.planNo,v.number,v.name,v.spec,v.quantity&&v.quantity+' '+(v.unit||''),jobTypes[v.jobType],v.due&&'计划完工 '+v.due].filter(Boolean).join('　')}</p>
    {correction&&<div className="ws-return" role="status">
      <strong><RotateCcw size={15}/> {current===correction.from?'返工复检':'返工跟进'} · {label(correction.from)} → {label(correction.target)}</strong>
      <p>{correction.reason}</p><small>{date(correction.at)}　须由原检验工序再次确认</small>
    </div>}
    {label(current)&&<p>{notes[current]||'请核对产品、规格、工单数量和备注，完成本工序后提交。'}</p>}
    {steps&&<Progress steps={steps} pending={pending} unit={v.unit}/>}
    {v.affected&&<p>本批关联产品　{v.affected}　同组各行共享进度，数量只统计一次。</p>}
    {doc.productionSource&&<div className="pp-row"><button className="text-btn" onClick={()=>navigate('production/source/'+doc.productionSource.line)}>核对来源订单及各批次</button>
      {doc.productionSource.open&&<button className="text-btn" onClick={()=>navigate('record/'+doc.productionSource.source)}>查看原合同</button>}</div>}
  </section>;
}
