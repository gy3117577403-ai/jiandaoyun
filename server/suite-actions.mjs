import {createHash,randomUUID} from 'node:crypto';
import {transaction,now} from './store.mjs';
import {hasRole} from '../shared/participants.js';
import {operations,roles,labels,optional,moneyKinds,auxKinds} from '../shared/life.js';
import {one,all,exec,n,json,read,check,quantity,money,elevated,commercial,canStart,facts,overview,admin} from './suite-state.mjs';
import {auxStart,auxStep,replacement,parts,allocate,registerMoney,closable} from './suite-finance.mjs';
import {linkQuote,amendment,plan,inventory,refresh,audit} from './suite-operations.mjs';
import {unified} from './suite-db.mjs';

function fields(data,keys,required=keys.filter(k=>!optional.includes(k))){
  check(data&&typeof data==='object'&&!Array.isArray(data),'表单内容无效',422);
  const out={};
  for(const [key,v] of Object.entries(data)){
    check(keys.includes(key)&&typeof v==='string'&&v.length<=(key==='codes'?24000:600),'字段无权修改或内容过长',422);
    if(v.trim())out[key]=v.trim();
  }
  for(const k of required)check(out[k],'请填写'+labels[k],422);
  return out;
}
function event(db,j,u,action,stage,note,details){
  exec(db,'INSERT INTO suite_events(job,actor,action,stage,note,stamp,details) VALUES(?,?,?,?,?,?,?)',
    j.id,u.id,action,stage,note,j.updated,details?json(details):null);
}
const job=r=>({...r,route:read(r.route),payload:read(r.payload)});
const critical=['change','cancel','scrap','reverse','kitScrap','kitReverse','plan','kitPlan','close','allocate','parts'];
const eligible=(u,j,s)=>hasRole(u,s.role)&&(!s.person||s.person===u.id)&&!(s.role==='a1Review'&&j.owner===u.id)&&
  (j.owner!==u.id||!critical.includes(j.kind));
function configured(db,k){
  const row=one(db,'SELECT * FROM suite_routes WHERE kind=?',k);
  return {rev:row?.rev||0,route:operations[k].route.map((s,i)=>({...s,person:row?read(row.route)[i]:''}))};
}
function routeFor(db,j,before){
  let route=configured(db,j.kind).route;
  if(['change','cancel'].includes(j.kind)&&before.every(x=>n(x.price).eq(x.oldPrice)&&n(x.subtotal).eq(x.oldSubtotal)))route=route.slice(0,1);
  if(j.kind==='repair'&&!j.payload.part)route=route.filter(s=>!['配件出库','发货通知'].includes(s.label));
  return route;
}
function staffed(u,j){
  for(const s of j.route.slice(j.step)){
    check(u.directory.some(m=>m.active&&eligible(m,j,s)),s.label+'缺少可办理的在岗人员，请检查岗位配置');
  }
}
function applyBusiness(db,j,u,c,l,apply){
  const k=j.kind;
  if(auxKinds.includes(k))return;
  if(k==='resend')return replacement(db,c,j,apply?'confirm':'request');
  if(k==='parts')return parts(db,j,apply);
  if(k==='allocate'){
    const target=allocate(db,j,c,apply);
    if(apply)refresh(db,target,j,u);
    return {number:target.number};
  }
  if(k==='change'||k==='cancel')return amendment(db,c,l,j,u,apply);
  if(k==='plan'||k==='kitPlan')return plan(db,c,l,j,u,apply);
  if(k==='rectify'){
    quantity(j.payload.qty);check(l.plans.some(x=>x.id===j.payload.batch&&x.phase!=='stopped'),'整改批次不存在或已撤销');
    if(apply)audit(db,c,j,u);
    return;
  }
  if(k==='close'){
    closable(db,c,j);
    if(apply)exec(db,'INSERT INTO suite_closed VALUES(?,?,?)',c.id,j.id,j.updated);
    return {total:c.total};
  }
  if(k==='link')return linkQuote(db,c,j,u);
  if(moneyKinds.includes(k))return registerMoney(db,c,j,u);
  return inventory(db,c,l,j,u,apply);
}
function save(db,j,first){
  if(first)exec(db,'INSERT INTO suite_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',j.id,j.kind,j.source,j.line,j.owner,j.step,json(j.route),json(j.payload),j.status,j.rev,j.created,j.updated);
  else exec(db,'UPDATE suite_jobs SET payload=?,step=?,route=?,status=?,rev=?,updated=? WHERE id=?',json(j.payload),j.step,json(j.route),j.status,j.rev,j.updated,j.id);
  return {id:j.id,rev:j.rev,status:j.status,source:j.source,step:j.step};
}
const hasImpact=(db,j)=>!!j.payload.tracking||!!j.payload.evidence||!!one(db,"SELECT 1 FROM suite_moves WHERE job=? AND kind='consume'",j.id);
function create(db,u,b){
  check(Object.hasOwn(operations,b.kind),'未知业务',422);
  const op=operations[b.kind],id=randomUUID(),k=b.kind,t=now();
  const isNew=op.scope==='new';
  const c=!isNew&&typeof b.source==='string'?facts(db,b.source):null;
  const l=op.scope==='line'?c?.lines.find(x=>x.id===b.line):null;
  check(canStart(u,k,c,l),'该岗位、订单状态或来源行不允许发起该业务',403);
  if(c&&b.snapshot!==undefined)check(c.head.rev===b.snapshot,'订单已有更新，请重新核对');
  const p=fields(b.payload,op.fields),j={id,kind:k,source:c?.id||id,line:l?.id||null,owner:u.id,step:0,payload:p,status:'open',rev:1,created:t,updated:t};
  if(c&&k==='resend')check(!one(db,"SELECT 1 FROM suite_jobs WHERE source=? AND kind='resend' AND status IN ('open','returned')",c.id),'已有配件补发待办');
  if(c&&k==='cancel')check(!one(db,"SELECT 1 FROM suite_jobs WHERE source=? AND status IN ('open','returned')",c.id),'待办需处理完成或撤销后才能整单取消');
  if(c&&one(db,"SELECT 1 FROM suite_jobs WHERE source=? AND kind='cancel' AND status='open'",c.id))check(false,'整单取消审核中');
  if(c&&['change','cancel','close','plan','kitPlan','direct'].includes(k)){
    const block=['change','cancel','close'].includes(k)?['change','cancel','close']:[k];
    const jobs=all(db,"SELECT kind,line,payload FROM suite_jobs WHERE source=? AND status IN ('open','returned')",c.id);
    check(!jobs.some(x=>block.includes(x.kind)&&(!p.batch||read(x.payload).batch===p.batch)),'已有同类审批，请先处理原申请');
  }
  const before=auxKinds.includes(k)?auxStart(db,j,u):applyBusiness(db,j,u,c,l,!op.route.length);
  j.route=routeFor(db,j,before);
  staffed(u,j);
  if(!j.route.length)j.status='done';
  const result=save(db,j,true);
  event(db,j,u,'submit',op.label,p.reason,before);return result;
}
function existing(db,u,b){
  const r=one(db,'SELECT * FROM suite_jobs WHERE id=?',b.id);
  check(r,'业务不存在',404);
  const j=job(r),s=j.route[j.step],k=j.kind;
  check(j.rev===b.rev&&['open','returned'].includes(j.status),'该待办已更新，请刷新');
  const note=typeof b.note==='string'?b.note.trim().slice(0,600):'';
  const owner=u.id===j.owner;
  const aux=auxKinds.includes(k),attached=!aux&&k!=='parts';
  const c=attached?facts(db,j.source):null,l=j.line&&c?.lines.find(x=>x.id===j.line);
  check(b.action==='withdraw'||!attached||c&&!c.closed&&!c.canceled&&(!j.line||l),'关联订单状态已变更');
  j.rev++;j.updated=now();
  let details;
  if(b.action==='withdraw'){
    check(owner&&!hasImpact(db,j)&&(!aux||j.step===0||j.status==='returned'),'仅发起人可撤销未执行的业务',403);
    j.status='withdrawn';
    if(aux)exec(db,"UPDATE suite_aux SET phase='withdrawn',rev=rev+1,stamp=? WHERE id=?",j.updated,j.id);
  }else if(j.status==='returned'){
    check(owner&&b.action==='resubmit'&&hasRole(u,operations[k].role),'仅原发起人可补正',403);
    const keys=operations[k].fields.filter(x=>!aux||!['supplier','buyer'].includes(x));
    const patch=fields(b.patch||{},keys,[]);
    const initial=operations[k].fields;
    j.payload=fields({...Object.fromEntries(Object.entries(j.payload).filter(([f])=>initial.includes(f))),...patch},initial);
    j.step=0;j.status='open';
    if(aux){
      const old=read(one(db,'SELECT body FROM suite_aux WHERE id=?',j.id).body);
      quantity(j.payload.qty,true);
      if(k!=='reserve'){
        money(j.payload.price,true);
        if(j.payload.part)quantity(k==='accessory'?j.payload.qty:j.payload.partQty,true);
        else check(k==='repair'&&!j.payload.partQty,'请按配件实际用量填写',422);
      }
      const body={...j.payload,customer:old.customer,issuer:old.issuer};
      if(k==='accessory')body.partQty=j.payload.qty;
      exec(db,"UPDATE suite_aux SET body=?,phase='active',stamp=?,rev=rev+1 WHERE id=?",json(body),j.updated,j.id);
    }else details=applyBusiness(db,j,u,c,l,false);
    j.route=routeFor(db,j,details);staffed(u,j);
  }else{
    check(eligible(u,j,s),'非本岗位待办或不能自审',403);
    check(!['repair','accessory','reserve','direct','return'].includes(k)||s.role!=='a1Review'||!owner,'不能审核本人申请',403);
    if(b.action==='return'){
      check(note,'请说明退回理由',422);
      check(!hasImpact(db,j)&&(!aux||j.step===0||!j.payload.tracking&&!j.payload.evidence)&&
        !(k==='direct'&&j.payload.tracking),'已发生实物交接，不能退回重做');
      j.status='returned';
      if(aux)exec(db,"UPDATE suite_aux SET phase='returned',rev=rev+1,stamp=? WHERE id=?",j.updated,j.id);
    }else{
      check(b.action==='approve','无效的办理方式',422);
      if(critical.includes(k)&&j.step>0)check(!one(db,"SELECT 1 FROM suite_events WHERE job=? AND actor=? AND action='approve' AND id>COALESCE((SELECT MAX(id) FROM suite_events WHERE job=? AND action='resubmit'),0)",j.id,u.id,j.id),'同一人员不能兼审两个环节',403);
      const patch=fields(b.patch||{},s.fields,s.fields);
      j.payload={...j.payload,...patch};
      j.step++;
      if(j.step===j.route.length)j.status='done';
      else staffed(u,j);
      if(k==='resend'&&s.role==='a1SheetStock')replacement(db,c,j,'issue');
      if(aux)auxStep(db,j,s);
      else if(j.status==='done'){
        details=applyBusiness(db,j,u,c,l,true);
        if(k==='change'||k==='cancel'){
          const before=read(one(db,"SELECT details FROM suite_events WHERE job=? AND action IN ('submit','resubmit') ORDER BY id DESC LIMIT 1",j.id).details);
          check(json(before)===json(details),'原数量或价格已变化，请退回重提');
        }
      }
    }
  }
  event(db,j,u,b.action,s?.label||operations[k].label,note,details);
  return save(db,j,false);
}
function desk(db,u){
  const out=overview(db,u),seen=new Map(out.contracts.map(x=>[x.id,x]));
  out.jobs=[];
  for(const row of all(db,'SELECT * FROM suite_jobs ORDER BY updated DESC,rowid DESC')){
    const j=job(row),c=seen.get(j.source),mine=j.owner===u.id,s=j.route[j.step],handler=j.route.some(x=>eligible(u,j,x));
    if(!(elevated(u)||mine||handler||c?.money&&hasRole(u,'sales')))continue;
    const canAct=j.status==='open'&&eligible(u,j,s);
    const history=all(db,'SELECT * FROM suite_events WHERE job=? ORDER BY id',j.id);
    const full=elevated(u)||mine||!!c?.money;
    if(!full){
      for(const f of ['price','newPrice','amount','tax','externalNo'])delete j.payload[f];
      for(const e of history){e.details=null;if(e.actor!==u.id)e.note=''}
    }
    const canReturn=canAct&&!hasImpact(db,j);
    out.jobs.push({...j,canReturn,history:history.map(e=>({...e,details:e.details&&read(e.details)})),canAct,mine,
      canWithdraw:mine&&['open','returned'].includes(j.status)&&!hasImpact(db,j)&&(!auxKinds.includes(j.kind)||j.step===0||j.status==='returned')});
  }
  if(admin(u))out.routes=Object.fromEntries(Object.keys(operations).filter(k=>operations[k].route.length).map(k=>[k,configured(db,k)]));
  return out;
}
export function registerSuite(app,db){
  if(!unified(db))return;
  app.get('/api/life',(req,res)=>res.json(desk(db,req.user)));
  app.post('/api/life',(req,res)=>res.json(transaction(db,()=>{
    const b=req.body,u=req.user;
    check(typeof b?.token==='string'&&/^[a-zA-Z0-9_-]{12,100}$/.test(b.token),'缺少有效提交标识',422);
    const digest=createHash('sha256').update(json(b)).digest('hex');
    const old=one(db,'SELECT * FROM suite_requests WHERE actor=? AND token=?',u.id,b.token);
    if(old){check(digest===old.digest,'重试内容与原提交不同');return read(old.result)}
    const result=typeof b.id==='string'?existing(db,u,b):create(db,u,b);
    exec(db,'INSERT INTO suite_requests VALUES(?,?,?,?)',u.id,b.token,digest,json(result));return result;
  })));
  app.put('/api/life/routes',(req,res)=>res.json(transaction(db,()=>{
    const {kind,rev,people}=req.body,u=req.user;
    check(admin(u),'仅管理员可配置',403);
    check(Object.hasOwn(operations,kind)&&Array.isArray(people),'路由无效',422);
    const prev=configured(db,kind);
    check(prev.rev===rev&&people.length===prev.route.length,'配置有更新');
    for(const [i,s] of prev.route.entries())check(u.directory.some(m=>m.active&&hasRole(m,s.role)&&(!people[i]||people[i]===m.id)),roles[s.role]+'岗位不符');
    exec(db,'INSERT INTO suite_routes VALUES(?,?,?,?,?) ON CONFLICT(kind) DO UPDATE SET route=excluded.route,rev=excluded.rev,actor=excluded.actor,stamp=excluded.stamp',kind,rev+1,json(people),u.id,now());
    return configured(db,kind);
  })));
}
