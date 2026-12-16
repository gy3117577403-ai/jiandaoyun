import {unified} from './suite-db.mjs';
import {productGroup} from '../shared/production.js';
import {hasInternal,stockCodes,internalBalances,internalLedger} from './internal-sheet.mjs';
import {shippingBalances,qty} from './shipping-balances.mjs';
import {createHash} from 'node:crypto';
import {STOCK,stockKeys} from '../shared/stock.js';
import {grants,permitsField,permitsEdit} from './policy.mjs';
import {entryNode,formRow,mayStart,recordContext,version,fail} from './store.mjs';
import {approvedRows,Exact} from './production-state.mjs';

export const tokenOf=(...keys)=>createHash('sha256').update(JSON.stringify(keys)).digest('hex');
const zero=()=>({reserved:'0',quantity:'0',at:''});
const keyFor=(header,key)=>JSON.stringify([header,key]);
function accumulate(map,k,row){
  const stat=map.get(k)||zero(),field=row.posted?'quantity':'reserved';
  stat[field]=new Exact(stat[field]).plus(row.quantity).toFixed();
  if(row.posted&&stat.at<row.stamp)stat.at=row.stamp;
  map.set(k,stat);
}
// Pending holds and posted entries are disjoint. Count each movement only once,
// independent of the number of matching order lines in the production group.
export function balances(db,except=null){
  const lines=new Map(),batches=new Map(),groups=new Map();
  const sql=`SELECT b.header,b.group_key,m.* FROM (
    SELECT batch,line,quantity,1 posted,stamp FROM stock_entries
    UNION ALL SELECT batch,line,quantity,0 posted,'' stamp FROM stock_holds WHERE doc IS NOT ?
  ) m JOIN production_batches b ON b.doc=m.batch`;
  for(const x of db.prepare(sql).iterate(except)){
    accumulate(lines,x.line,x);accumulate(batches,x.batch,x);accumulate(groups,keyFor(x.header,x.group_key),x);
  }
  if(unified(db))for(const x of db.prepare("SELECT m.*,l.header,l.data FROM suite_moves m JOIN order_lines l ON m.line=l.id WHERE m.kind IN ('reverse','scrap','allocate')").iterate()){
    const r={...x,posted:true,quantity:x.kind==='allocate'?x.qty:new Exact(x.qty).neg().toFixed()};
    accumulate(lines,x.line,r);
    if(x.kind==='reverse')accumulate(batches,x.batch,r);
    accumulate(groups,keyFor(x.header,productGroup(JSON.parse(x.data).j)),r);
  }
  return {except,line:id=>lines.get(id)||zero(),batch:id=>batches.get(id)||zero(),
    group:(h,k)=>groups.get(keyFor(h,k))||zero()};
}
const remaining=(qty,stat)=>new Exact(qty).minus(stat.quantity).minus(stat.reserved).toFixed();
export function stockAccess(user,s){
  const reader=grants(user,STOCK,s,'read',{all:true}),viewer=grants(user,STOCK,s,'summary',{all:true});
  const codes=s.receipt.internal?['unitCodes','requestedCodes','orderType','assemblyNumber']:[];
  const browse=!!viewer.length&&[...stockKeys,...codes].every(k=>permitsField(reader,k,true)&&permitsField(viewer,k,true));
  const edit=entryNode(s,user,STOCK).permissions;
  const handlers=grants(user,STOCK,s,'handle',{own:true,assigned:true,related:true,all:true});
  const applicant=grants(user,STOCK,s,'read',{own:true,assigned:true,related:true,all:true});
  const pickFields=['orderNo','customer','businessOwner','brief','receiptItems','planNumber','product','productName','specification',
    'quantity','unitName','cabinetName','jobNumber','purchaseNumber','insideCode','customerCode','colour','packaging','ordered','received','note'];
  const start=mayStart(s,user,STOCK)&&edit.receiptItems==='edit'&&edit.quantity==='edit'&&
    (!s.receipt.internal||edit.unitCodes==='edit'&&permitsEdit(handlers,'unitCodes'))&&[...pickFields,...codes].every(k=>edit[k]&&edit[k]!=='hide'&&permitsField(applicant,k,true))&&['receiptItems','quantity'].every(k=>permitsEdit(handlers,k));
  return {browse,start,create:start&&s.receipt.enabled};
}
export function sourceOptions(db,headerId,totals){
  const headers=db.prepare("SELECT * FROM order_headers WHERE status='active' AND (? IS NULL OR id=?) ORDER BY contract_no")
    .all(headerId,headerId);
  const result=[];
  const dispatched=shippingBalances(db),sheet=hasInternal(db)?internalBalances(db):null;
  const includes=db.prepare('SELECT 1 FROM production_lines WHERE doc=? AND line=?');
  const returns=new Map();
  if(unified(db))for(const m of db.prepare("SELECT m.line,m.qty FROM suite_moves m JOIN shipping_docs d ON d.doc=m.shipment WHERE m.kind='return' AND d.route='standard'").iterate())
    returns.set(m.line,qty(returns.get(m.line)).plus(m.qty));
  for(const h of headers){
    const groups=approvedRows(db,h,!!sheet);
    if(!groups)continue;
    for(const g of groups.values()){
      if(g.invalid)continue;
      const {body}=g;
      const header={orderNo:h.contract_no,customer:g.lines[0].j.buyer,businessOwner:g.lines[0].j.sales||body.registrar||'',brief:body.description||''};
      if(sheet)Object.assign(header,{orderType:g.internal?'内部订单':'外部订单',assemblyNumber:g.internal?body.contractNo:''});
      for(const b of g.batches){
        if(b.phase!=='done'||!b.progress?.steps.some(s=>s.id==='pack'&&s.at)||!new Exact(b.quantity).eq(b.progress.finished))continue;
        const batch=totals.batch(b.doc);
        for(const {row,j,state} of g.lines){
          if((state!=='done'&&!((g.internal||unified(db))&&state==='skip'))||!new Exact(j.qty).gt(0)||!includes.get(b.doc,row.id))continue;
          const line=totals.line(row.id),byLine=remaining(qty(j.qty).plus(returns.get(row.id)||0),line),byBatch=remaining(b.quantity,batch);
          const available=Exact.min(byLine,byBatch).toFixed();
          const id=tokenOf(b.doc,row.id);
          const product={planNumber:b.number,product:j.code,unitName:j.unit,productName:j.name,
            cabinetName:j.cabinet,specification:j.spec,jobNumber:j.job,purchaseNumber:j.purchaseNo,
            insideCode:j.internalCode,customerCode:j.itemCode,colour:j.color,packaging:j.packing,
            ordered:j.qty,note:j.details||''};
          const fields={...product,received:line.quantity,sent:g.internal?String(sheet(row.id,b.doc).all.out):dispatched.line(row.id).quantity};
          const free=g.internal?stockCodes(db,b.doc,totals.except):null;
          if(free&&free.length!==Number(byBatch))fail(409,'内部批次柜码与包装余量不一致，请核对入库流水');
          result.push({key:id,headerId:h.id,header,fields,...(g.internal&&{internal:true,unitCodes:free}),byBatch,byLine,available,packed:b.quantity,
            held:line.reserved,batchHeld:batch.reserved,batchReceived:batch.quantity,batch:b.doc,line:row.id,group:g.key,
            codes:g.lines.map(l=>l.j.code),price:j.price,stamp:tokenOf(id,header,product,j.price),order:h});
        }
      }
    }
  }
  return result;
}

export function optionsFor(db,user,s,doc){
  let original;
  if(doc){
    const r=db.prepare("SELECT * FROM records WHERE id=? AND form=?").get(doc,STOCK);
    const ctx=r&&recordContext(r,version(db,STOCK,r.ver),user,{db});
    if(!ctx?.canAct||ctx.task.node!=='start')fail(403,'无权更改该申请的来源');
    s=version(db,STOCK,r.ver);
    original=db.prepare('SELECT header FROM stock_receipts WHERE doc=?').get(doc).header;
  }
  if(!stockAccess(user,s).create)fail(403,'当前岗位不可新增入库申请');
  return sourceOptions(db,original||null,balances(db)).filter(o=>doc||new Exact(o.available).gt(0))
    .map(({price,order,group,...item})=>item);
}
export function canAmend(user,s,r,ctx,status){
  return !!(status==='pending'&&s.receipt.amend&&r.owner===user.id&&ctx&&stockAccess(user,s).start&&
    ['quantity','receiptItems','planNumber','product',...(s.receipt.internal?['unitCodes','orderType']:[])].every(k=>['read','edit'].includes(ctx.node.permissions[k])));
}
export function stockDesk(db,user){
  const f=formRow(db,STOCK),s=version(db,STOCK,f.published);
  if(!grants(user,STOCK,s,'read').length)fail(403,'没有入库单查看权限');
  const rights=stockAccess(user,s),records=[],ledger=[],items=[],internal=hasInternal(db);
  const rows=db.prepare('SELECT r.*,d.status FROM stock_receipts d JOIN records r ON r.id=d.doc ORDER BY r.updated DESC,d.rowid DESC');
  for(const r of rows.iterate()){
    const def=version(db,STOCK,r.ver),ctx=recordContext(r,def,user,{db});
    if(!ctx?.metadata('sysTask')||!ctx.metadata('sysPhase'))continue;
    const values=JSON.parse(r.body),p=ctx.node.permissions;
    const read=k=>p[k]&&p[k]!=='hide'?values[k]:undefined;
    const amend=canAmend(user,def,r,ctx,r.status);
    const lines=read('receiptItems')?.map(l=>({key:l._row,
      ...(amend&&l.unitCodes&&{available:stockCodes(db,values._stock.links[l._row].batch,r.id)}),...Object.fromEntries(
      ['planNumber','product','quantity','unitName','productName','specification','unitCodes','requestedCodes'].filter(k=>p[k]&&p[k]!=='hide').map(k=>[k,l[k]]))}));
    records.push({id:r.id,rev:r.rev,status:r.status,number:read('receiptNo'),orderNo:read('orderNo'),customer:read('customer'),
      internal:read('orderType')==='内部订单',applicant:read('applicant'),at:read('receivedAt')||read('appliedAt'),mine:ctx.canAct,task:ctx.canAct?ctx.task.id:undefined,amend,lines});
  }
  if(rights.browse){
    for(const row of db.prepare(`SELECT d.number,d.doc,b.number plan,l.code,l.data,x.stamp,x.actor,x.quantity FROM stock_entries x
      JOIN stock_receipts d ON d.doc=x.doc JOIN production_batches b ON b.doc=x.batch
      JOIN order_lines l ON l.id=x.line ORDER BY x.id DESC`).iterate()){
      const {j}=JSON.parse(row.data);
      ledger.push({number:row.number,doc:row.doc,plan:row.plan,internal:j.orderType==='内部订单',product:row.code,orderNo:j.number,
        name:j.name,spec:j.spec,unit:j.unit,quantity:row.quantity,at:row.stamp,receiver:row.actor});
    }
    const totals=balances(db),shipped=shippingBalances(db),moves=internal?internalBalances(db):null;
    for(const o of sourceOptions(db,null,totals)){
      const stat=totals.batch(o.batch),m=o.internal?moves(o.line,o.batch):null;
      const out=m?{warehouse:String(m.all.out),held:String(m.all.lock)}:shipped.line(o.line);
      const lot=m?{warehouse:String(m.lot.out),held:String(m.lot.lock),available:qty(shipped.lot(o.batch,o.line).inbound).minus(m.lot.out+m.lot.lock).toFixed()}:shipped.lot(o.batch,o.line);
      const onHand=qty(totals.line(o.line).quantity).minus(out.warehouse);
      items.push({key:o.key,internal:!!o.internal,unitCodes:o.unitCodes,product:o.fields.product,plan:o.fields.planNumber,orderNo:o.header.orderNo,
        customer:o.header.customer,name:o.fields.productName,spec:o.fields.specification,unit:o.fields.unitName,ordered:o.fields.ordered,
        packed:o.packed,received:stat.quantity,reserved:stat.reserved,left:o.byBatch,available:o.available,byLine:o.byLine,
        inStock:onHand.toFixed(),outbound:out.warehouse,locked:out.held,free:onHand.minus(out.held).toFixed(),
        inbound:totals.line(o.line).quantity,lotFree:lot.available,lotHeld:lot.held,lotOut:lot.warehouse,lineHeld:o.held,line:o.line,batch:o.batch,codes:o.codes});
    }
  }
  return {internal,units:internal&&rights.browse?internalLedger(db):[],browse:rights.browse,create:rights.create,version:f.published,records,ledger,items};
}
