import {KIT_PLAN,KIT_SHIP,KIT_IN,KIT_OUT,kitStages,kitPrefix,codeList} from '../shared/kit.js';
import {businessTime} from '../shared/participants.js';
import {fail} from './store.mjs';
import {recordContent} from './record-content.mjs';
import {canCreate} from './kit-state.mjs';
import {requireFields,checkCrew,checkTime,allocateNumber,dayOf} from './kit-common.mjs';
import {finishOperation,returnOperation,returnDelivery,shippingDetails} from './kit-stages.mjs';
import {writeKitProgress} from './kit-ledger.mjs';
import {resolveSource,moveUnits} from './kit-units.mjs';

function validateCodes(text){
  const codes=codeList(text);
  if(!codes.length||codes.length>500)fail(422,'每次请登记 1 至 500 个柜子编码');
  if(new Set(codes).size!==codes.length)fail(422,'同一柜子编码不能重复录入');
  if(codes.some(k=>k.length>96||/[\u0000-\u001f\u007f]/u.test(k)))fail(422,'柜子编码格式不正确');
  return codes;
}

function issue(db,args,data){
  const {form,record,user,schema,stamp,previous,body,row}=args;
  if(!canCreate(db,user,form,schema))fail(403,'缺少成套选单和提交权限');
  const codes=validateCodes(data.codes);
  data.codes=codes.join('\n');
  data.applicant=row?.owner||user.id;
  let period=dayOf(stamp);
  if(form===KIT_PLAN){
    checkTime(data.due,'计划完工时间');
    if(data.ordered!=='yes'||Number(data.quantity)!==codes.length)fail(422,'生产数量必须等于逐台柜码数，请确认下单');
    for(const k of ['contract','product','name','customer','spec','cabinet']){
      data[k]=String(data[k]||'').trim();
      if(!data[k]||data[k].length>180)fail(422,'成套合同、需方、产品和规格资料须填写完整');
    }
  }else if(form===KIT_SHIP){
    checkTime(data.requestedAt,'要求到达时间');
    if(['address','contact','phone','packing'].some(k=>!String(data[k]||'').trim()))fail(422,'请填写收货信息和包装要求');
    data.decision='';data.reason='';
    period=data.requestedAt.slice(2,7).replace('-','');
  }else{
    data.requestedAt=businessTime(stamp);
    if(form===KIT_IN){
      data.warehouse=String(data.warehouse||'').trim();
      if(!data.warehouse||data.warehouse.length>100)fail(422,'请填写有效的成品仓库');
    }
  }
  data.quantity=String(codes.length);
  const link=resolveSource(db,args,data,codes,body.kitRef||previous._kitRef);
  data.number=allocateNumber(db,record,kitPrefix[form],period);
  return {...link,data,codes};
}

function transition(args,data){
  const {form,node,body,stamp,user}=args;
  if(body.action==='back'){
    if(form===KIT_PLAN)returnOperation(data,args);
    if(form===KIT_SHIP)returnDelivery(data,body.target);
    if(form===KIT_OUT||form===KIT_IN)data.confirm='';
  }else if(form===KIT_PLAN)finishOperation(data,args);
  else if(form===KIT_SHIP)shippingDetails(data,args);
  else{
    if(node.id!=='verify'||data.confirm!=='yes')fail(422,'请确认本次柜码清单');
    data.confirmedAt=businessTime(stamp);data.confirmedBy=user.id;data.confirmedQty=data.quantity;
  }
}
export function prepareKit(db,args){
  const {node,body,form,permissionNode,previous,record,row}=args;
  if(!node||!['submit','back'].includes(body.action))fail(403,'成套流程仅支持提交和规定的回退操作');
  requireFields(node,permissionNode);
  const old=db.prepare('SELECT * FROM kit_docs WHERE doc=?').get(record);
  if(row&&(!old||old.kind!==form||old.status==='done'))fail(409,'成套单据状态已变化，请刷新');
  if(row&&row.rev!==body.rev&&!(form===KIT_SHIP&&['drive','load','deliver','archive'].includes(node.id)))
    fail(409,'单据已更新，请重新核对');
  if(previous.postedAt&&body.action==='back'&&!['deliver','archive'].includes(node.id))fail(409,'装车后只能补正送达或装车信息');
  const data=body.action==='back'?structuredClone(previous):recordContent(db,args);
  if(['start','revise'].includes(node.id)&&body.action==='submit')
    return {old,...issue(db,args,data)};
  transition(args,data);
  return {data,codes:codeList(data.codes),old,source:old.source,line:old.line};
}

function progress(db,args,result,ended){
  const {form,node,body,previous}=args;
  const {data}=result,back=body.action==='back';
  let action,status;
  if(form===KIT_PLAN){
    const step=back?body.target:kitStages[kitStages.findIndex(([k])=>k===node.id)+1]?.[0];
    status=ended?'done':step==='start'?'returned':step;
    action=back?'kitBack':node.id==='start'?'kitPlan':'kit'+node.id[0].toUpperCase()+node.id.slice(1);
    if(ended&&!data.packAt)fail(409,'本批尚未完成包装');
  }else if(form!==KIT_SHIP){
    status=back?'returned':ended?'done':'pending';
    action=back?'kitReturn':form===KIT_IN?(ended?'kitIn':'kitHoldIn'):(ended?'kitChecked':'kitCheck');
  }else{
    const issued=!back&&['start','revise'].includes(node.id);
    const release=(back&&['start','revise'].includes(body.target))||(!back&&node.id==='approve'&&data.decision==='reject');
    const pending=db.prepare("SELECT node FROM flow_tasks WHERE record=? AND status='open'").all(args.record).map(x=>x.node);
    status=ended?'done':release?'returned':data.archivedAt?'driving':data.deliveredAt?'archive':
      data.postedAt?(pending.includes('load')?'correcting':'shipped'):
      pending.includes('approve')?'review':pending.includes('schedule')?'approved':pending.includes('logistics')?'logistics':'ready';
    if(ended&&(!data.postedAt||!data.archivedAt))fail(409,'成套装车或回单确认尚未完成');
    action=issued?'kitReserve':release?'kitRelease':!previous.postedAt&&data.postedAt?'kitPost':
      !back&&node.id==='deliver'?'kitDeliver':previous.postedAt&&(back||node.id==='load')?'kitCorrect':'kitProgress';
  }
  return {status,action};
}

export function commitKit(db,result,args,entered,ended){
  const {record,form,stamp}=args;
  const {data,source,line,old}=result;
  checkCrew(db,args,entered);
  const step=progress(db,args,result,ended);
  try{
    if(!old)db.prepare('INSERT INTO kit_docs(doc,number,kind,contract,source,line,status,updated) VALUES(?,?,?,?,?,?,?,?)')
      .run(record,data.number,form,data.contract,source||null,line||null,step.status,stamp);
    else if(!db.prepare('UPDATE kit_docs SET number=?,contract=?,source=?,line=?,status=?,updated=? WHERE doc=? AND status=?')
      .run(data.number,data.contract,source||null,line||null,step.status,stamp,record,old.status).changes)fail(409,'成套单据已更新');
    const lines=moveUnits(db,args,result,step);
    writeKitProgress(db,args,lines,{data,action:step.action});
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('成套单据、柜码、待办、库存和订单进度已整体回滚',{cause:e}),{status:503});
  }
}
