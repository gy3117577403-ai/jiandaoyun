import {createHash} from 'node:crypto';
import {SHIP,issueNodes,localLoad} from '../shared/shipping.js';
import {grants,permitsField,permitsEdit} from './policy.mjs';
import {entryNode,recordContext,mayStart,formRow,version,fail} from './store.mjs';
import {approvedRows} from './production-state.mjs';
import {shippingBalances,qty,Amount} from './shipping-balances.mjs';

const hash=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const visible=(permissions,k)=>permissions[k]&&permissions[k]!=='hide';
const selection=['orderNo','customer','description','dispatchItems','name','cabinet','spec','productCode','color','packing',
  'unit','job','purchaseNo','internalCode','itemCode','contractDate','ordered','sent','quantity','price','subtotal','shipTotal'];
export function canIssue(u,s){
  if(!mayStart(s,u,SHIP))return false;
  const entry=entryNode(s,u,SHIP),edit=grants(u,SHIP,s,'handle',{own:true,assigned:true,related:true,all:true});
  const read=grants(u,SHIP,s,'read',{own:true,assigned:true,related:true,all:true});
  return selection.every(k=>visible(entry.permissions,k)&&permitsField(read,k,true))&&
    Object.keys(s.flow.nodes.find(n=>n.id==='start').permissions)
      .filter(k=>s.flow.nodes.find(n=>n.id==='start').permissions[k]==='edit')
      .every(k=>entry.permissions[k]==='edit'&&permitsEdit(edit,k));
}
export function optionsSource(db,headerId=null,totals=shippingBalances(db)){
  const headers=db.prepare("SELECT * FROM order_headers WHERE status='active' AND (? IS NULL OR id=?) ORDER BY contract_no").all(headerId,headerId);
  const result=[];
  for(const h of headers){
    const groups=approvedRows(db,h);
    if(!groups)continue;
    for(const g of groups.values()){
      if(g.invalid)continue;
      for(const {j,row,data} of g.lines){
        if(!qty(j.qty).gt(0))continue;
        const stat=totals.line(row.id);
        const header={orderNo:h.contract_no,customer:j.buyer,description:g.body.description||'',supplier:g.body._labels?.supplier||''};
        const fields={productCode:j.code,name:j.name,cabinet:j.cabinet,spec:j.spec,color:j.color,packing:j.packing,
          ordered:j.qty,unit:j.unit,job:j.job,purchaseNo:j.purchaseNo,internalCode:j.internalCode,itemCode:j.itemCode,
          price:j.price,contractDate:data.deliveryAt||''};
        const key=hash(h.id,row.id);
        const available=qty(j.qty).minus(stat.reserved).minus(stat.quantity).toFixed();
        const onHand=qty(data.stock?.quantity).minus(stat.warehouse).minus(stat.held).toFixed();
        result.push({key,headerId:h.id,header,fields:{...fields,sent:stat.quantity},available,onHand,
          reserved:stat.reserved,stamp:hash(key,header,fields,j.combinedKey),line:row.id,group:g.key,lineKey:j.combinedKey,
          count:g.lines.length});
      }
    }
  }
  return result;
}
export function shippingOptions(db,u,id){
  let header=null;
  let s=version(db,SHIP,formRow(db,SHIP).published);
  if(id){
    const r=db.prepare('SELECT * FROM records WHERE id=? AND form=?').get(id,SHIP);
    if(!r)fail(404,'发货单不存在');
    s=version(db,SHIP,r.ver);
    const ctx=recordContext(r,s,u,{db});
    if(!ctx?.canAct||!issueNodes.includes(ctx.task?.node)||!selection.every(k=>visible(ctx.node.permissions,k)))
      fail(403,'无权修改发货来源');
    header=db.prepare('SELECT header FROM shipping_docs WHERE doc=?').get(id).header;
  }
  if(!canIssue(u,s))fail(403,'没有发货申请或选单权限');
  return optionsSource(db,header).filter(o=>id||qty(o.available).gt(0))
    .map(({line,group,lineKey,headerId,header:{supplier,...header},...o})=>({...o,header}));
}

// Allocate only posted D1 receipts for this exact product. Earlier receipts
// are used first. A short line fails the lock for the whole shipment.
export function allocation(db,body,except){
  const balances=shippingBalances(db,except);
  const batches=db.prepare(`SELECT e.batch,b.number FROM stock_entries e JOIN production_batches b ON b.doc=e.batch
    WHERE e.line=? GROUP BY e.batch,b.number ORDER BY MIN(e.stamp),MIN(e.id)`);
  return body.dispatchItems.map(l=>{
    const {line}=body._shipment.links[l._row];
    let remaining=qty(l.quantity),total=qty(0);
    const lots=[];
    const sources=batches.all(line);
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_moves'").get())
      sources.push(...db.prepare("SELECT DISTINCT batch,'备货转入' number FROM suite_moves WHERE kind='allocate' AND line=?").all(line));
    for(const {batch,number} of sources){
      const available=qty(balances.lot(batch,line).available);
      if(!available.gt(0))continue;
      total=total.plus(available);
      const q=Amount.min(available,remaining);
      if(!q.gt(0))continue;
      lots.push({batch,line,number,quantity:q.toFixed()});
      remaining=remaining.minus(q);
    }
    return {key:l._row,product:l.productCode,unit:l.unit,quantity:l.quantity,available:total.toFixed(),missing:remaining.toFixed(),lots};
  });
}
export function lockInfo(db,u,id){
  const r=db.prepare('SELECT * FROM records WHERE id=? AND form=?').get(id,SHIP);
  if(!r)fail(404,'发货单不存在');
  const ctx=recordContext(r,version(db,SHIP,r.ver),u,{db});
  if(!ctx?.canAct||!localLoad.includes(ctx.task?.node)||!['quantity','productCode','unit','batchNumber','dispatchItems'].every(k=>visible(ctx.node.permissions,k)))
    fail(403,'无权查看本次库存分配');
  const v=JSON.parse(r.body);
  const rows=v._shipment.locked?v.dispatchItems.map(l=>({product:l.productCode,quantity:l.quantity,unit:l.unit,batchNumber:l.batchNumber})):
    allocation(db,v,id).map(({lots,...info})=>({...info,batchNumber:lots.map(x=>x.number+' × '+x.quantity).join('、')}));
  return {rev:r.rev,locked:!!v._shipment.locked,rows};
}

export function shippingDesk(db,u){
  const f=formRow(db,SHIP),s=version(db,SHIP,f.published);
  if(!grants(u,SHIP,s,'read').length)fail(403,'没有发货工作台权限');
  const create=canIssue(u,s);
  const options=create?shippingOptions(db,u):[];
  const records=[],ledger=[];
  const entries=db.prepare(`SELECT x.quantity,x.stamp,x.actor,b.number FROM shipping_entries x
    LEFT JOIN production_batches b ON b.doc=x.batch WHERE x.doc=? AND x.line=? ORDER BY x.id`);
  for(const r of db.prepare(`SELECT d.status,d.route,r.* FROM shipping_docs d JOIN records r ON d.doc=r.id
    ORDER BY r.updated DESC,d.rowid DESC`).iterate()){
    const def=version(db,SHIP,r.ver),ctx=recordContext(r,def,u,{db});
    if(!ctx||!ctx.metadata('sysTask')||!ctx.metadata('sysPhase'))continue;
    const v=JSON.parse(r.body),can=k=>visible(ctx.node.permissions,k),get=k=>can(k)?v[k]:undefined;
    const tasks=ctx.pending.map(t=>({id:t.id,label:def.flow.nodes.find(n=>n.id===t.node)?.label,
      mine:ctx.canAct&&t.id===ctx.task.id}));
    const lines=get('dispatchItems')?.map(l=>Object.fromEntries(['productCode','name','spec','quantity','unit','batchNumber','actual']
      .filter(can).map(k=>[k,l[k]])))||[];
    const head={id:r.id,number:get('shipNo'),orderNo:get('orderNo'),customer:get('customer'),
      route:can('direct')&&can('kit')?r.route:undefined};
    const posted=!!v.postedAt;
    records.push({...head,status:r.status,posted,locked:!!v._shipment.locked&&!posted,lines,tasks,
      task:ctx.canAct?ctx.task.id:undefined,stage:ctx.canAct?ctx.task.node:undefined,
      requestedAt:get('requestedAt'),applicant:get('applicant'),transport:get('transport'),
      vehicle:get('vehicle'),carrier:get('carrierInfo'),amount:get('shipTotal'),deliveredAt:get('deliveredAt')});
    if(posted&&['dispatchItems','productCode','unit','actual','batchNumber','postedAt','loadedBy'].every(can)){
      for(const l of v.dispatchItems)for(const x of entries.all(r.id,v._shipment.links[l._row].line))
        ledger.push({...head,stamp:x.stamp,actor:x.actor,batch:x.number||'外协直发',quantity:x.quantity,
          product:l.productCode,unit:l.unit,warehouse:!!x.number});
    }
  }
  ledger.sort((a,b)=>b.stamp.localeCompare(a.stamp));
  return {create,version:f.published,records,options,ledger};
}
