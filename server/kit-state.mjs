import {KIT_PLAN,KIT_IN,KIT_OUT,kitForms,codeList} from '../shared/kit.js';
import {kitReceipts} from './kit-receipts.mjs';
import {qty} from './shipping-balances.mjs';
import {entryNode,mayStart,formRow,version,recordContext,fail} from './store.mjs';
import {grants,permitsField,permitsEdit} from './policy.mjs';

export function kitOverview(db,line){
  const receipts=kitReceipts(db,line);
  const planRows=db.prepare(`SELECT plan,contract,product,received,shipping,posted,delivered,stage FROM kit_cabinets WHERE line=?`).all(line);
  const count=fn=>planRows.filter(fn).length;
  const plan=db.prepare('SELECT body FROM records WHERE id=?');
  const values=new Map();
  for(const {plan:id} of planRows)if(!values.has(id))values.set(id,JSON.parse(plan.get(id).body));
  const complete=k=>count(r=>values.get(r.plan)[k+'At']);
  return {received:receipts.reduce((sum,r)=>sum.plus(r.received),qty(0)).toFixed(),
    planned:planRows.length,assembled:complete('assemble'),wired:complete('wire'),inspected:complete('inspect'),packed:complete('pack'),
    inbound:count(r=>r.received),held:count(r=>r.shipping&&!r.posted),available:count(r=>r.stage==='stock'),
    posted:count(r=>r.posted),delivered:count(r=>r.delivered),
    contracts:[...new Set(planRows.map(r=>r.contract))],products:[...new Set(planRows.map(r=>r.product))]};
}
export function openReceipts(db){
  const used=db.prepare('SELECT COUNT(*) n FROM kit_cabinets c JOIN kit_docs d ON c.plan=d.doc WHERE d.source=? AND c.line=?');
  const plannedCode=db.prepare('SELECT 1 FROM kit_cabinets WHERE code=?');
  return kitReceipts(db).filter(r=>!r.assembly||r.designed).map(({line,header,doc,...info})=>{
    if(info.assembly)info.codes=info.codes.filter(k=>!plannedCode.get(k));
    const planned=used.get(doc,line).n;
    return {...info,planned,available:qty(info.received).minus(planned).toFixed()};
  });
}
export function liveForm(db,form){
  return version(db,form,formRow(db,form).published);
}
export function canCreate(db,u,form,s=liveForm(db,form)){
  if(!mayStart(s,u,form))return false;
  const n=entryNode(s,u,form);
  const relation={own:true,assigned:true,all:true,related:true};
  const read=grants(u,form,s,'read',relation),edit=grants(u,form,s,'handle',relation);
  return Object.entries(s.flow.nodes.find(x=>x.kind==='start').permissions).every(([k,p])=>
    p==='hide'||(n.permissions[k]!=='hide'&&permitsField(read,k,true)&&(p!=='edit'||(n.permissions[k]==='edit'&&permitsEdit(edit,k)))));
}

export function cabinets(db){
  const info=new Map();
  const rows=db.prepare(`SELECT c.*,d.number planNo,d.source,sh.number receipt,od.number outboundNo,
      si.number shipNo,ol.code sheetProduct,oh.contract_no sheetOrder
    FROM kit_cabinets c JOIN kit_docs d ON c.plan=d.doc
    LEFT JOIN shipping_docs sh ON sh.doc=d.source JOIN order_lines ol ON ol.id=c.line JOIN order_headers oh ON oh.id=ol.header
    LEFT JOIN kit_docs si ON si.doc=c.shipping LEFT JOIN kit_docs od ON od.doc=c.outbound
    ORDER BY c.updated DESC,c.code`).all();
  const find=db.prepare('SELECT body FROM records WHERE id=?');
  return rows.map(r=>{
    if(!info.has(r.plan))info.set(r.plan,JSON.parse(find.get(r.plan).body));
    const {name,cabinet,spec,unit,customer,assembleAt,wireAt,inspectAt,packAt,due}=info.get(r.plan);
    const {receipt,sheetOrder,sheetProduct}=info.get(r.plan);
    return {...r,receipt,sheetOrder,sheetProduct,name,cabinet,spec,unit,customer,assembleAt,wireAt,inspectAt,packAt,due};
  });
}
export function pendingShipments(db){
  const list=new Map();
  for(const c of cabinets(db)){
    if(c.stage!=='held'||!c.shipping||c.outbound)continue;
    if(!list.has(c.shipping)){
      const doc=db.prepare('SELECT status FROM kit_docs WHERE doc=?').get(c.shipping);
      if(doc.status!=='ready')continue;
      list.set(c.shipping,{id:c.shipping,number:c.shipNo,customer:c.customer,contract:c.contract,rows:[]});
    }
    list.get(c.shipping).rows.push(c);
  }
  return [...list.values()];
}
export function kitOptions(db,user,id){
  if(!kitForms.includes(id)||!canCreate(db,user,id))fail(403,'没有该成套表单的选单权限');
  if(id===KIT_PLAN)return openReceipts(db);
  if(id===KIT_OUT)return pendingShipments(db);
  return cabinets(db).filter(r=>r.stage===(id===KIT_IN?'packed':'stock'));
}

function documents(db,user,forms){
  const list=[];
  for(const doc of db.prepare('SELECT * FROM kit_docs ORDER BY updated DESC,rowid DESC').iterate()){
    if(!forms.includes(doc.kind))continue;
    const row=db.prepare('SELECT * FROM records WHERE id=?').get(doc.doc);
    const s=version(db,doc.kind,row.ver),ctx=recordContext(row,s,user,{db});
    if(!ctx||!ctx.metadata('sysTask')||!ctx.metadata('sysPhase'))continue;
    const data=JSON.parse(row.body);
    const read=k=>['read','edit'].includes(ctx.node.permissions[k])?data[k]:undefined;
    list.push({id:doc.doc,form:doc.kind,number:read('number'),status:doc.status,contract:read('contract'),
      customer:read('customer'),quantity:read('quantity'),codes:codeList(read('codes')),product:read('product'),
      applicant:read('applicant'),postedAt:read('postedAt'),requestedAt:read('requestedAt'),due:read('due'),
      tasks:ctx.pending.map(t=>s.flow.nodes.find(n=>n.id===t.node)?.label),
      task:ctx.canAct?ctx.task.id:undefined,step:ctx.canAct?s.flow.nodes.find(n=>n.id===ctx.task.node)?.label:undefined});
  }
  return list;
}
export function kitDesk(db,user){
  const forms=kitForms.filter(f=>grants(user,f,liveForm(db,f),'read').length);
  if(!forms.length)fail(403,'没有成套业务权限');
  const create=forms.filter(f=>canCreate(db,user,f));
  const browse=forms.some(f=>{
    if(f!==KIT_IN&&f!==KIT_PLAN)return false;
    const s=liveForm(db,f),read=grants(user,f,s,'read',{all:true});
    return grants(user,f,s,'summary',{all:true}).length&&['codes','contract','customer','product'].every(k=>permitsField(read,k));
  });
  const records=documents(db,user,forms);
  const events=browse?db.prepare(`SELECT x.action,x.code,x.actor,x.stamp,x.before_state beforeState,x.after_state afterState,
     x.contract,x.number,d.kind FROM kit_events x JOIN kit_docs d ON d.doc=x.doc ORDER BY x.id DESC`).all():[];
  return {forms,create,records,browse,events,receipts:canCreate(db,user,KIT_PLAN)?openReceipts(db):[],
    cabinets:browse?cabinets(db):[],outbound:create.includes(KIT_OUT)?pendingShipments(db):[]};
}
