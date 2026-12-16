import {businessTime} from '../shared/participants.js';
import {branchName,materialNodes} from '../shared/materials.js';
import {fail} from './store.mjs';

export function returnMaterial(task,edit,data,body){
  const reason=typeof body.materialReason==='string'?body.materialReason.trim():'';
  if(!reason||reason.length>500)fail(422,'请填写 1 至 500 字的物料退回原因');
  const branch=task.node;
  data._materialEdits={...data._materialEdits,[edit.id]:{branch,reason}};
  if(branch==='powder')data.powderArrived='';
  else {data.materialInStock='';data.notPurchasedReason='';}
  const state={...data._supply,[branch]:'rework'};
  delete state[branch+'At'];
  data._supply=state;
  return branchName(branch)+'补正';
}

export function materialTargets(targets,correction){
  if(!correction)return targets;
  const allowed=correction.branch==='powder'?['powder','end']:['purchasePrint','purchase','end'];
  const next=targets.filter(n=>allowed.includes(n.id));
  if(!next.length)fail(422,'补正后未匹配本分支出口，请核对申报选项');
  return next;
}

// Only submitted answers contribute to order progress. During a save or a sibling
// action, values in the form may already contain an unsubmitted draft.
export function submitMaterial(node,task,data,stamp,targets,correction){
  if(!materialNodes.includes(node))return;
  const at=businessTime(stamp),state={...data._supply};
  if(node==='materials'){
    const handlePurchase=!correction||correction.branch==='purchase';
    const handlePowder=!correction||correction.branch==='powder';
    // A sibling correction may already have a saved (not submitted) change of choice.
    const powder=handlePowder?data.nonstandard==='yes':state.powder!=='none';
    const early=handlePurchase?data.earlyPurchase==='yes':state.purchase!=='none';
    if(correction){
      data._materialEdits={...data._materialEdits};
      delete data._materialEdits[task.id];
    }
    if(handlePowder){
      state.powder=powder?'powderPending':'none';
      delete state.powderAt;
      data.powderArrived='';
      if(!powder)data.powderDetails='';
    }
    if(handlePurchase){
      state.purchase=targets.some(n=>n.id==='purchasePrint')?'print':
        targets.some(n=>n.id==='purchase')?'pending':early?'registered':'none';
      delete state.purchaseAt;
      data.materialInStock='';data.notPurchasedReason='';
      if(!early)data.earlyMaterials=[];
      state.lines=data.earlyMaterials?.length||0;
    }
    const hasRequest=powder||early;
    if(!hasRequest&&!Object.keys(data._materialEdits||{}).length)data.materialsDue='';
    if(data.materialsDue){
      const day=data.materialsDue;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)
        fail(422,'需求时间请填写有效日期');
    }
    data.purchaseRequestedAt=hasRequest?(data.purchaseRequestedAt||at.slice(0,10)):'';
    state.requested=data.purchaseRequestedAt;
    state.due=data.materialsDue||'';
    state.reportedAt=at;
  }else if(node==='powder'){
    state.powder=data.powderArrived||'unconfirmed';
    state.powderAt=at;
  }else if(node==='purchasePrint'){
    if(data.earlyPurchase)fail(409,'原采购单打印仅适用于提前采购为空的申请');
    state.purchase='pending';
  }else if(node==='purchase'){
    if(!['stored','skip'].includes(data.materialInStock))fail(422,'请确认入库或不采购');
    state.purchase=data.materialInStock;
    state.purchaseAt=at;
  }
  data._supply=state;
}

export function supplySnapshot(body){
  const s=body._supply;
  if(!s)return {materialStage:'waiting'};
  return {
    materialStage:s.purchase==='rework'||s.powder==='rework'?'rework':'reported',
    purchaseStage:s.purchase,powderStage:s.powder,requestedDay:s.requested,
    requirementDay:s.due,materialLines:s.lines,materialSubmittedAt:s.reportedAt,
    purchaseHandledAt:s.purchaseAt,powderHandledAt:s.powderAt,
  };
}

export function visibleSupply(header,ctx){
  if(!header?.materialStage||!ctx.metadata('sysTask'))return;
  const view=k=>ctx.node.permissions[k]&&ctx.node.permissions[k]!=='hide';
  const purchase=view('earlyPurchase')||view('materialInStock');
  const powder=view('nonstandard')||view('powderArrived');
  return {stage:header.materialStage,
    ...(purchase&&{purchase:header.purchaseStage}),
    ...(powder&&{powder:header.powderStage}),
    ...(view('earlyMaterials')&&{count:header.materialLines}),
    ...(view('materialsDue')&&{due:header.requirementDay})};
}
