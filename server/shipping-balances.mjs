import {unified} from './suite-db.mjs';
import Decimal from 'decimal.js';
import {productGroup} from '../shared/production.js';
export const Amount=Decimal.clone({precision:80});
export const qty=x=>new Amount(x||0);
const key=(a,b)=>JSON.stringify([a,b]);
const empty=()=>({quantity:'0',reserved:'0',warehouse:'0',held:'0',delivered:'0',at:''});
function add(map,id,m){
  const value=map.get(id)||empty();
  const plus=k=>{value[k]=qty(value[k]).plus(m.quantity).toFixed()};
  if(m.posted){
    plus('quantity');
    if(m.batch)plus('warehouse');
    if(m.delivered)plus('delivered');
    if(m.stamp>value.at)value.at=m.stamp;
  }else{
    plus('reserved');
    if(m.batch)plus('held');
  }
  map.set(id,value);
}

// One movement per shipment, batch and order line. Never multiply a movement
// by the number of rows in the same specification group.
export function shippingBalances(db,excludeHold=null){
  const lines=new Map(),batches=new Map(),groups=new Map(),received=new Map();
  for(const x of db.prepare('SELECT batch,line,quantity FROM stock_entries').iterate()){
    const k=key(x.batch,x.line);
    received.set(k,qty(received.get(k)).plus(x.quantity).toFixed());
  }
  const sql=`SELECT m.*,l.header,l.data,d.status IN ('delivered','driving','done') AS delivered
    FROM (SELECT doc,batch,line,quantity,1 posted,stamp FROM shipping_entries
    UNION ALL SELECT doc,batch,line,quantity,0 posted,'' stamp FROM shipping_holds WHERE doc IS NOT ?) m
    JOIN order_lines l ON l.id=m.line JOIN shipping_docs d ON d.doc=m.doc`;
  for(const m of db.prepare(sql).iterate(excludeHold)){
    add(lines,m.line,m);
    if(m.batch)add(batches,key(m.batch,m.line),m);
    add(groups,key(m.header,productGroup(JSON.parse(m.data).j)),m);
  }
  if(unified(db))for(const x of db.prepare("SELECT m.*,l.header,l.data FROM suite_moves m JOIN order_lines l ON l.id=m.line WHERE m.kind IN ('allocate','scrap','reverse','return')").iterate()){
    if(x.kind==='return'){
      // Returned goods go to quarantine. They restore the order balance only.
      if(!db.prepare('SELECT 1 FROM shipping_docs WHERE doc=?').get(x.shipment))continue;
      const r={posted:true,delivered:true,stamp:x.stamp,quantity:qty(x.qty).neg().toFixed()};
      add(lines,x.line,r);add(groups,key(x.header,productGroup(JSON.parse(x.data).j)),r);
    }else{
      const k=key(x.batch,x.line);
      received.set(k,qty(received.get(k)).plus(x.kind==='allocate'?x.qty:qty(x.qty).neg()).toFixed());
    }
  }
  return {
    line:id=>lines.get(id)||empty(),
    group:(header,group)=>groups.get(key(header,group))||empty(),
    lot(batch,line){
      const k=key(batch,line),stat=batches.get(k)||empty(),inbound=received.get(k)||'0';
      const onHand=qty(inbound).minus(stat.warehouse);
      return {...stat,inbound,onHand:onHand.toFixed(),available:onHand.minus(stat.held).toFixed()};
    }
  };
}
