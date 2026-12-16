import Decimal from 'decimal.js';
import {stagePath} from '../shared/workshop.js';

const Qty=Decimal.clone({precision:80});
const last=(a,b)=>a>b?a:b;
export function progressOf(body){
  if(!body._workshop)return null;
  // A checkbox can be saved without completing a task. Only server stamps count.
  const steps=stagePath(body.jobType).map(id=>({id,at:body[id+'At']||'',quantity:body[id+'At']?body[id+'Qty']:'0'}));
  return {steps,finished:body.packAt?body.finishedQty:'0',rework:body._workshop.rework?.target||''};
}

export function summarize(batches){
  if(!batches.some(b=>b.progress))return null;
  const totals={},times={cutAt:'',weldAt:'',sprayAt:'',assemblyAt:'',inspectionAt:''};
  let packages=0;
  for(const b of batches){
    if(!b.progress)continue;
    const {steps}=b.progress;
    for(const {id,at,quantity} of steps){
      if(!at)continue;
      const old=totals[id];
      totals[id]={at:last(old?.at||'',at),quantity:new Qty(old?.quantity||0).plus(quantity).toFixed()};
      if(id==='pack')packages++;
    }
    const cuts=steps.filter(t=>t.id==='installCut'||t.id==='weldCut');
    if(cuts.length&&cuts.every(c=>c.at))times.cutAt=cuts.reduce((t,c)=>last(t,c.at),times.cutAt);
  }
  for(const id of ['weld','spray','assembly','inspect'])times[id==='inspect'?'inspectionAt':id+'At']=totals[id]?.at||'';
  return {times,totals,finished:totals.pack?.quantity||'0',packages};
}

// Restrict completion details to the stages visible to the current assignee.
// Authorised planners and the original applicant can trace the full batch.
export function workshopView(s,body,ctx,user){
  if(!s.production?.workshop||!ctx.metadata('sysTask')||!ctx.metadata('sysPhase'))return;
  const progress=progressOf(body);
  const view={};
  const p=ctx.node.permissions;
  if(!progress||p.quantity==='hide')return view;
  const full=ctx.relation.own||ctx.canManage;
  if(full)Object.assign(view,progress);
  const issue=body._workshop.rework;
  if(issue&&(full||ctx.canAct||issue.actor===user.id))view.correction=issue;
  return view;
}
