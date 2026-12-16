import {internalSource,hasInternal} from './internal-sheet.mjs';
import {INTERNAL} from '../shared/assembly.js';
import {DESIGN,designKey} from '../shared/design-confirm.js';
import {hasRole} from '../shared/participants.js';
import {isAdmin} from './accounts.mjs';
import {recordContext,mayStart,entryNode,version,getRecord,formRow,fail,sourcesFor} from './store.mjs';
import {approvedOrder} from './order-ledger.mjs';

export const lead=u=>isAdmin(u)||hasRole(u,'a1DesignLead');
export const technical=u=>lead(u)||hasRole(u,'tech');
export const stateOf=(j,assigned,done,returned)=>{
  if(j.historyTag||!(Number(j.qty)>0))return 'excluded';
  if(j.designState==='-1')return 'skip';
  if(done||j.designState==='1')return 'done';
  if(j.designState!=='0')return 'excluded';
  if(!assigned||!j.technical||j.technical==='未指定')return 'waiting';
  return returned?'returned':'pending';
};
export function assignmentDone(db,source){
  return db.prepare("SELECT status FROM flow_tasks WHERE record=? AND node='design' ORDER BY rowid DESC LIMIT 1")
    .get(source)?.status==='done';
}
export function designCredits(db,header){
  return new Map(db.prepare(`SELECT l.line,max(l.active) done, max(b.return_run) returned
    FROM design_lines l JOIN design_batches b ON l.batch=b.id WHERE b.header=? AND l.selected=1 GROUP BY l.line`)
    .all(header).map(row=>[row.line,row]));
}
export function canConfirm(user,schema){
  if(!schema.designSync?.enabled||!technical(user)||!mayStart(schema,user,DESIGN))return false;
  const p=entryNode(schema,user,DESIGN).permissions;
  return p.designLines==='edit'&&p.spec==='edit'&&
    ['number','code','name','cabinet','qty','selection','selectedCode','selectedName','selectedSpec','buyerName','description',
      'designer','finishedDay','packing','color','unit','delivery'].every(k=>p[k]&&p[k]!=='hide');
}
function internalDesign(db,user,a,returning){
  if(!hasInternal(db)||a.phase!=='done')return;
  const body=JSON.parse(a.body),s=version(db,a.form,a.ver);
  if(body.sheetDesign!=='yes'||(!returning&&body.sheetOwner!==user.id)||returning&&!lead(user))return;
  const ctx=recordContext(a,s,user,{db});
  const allowed=k=>['read','edit'].includes(ctx?.node.permissions[k]);
  if(!ctx?.metadata('sysPhase')||!['number','productCode','itemName','spec','quantity','cabinet'].every(allowed))return;
  const h=db.prepare("SELECT * FROM order_headers WHERE source=? AND status='active'").get(a.id);
  const entry=internalSource(db,a,h,body);
  if(!entry)return;
  const {row,j}=entry,credit=designCredits(db,h.id).get(row.id);
  const state=stateOf(j,true,credit?.done,credit?.returned);
  const line={id:row.id,state,eligible:['pending','returned'].includes(state),code:j.code,name:j.name,cabinet:j.cabinet,
    spec:j.spec,key:j.combinedKey,qty:j.qty,unit:j.unit,job:j.job,internalCode:j.internalCode,purchaseNo:j.purchaseNo,
    itemCode:j.itemCode,color:j.color,packing:j.packing,delivery:j.delivery,planned:j.designPlan};
  const order={source:a.id,rev:h.rev,number:j.number,type:'内部订单',buyer:allowed('customer')?j.buyer:'',
    owner:body.sheetOwner,description:allowed('description')?body.description:'',due:j.designPlan,
    notes:allowed('assignment')?body.assignment:'',lines:[line]};
  const part={netQty:j.qty,productCode:j.code,lineJoinKey:j.combinedKey,itemName:j.name,spec:j.spec,
    needsDrawing:'yes',_labels:{cabinet:j.cabinet,color:j.color}};
  return {internal:true,a,h,s,body,rows:[row],sourceRows:new Map([[row.source_row,part]]),order};
}
export function designContext(db,user,source,schema,returning=false){
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_closed'").get()&&db.prepare('SELECT 1 FROM suite_closed WHERE source=?').get(source))return;
  if(!canConfirm(user,schema))return;
  const a=getRecord(db,source);
  if(a.form===INTERNAL)return internalDesign(db,user,a,returning);
  if(a.form!=='a1-contract')return;
  const body=JSON.parse(a.body),s=version(db,a.form,a.ver);
  if(!body.technicalOwner||(!lead(user)&&body.technicalOwner!==user.id)||
    !assignmentDone(db,a.id)||!approvedOrder(db,a,s,body))return;
  const ctx=recordContext(a,s,user,{db});
  if(!ctx||!ctx.metadata('sysPhase'))return;
  const allowed=k=>ctx.node.permissions[k]&&ctx.node.permissions[k]!=='hide';
  if(!['orderItems','itemName','cabinet','spec','productCode','contractNo','netQty'].every(allowed))return;
  const h=db.prepare("SELECT * FROM order_headers WHERE source=? AND status='active'").get(a.id);
  if(!h)return;
  const rows=db.prepare('SELECT * FROM order_lines WHERE header=? AND active=1 ORDER BY position').all(h.id);
  const credits=designCredits(db,h.id),sourceRows=new Map(body.orderItems.map(l=>[l._row,l]));
  const lines=rows.map(row=>{
    const data=JSON.parse(row.data),j=data.j,c=credits.get(row.id),aLine=sourceRows.get(row.source_row);
    const state=stateOf(j,true,c?.done,c?.returned);
    const valid=aLine&&aLine.productCode===j.code&&aLine.lineJoinKey===j.combinedKey&&
      j.combinedKey===designKey(h.contract_no,j)&&j.number===h.contract_no&&j.orderType==='外部订单'&&
      aLine.itemName===j.name&&aLine.spec===j.spec&&aLine._labels?.cabinet===j.cabinet&&aLine.needsDrawing==='yes'&&
      Number(aLine.netQty)===Number(j.qty);
    return {id:row.id,state,eligible:!!valid&&['pending','returned'].includes(state),code:j.code,qty:j.qty,
      unit:allowed('qtyUnit')?j.unit:'',name:j.name,cabinet:j.cabinet,spec:j.spec,key:j.combinedKey,
      job:allowed('job')?aLine?.job:'',purchaseNo:allowed('purchaseNo')?aLine?.purchaseNo:'',
      color:allowed('color')?j.color:'',packing:allowed('packing')?j.packing:'',
      delivery:allowed('deliveryAt')?j.delivery:'',planned:j.designPlan};
  }).sort((l,r)=>l.code.localeCompare(r.code,'zh-CN',{numeric:true}));
  const refs=allowed('buyer')?sourcesFor(db,user,s,ctx.node):{};
  const buyer=refs.customers?.rows?.some(v=>v.id===body.buyer)?body._labels?.buyer:'';
  const order={source:a.id,rev:h.rev,number:h.contract_no,type:'外部订单',buyer:buyer||'',
    owner:body.technicalOwner,description:allowed('description')?body.description:'',
    due:allowed('drawingDue')?body.drawingDue:'',notes:allowed('drawingNotes')?body.drawingNotes:'',lines};
  return {a,h,s,body,rows,sourceRows,order};
}
export function listDesignOrders(db,u,ver){
  const f=formRow(db,DESIGN),s=version(db,DESIGN,ver||f.published);
  if(!canConfirm(u,s))fail(403,'当前岗位没有设计确认权限，或该版本已停用回写');
  return db.prepare("SELECT source FROM order_headers WHERE status='active' ORDER BY contract_no").all()
    .flatMap(({source})=>{
      const ctx=designContext(db,u,source,s);
      if(!ctx?.order.lines.some(l=>l.eligible))return [];
      return [ctx.order];
    });
}
