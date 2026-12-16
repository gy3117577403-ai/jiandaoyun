import {unified} from './suite-db.mjs';
import {internalSource,hasInternal} from './internal-sheet.mjs';
import {INTERNAL} from '../shared/assembly.js';
import Decimal from 'decimal.js';
import {createHash} from 'node:crypto';
import {PRODUCTION,productGroup} from '../shared/production.js';
import {designKey} from '../shared/design-confirm.js';
import {assignmentDone,designCredits,stateOf} from './design-state.mjs';
import {approvedOrder} from './order-ledger.mjs';
import {entryNode,mayStart,version,recordContext,fail,formRow} from './store.mjs';
import {progressOf,summarize,workshopView} from './workshop-state.mjs';
import {grants,permitsField,permitsEdit} from './policy.mjs';

export const Exact=Decimal.clone({precision:80});
export function productionAccess(user,schema){
  const rel={own:true,related:true,assigned:true,all:true,department:true};
  if(!schema.production?.enabled||!mayStart(schema,user,PRODUCTION))return;
  const readers=grants(user,PRODUCTION,schema,'read',rel),handlers=grants(user,PRODUCTION,schema,'handle',rel);
  const p=entryNode(schema,user,PRODUCTION).permissions;
  const view=k=>p[k]&&p[k]!=='hide'&&permitsField(readers,k,true);
  if(!handlers.length||!['number','code','name','cabinet','spec','unit','job','purchaseNo','affected','available','groupQty','scheduled','planNo'].every(view)
    ||!['quantity','jobType','due','confirmPlan'].every(k=>view(k)&&p[k]==='edit'&&permitsEdit(handlers,k)))return;
  if(schema.production.internal&&!['orderType','cabinetCode','assemblyNumber','internalProduct'].every(view))return;
  return {user,view,internal:!!schema.production.internal,files:permitsField(grants(user,PRODUCTION,schema,'file',rel),'sourceDrawings',true)};
}

// One batch consumes one quantity regardless of how many J rows receive the timestamp.
export function groupBatches(db,header){
  const groups=new Map();
  const sql=`SELECT b.*,r.phase,r.body FROM production_batches b JOIN records r ON r.id=b.doc
    WHERE b.header=? AND r.phase<>'stopped' ORDER BY b.run`;
  for(const b of db.prepare(sql).iterate(header)){
    const a=groups.get(b.group_key)||{scheduled:new Exact(0),batches:[]};
    a.scheduled=a.scheduled.plus(b.quantity);
    // Gross dispatched work bounds workshop stamps. Replacement allowances only reduce net scheduled demand.
    a.dispatched=a.scheduled;
    const progress=progressOf(JSON.parse(b.body));
    a.batches.push({doc:b.doc,number:b.number,quantity:b.quantity,submitted:b.submitted,phase:b.phase,...(progress&&{progress})});
    groups.set(b.group_key,a);
  }
  if(unified(db))for(const x of db.prepare("SELECT m.kind,m.qty,l.data FROM suite_moves m JOIN order_lines l ON l.id=m.line WHERE l.header=? AND (m.kind IN ('scrap','allocate') OR m.kind='return' AND EXISTS (SELECT 1 FROM shipping_docs d WHERE d.doc=m.shipment AND d.route='standard'))").iterate(header)){
    const k=productGroup(JSON.parse(x.data).j),g=groups.get(k)||{scheduled:new Exact(0),batches:[]};
    g.scheduled=g.scheduled.plus(x.kind!=='allocate'?new Exact(x.qty).neg():x.qty);groups.set(k,g);
  }
  for(const group of groups.values())group.workshop=summarize(group.batches);
  return groups;
}

export function visibleBatches(db,user,batches){
  return batches.map(({doc,number,quantity,submitted,phase,progress})=>{
    const r=db.prepare('SELECT * FROM records WHERE id=?').get(doc);
    const ctx=recordContext(r,version(db,PRODUCTION,r.ver),user,{db});
    return {number,quantity,submitted,phase,...(progress&&{progress}),...(ctx&&{doc})};
  });
}

function approvedInternal(db,h,a){
  if(!hasInternal(db))return;
  const body=JSON.parse(a.body),entry=internalSource(db,a,h,body);
  if(!entry)return;
  const {row,j,data,units}=entry,key=productGroup(j),credit=designCredits(db,h.id).get(row.id);
  const state=stateOf(j,true,credit?.done,credit?.returned);
  const eligible=state==='skip'||state==='done';
  const openCodes=units.filter(u=>!u.batch).map(u=>u.code);
  const group={internal:true,openCodes,h,a,key,body:{...body,noticeMemo:body.memo,drawingNotes:body.assignment},
    lines:[{row,j,data,state}],capacity:new Exact(eligible?j.qty:0),
    ...(groupBatches(db,h.id).get(key)||{scheduled:new Exact(0),batches:[]})};
  if(!group.scheduled.eq(units.length-openCodes.length))group.invalid='内部生产数量与已绑定柜码不符';
  return new Map([[key,group]]);
}
// C1 uses the external-only default, even on a site with internal inventory.
export function approvedRows(db,h,withInternal=false,history=false){
  if(!history&&unified(db)&&db.prepare('SELECT 1 FROM suite_closed WHERE source=?').get(h.source))return;
  const a=db.prepare('SELECT * FROM records WHERE id=?').get(h.source);
  if(!a||h.status!=='active')return;
  if(withInternal&&a.form===INTERNAL)return approvedInternal(db,h,a);
  if(a.form!=='a1-contract')return;
  const body=JSON.parse(a.body),s=version(db,a.form,a.ver);
  if(a.ver!==h.source_ver||body.contractNo!==h.contract_no||!approvedOrder(db,a,s,body))return;
  const source=new Map(body.orderItems.map(x=>[x._row,x]));
  const credits=designCredits(db,h.id),assigned=assignmentDone(db,a.id);
  const groups=new Map(),batches=groupBatches(db,h.id);
  for(const row of db.prepare('SELECT * FROM order_lines WHERE header=? AND active=1 ORDER BY position').iterate(h.id)){
    const data=JSON.parse(row.data),j=data.j;
    if(j.historyTag||j.orderType!=='外部订单')continue;
    const key=productGroup(j),part=source.get(row.source_row);
    const group=groups.get(key)||{a,s,body,h,key,lines:[],capacity:new Exact(0),...(batches.get(key)||{batches:[],scheduled:new Exact(0)})};
    const state=stateOf(j,assigned,credits.get(row.id)?.done,credits.get(row.id)?.returned);
    if(!part||part.productCode!==j.code||j.number!==h.contract_no||designKey(h.contract_no,j)!==j.combinedKey||
      part.lineJoinKey!==j.combinedKey||!new Exact(j.qty).eq(part.netQty)||part.spec!==j.spec||part.itemName!==j.name||
      part._labels?.cabinet!==j.cabinet||j.unit!==(part._labels?.qtyUnit||'')||j.jingneng!==(body.jingneng||'京能'))
      group.invalid='来源明细有变更，请先核对订单台账';
    if(group.lines.some(l=>l.j.unit!==j.unit))group.invalid='同组产品单位不同，无法合计，请先核实单位';
    if(state==='done'||state==='skip'&&unified(db))group.capacity=group.capacity.plus(j.qty);
    group.lines.push({row,j,data,state});
    groups.set(key,group);
  }
  return groups;
}

function designFiles(db,g){
  const files=new Map();
  const ids=new Set(g.lines.map(l=>l.row.id));
  const rows=db.prepare(`SELECT b.snapshot FROM design_batches b WHERE header=? AND return_run IS NULL ORDER BY b.id`);
  for(const r of rows.iterate(g.h.id)){
    for(const l of JSON.parse(r.snapshot).designLines)if(ids.has(l._row))
      for(const f of l.drawings||[])files.set(f.id,f);
  }
  return [...files.values()];
}
export function describeGroup(db,g,access){
  const {a,h,key,lines,capacity,scheduled,batches,body}=g;
  const values=k=>[...new Set(lines.map(l=>l.j[k]).filter(Boolean))].join('、');
  const v=lines[0].j;
  const available=capacity.minus(scheduled);
  const due=lines.filter(l=>l.state==='done'||(g.internal||unified(db))&&l.state==='skip').map(l=>l.j.delivery).filter(Boolean).sort()[0]||'';
  // Once a workshop batch exists, each stage advances the row revision without
  // changing the next dispatch. Exclude only stage progress, never source data.
  const source=lines.map(({row,state,data,j})=>{
    if(!g.workshop)return [row.id,row.rev,state,j.qty];
    const {workshop,stock,shipping,kit,j:fields,...rest}=data;
    const {cutAt,weldAt,sprayAt,assemblyAt,inspectionAt,...product}=fields;
    return [row.id,row.source_row,row.position,state,product,rest];
  });
  const stamp=createHash('sha256').update(JSON.stringify([key,source,scheduled.toFixed(),batches.map(b=>[b.doc,b.quantity]),
    body.qualityTerms,body.noticeMemo,body.drawingNotes])).digest('hex');
  const eligible=!g.invalid&&available.gt(0);
  const status=g.invalid||(!capacity.gt(0)?lines.every(l=>l.state==='skip')?'免设计 · 待辅助流程':'待设计确认':!eligible?'已排满':scheduled.gt(0)?'部分已排':'待下单');
  const fields={number:h.contract_no,name:v.name,spec:v.spec,cabinet:v.cabinet,unit:v.unit,code:values('code'),
    job:values('job'),purchaseNo:values('purchaseNo'),color:values('color'),packing:values('packing'),internalCode:values('internalCode'),
    itemCode:values('itemCode'),buyerName:v.buyer,affected:values('code'),sourceKey:v.combinedKey,externalCode:g.internal?'':values('itemCode'),
    ...(access.internal&&{orderType:v.orderType,assemblyNumber:g.internal?v.assemblyOrder:'',internalProduct:g.internal?v.itemCode:''}),
    designNotes:body.drawingNotes||'',qualityTerms:body.qualityTerms||'',noticeMemo:body.noticeMemo||'',
    groupQty:capacity.toFixed(),available:available.toFixed(),scheduled:scheduled.toFixed(),plannedDelivery:due};
  if(g.invalid){
    fields.groupQty='—';fields.available='—';fields.unit='';
  }
  const allowed=Object.fromEntries(Object.entries(fields).filter(([k])=>access.view(k)));
  const matched=lines.map(({row,j,state})=>({id:row.id,code:j.code,job:j.job,purchaseNo:j.purchaseNo,qty:j.qty,unit:j.unit,state,
    ...(access.view('color')&&{color:j.color}),...(access.view('plannedDelivery')&&{delivery:j.delivery})}));
  const visible=visibleBatches(db,access.user,batches);
  return {source:a.id,line:lines[0].row.id,stamp,status,eligible,matched,
    ...(g.internal&&{internal:true,codes:eligible?g.openCodes:[],skipDesign:lines[0].state==='skip'}),...(unified(db)&&{skipDesign:lines.some(l=>l.state==='skip')}),fields:allowed,batches:visible,...(g.workshop&&{workshop:g.workshop})};
}
export function listGroups(db,user,schema){
  const access=productionAccess(user,schema);
  if(!access)fail(403,'当前岗位或此版本未开放生产下单');
  const groups=[];
  for(const h of db.prepare("SELECT * FROM order_headers WHERE status='active' ORDER BY contract_no").all()){
    const items=approvedRows(db,h,access.internal);
    if(items)for(const g of items.values())groups.push(describeGroup(db,g,access));
  }
  return groups;
}
export function resolveProduction(db,user,schema,ref,previous){
  const access=productionAccess(user,schema);
  if(!access)fail(403,'当前岗位不可发起生产计划或下单规则已停用');
  if(typeof ref?.source!=='string'||typeof ref.line!=='string'||typeof ref.stamp!=='string')fail(422,'请先选择订单和下单产品');
  if(previous._production&&(previous._production.source!==ref.source||previous._production.line!==ref.line))fail(409,'已保存的计划不得更换来源产品');
  const h=db.prepare('SELECT * FROM order_headers WHERE source=?').get(ref.source);
  const groups=h&&approvedRows(db,h,access.internal);
  const g=groups&&[...groups.values()].find(item=>item.lines[0].row.id===ref.line);
  if(!g)fail(409,'原订单未生效或匹配行发生变化，请刷新选单');
  const preview=describeGroup(db,g,access);
  if(!preview.eligible)fail(409,preview.status+'，当前不可下单');
  if(preview.stamp!==ref.stamp)fail(409,'生产余量或匹配行已变化，请重新核对本批影响范围');
  if(previous._production&&previous._production.key!==g.key)fail(409,'原规格已变更，请重新建立生产计划');
  const files=access.files&&access.view('sourceDrawings')?designFiles(db,g):[];
  return {g,preview,files};
}
export function productionSummary(db,user){
  const f=formRow(db,PRODUCTION),s=version(db,PRODUCTION,f.published);
  const canPlan=!!productionAccess(user,s);
  if(!canPlan&&!grants(user,PRODUCTION,s,'read').length)fail(403,'没有生产计划查看权限');
  const records=[];
  for(const row of db.prepare('SELECT * FROM records WHERE form=? ORDER BY updated DESC').iterate(PRODUCTION)){
    const schema=version(db,PRODUCTION,row.ver),ctx=recordContext(row,schema,user,{db});
    if(!ctx||!ctx.metadata('sysPhase')||!ctx.metadata('sysTask'))continue;
    const v=JSON.parse(row.body),read=k=>ctx.node.permissions[k]&&ctx.node.permissions[k]!=='hide'?v[k]:undefined;
    const tasks=ctx.pending.map(t=>({task:t.id,node:t.node,returned:!!t.returned,label:schema.flow.nodes.find(n=>n.id===t.node)?.label,
      mine:!!recordContext(row,schema,user,{db,taskId:t.id,tasks:ctx.pending})?.canAct}));
    const workshop=workshopView(schema,v,ctx,user);
    records.push({id:row.id,phase:row.phase,...(workshop&&{workshop}),number:read('number'),planNo:read('planNo'),buyer:read('buyerName'),name:read('name'),
      spec:read('spec'),code:read('code'),cabinetCode:read('cabinetCode'),orderType:read('orderType'),type:read('jobType'),quantity:read('quantity'),unit:read('unit'),due:read('due'),
      origin:read('entryKind'),submittedAt:read('submittedAt'),tasks});
  }
  return {canPlan,internal:!!s.production.internal,workshop:!!s.production.workshop,allowBackground:canPlan&&s.production.allowBackground,version:f.published,records,
    groups:canPlan?listGroups(db,user,s):[]};
}
