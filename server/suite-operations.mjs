import {check,n,sum,one,all,exec,json,read,quantity,money,day,mayRead,snapshot} from './suite-state.mjs';
import {move,unposted} from './suite-finance.mjs';
import {operations} from '../shared/life.js';
import {calculate} from '../shared/model.js';
import {upperRmb} from '../shared/registration.js';
import {cutCodes} from '../shared/assembly.js';
import {version} from './store.mjs';
import {productGroup} from '../shared/production.js';
import {approvedRows} from './production-state.mjs';
import {progressOf} from './workshop-state.mjs';
import {kitReceipts} from './kit-receipts.mjs';
import {kitOverview} from './kit-state.mjs';

export function audit(db,c,j,u,lines=[]){
  const run=exec(db,`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
    VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`,c.id,c.number,c.record.rev,c.head.rule_ver,u.id,j.updated,j.kind,lines.length,operations[j.kind].label+' · '+j.id).lastInsertRowid;
  for(const l of lines)exec(db,'INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)',run,l.id,j.kind,l.row.data,json(l.data));
}
export function refresh(db,c,j,u){
  const stat=snapshot(db);
  for(const l of c.lines){
    const key=productGroup(l.j);
    if(!c.assembly){
      l.data.stock={...stat.stock.line(l.id),group:stat.stock.group(c.head.id,key)};
      l.data.shipping={...l.data.shipping,...stat.ship.line(l.id),group:stat.ship.group(c.head.id,key)};
    }
    if(l.kit.length)l.data.kit={...l.data.kit,...kitOverview(db,l.id)};
    exec(db,'UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=?',json(l.data),j.updated,l.id);
  }
  exec(db,'UPDATE order_headers SET rev=rev+1,updated=? WHERE id=?',j.updated,c.head.id);
  audit(db,c,j,u,c.lines);
}
function record(db,r,b,u,j,fields,stop){
  const history=read(r.history);
  history.push({actor:u.id,at:j.updated,action:operations[j.kind].label,fromLabel:'履约管理',comment:j.id,changes:[]});
  exec(db,'UPDATE records SET body=?,history=?,rev=rev+1,phase=?,updated=? WHERE id=?',json(b),json(history),stop?'stopped':r.phase,j.updated,r.id);
  for(const f of fields)exec(db,'INSERT INTO flow_field_revisions VALUES(?,?,?) ON CONFLICT(record,field) DO UPDATE SET rev=excluded.rev',r.id,f,r.rev+1);
  if(stop){
    exec(db,"UPDATE flow_tasks SET status='stopped',rev=rev+1 WHERE record=? AND status='open'",r.id);
    exec(db,'UPDATE records SET assigned=NULL,node=NULL WHERE id=?',r.id);
  }
}
export function linkQuote(db,c,j,u){
  const row=one(db,"SELECT * FROM records WHERE id=? AND form='quote' AND phase='done'",j.payload.quote);
  check(row&&mayRead(db,u,row)&&!c.quote,'该报价不可关联或合同已有来源');
  const q=read(row.body);
  check(q.result==='won'&&n(q.deal).gt(0)&&q.customer===c.body.buyer&&q.issuer===c.body.supplier,'需关联同一供需方且已中标结案的报价');
  exec(db,'INSERT INTO suite_links VALUES(?,?,?,?)',c.id,row.id,u.id,j.updated);
  if(!c.aux)audit(db,c,j,u);return {quote:q.quoteNo};
}
function codesOf(value,limit){
  const codes=cutCodes(value);
  check(codes.length===limit&&codes.length===new Set(codes).size&&codes.every(x=>x.length<=96&&!/[\x00-\x1f\x7f]/.test(x)),'请逐一选择对应数量的不重复柜码',422);
  return codes;
}
export function amendment(db,c,l,j,u,apply){
  unposted(c);
  const p=j.payload,whole=j.kind==='cancel',items=whole?c.lines:[l],b=c.body,changes=[];
  if(whole)check(!one(db,"SELECT 1 FROM suite_jobs WHERE source=? AND id<>? AND status IN ('open','returned')",c.id,j.id),'仍有其他待办，请处理后再取消');
  const target=new Map();
  for(const x of items){
    const amount=whole?n(0):p.newQty?quantity(p.newQty,c.assembly,true):n(x.qty);
    const price=p.newPrice?money(p.newPrice,true):n(x.price);
    check(whole||!amount.eq(x.qty)||!price.eq(x.price),'请输入有变化的数量或单价',422);
    check(!one(db,"SELECT 1 FROM suite_jobs WHERE kind='direct' AND status='open' AND line=?",x.id),'存在直发申请，须先处理直发流程');
    check(n(x.outgoing).eq(0)&&n(x.shippingReserved).eq(0),'已有出库或发货预占，请先退货或退回发货申请');
    check(n(x.stockPending).eq(0)&&n(x.locked).eq(0),'存在待入库或锁定库存，不能变更');
    check(amount.gte(x.available),'变更数量不能低于实存，请先处理库存');
    const part=b.orderItems.find(o=>o._row===x.row.source_row);
    check(part&&part.productCode===x.code&&n(part.netQty).eq(x.qty)&&n(part.price).eq(x.price),'来源行与订单不一致，请先核对');
    if(c.assembly&&!amount.eq(x.qty)){
      check(amount.lte(500),'每行最多 500 柜');
      const diff=amount.minus(x.qty).toNumber(),codes=codesOf(p.codes||(!amount.gt(0)?part.cabinetCodes:''),Math.abs(diff));
      const present=new Set(x.units.map(a=>a.code));
      for(const code of codes){
        if(diff>0){
          check(!b.internalAt,'内部下单已确认，不能再追加柜码');
          check(!one(db,'SELECT 1 FROM assembly_units WHERE code=? UNION SELECT 1 FROM kit_cabinets WHERE code=?',code,code),'柜码已经使用');
          present.add(code);if(apply)exec(db,'INSERT INTO assembly_units(code,line) VALUES(?,?)',code,x.id);
        }else{
          const unit=x.units.find(y=>y.code===code);
          check(unit&&!unit.internal&&!unit.transfer&&(!unit.stage||unit.stage==='returned'),'柜码已占用，需先处理内部下单或发货');
          present.delete(code);if(apply)exec(db,'DELETE FROM assembly_units WHERE code=? AND line=?',code,x.id);
        }
      }
      part.cabinetCodes=[...present].join(',');
    }
    const prev=n(x.qty),diff=amount.minus(prev);
    if(diff.isNegative()){
      part.canceledQty=n(part.canceledQty).minus(diff).toFixed();
      b.canceledAt=j.updated.slice(0,16);b.canceledBy=j.owner;
    }else if(diff.gt(0))part.qty=n(part.qty).plus(diff).toFixed();
    part.price=price.toFixed(2);
    const subtotal=amount.times(price).toFixed(2);
    changes.push({code:x.code,was:x.qty,qty:amount.toFixed(),price:part.price,oldPrice:x.price,oldSubtotal:x.subtotal,subtotal});
    target.set(x.id,amount);
    if(apply){
      Object.assign(x.j,{qty:amount.toFixed(),price:part.price,subtotal});
      x.data.ordered=part.qty;x.data.canceled=part.canceledQty||'0';
    }
  }
  if(!c.assembly){
    for(const g of approvedRows(db,c.head)?.values()||[]){
      const rows=c.lines.filter(x=>x.group===g.key);
      if(!rows.some(x=>target.has(x.id)))continue;
      const room=sum(rows.filter(x=>['done','skip'].includes(x.design)),x=>target.get(x.id)??x.qty);
      check(g.scheduled.lte(room),'已有排产，请先办理生产计划变更');
    }
  }
  if(apply){
    const calc=calculate(version(db,c.kind,c.record.ver).fields,b);
    check(!calc.errors.length,'变更后公式计算失败');
    const body=calc.values,head=read(c.head.data),total=sum(c.lines,x=>x.j.subtotal).toFixed(2);
    check(n(body.contractTotal).eq(total)&&n(total).lt('1e16'),'主表与台账金额不一致或金额过大');
    body.amountWords=upperRmb(total);
    head.total=total;head.qty=sum(c.lines,x=>x.j.qty).toFixed();
    head.ordered=sum(body.orderItems,x=>x.qty).toFixed();head.canceled=sum(body.orderItems,x=>x.canceledQty).toFixed();
    record(db,c.record,body,u,j,['orderItems','contractTotal','amountWords','canceledTotal'],n(head.qty).eq(0));
    exec(db,'UPDATE order_headers SET data=?,source_rev=?,updated=?,rev=rev+1 WHERE id=?',json(head),c.record.rev+1,j.updated,c.head.id);
    for(const x of items)exec(db,'UPDATE order_lines SET data=?,updated=?,rev=rev+1 WHERE id=?',json(x.data),j.updated,x.id);
    audit(db,c,j,u,items);
  }
  return changes;
}

export function plan(db,c,l,j,u,apply){
  const p=j.payload,kit=j.kind==='kitPlan';
  const b=(kit?l.kitPlans:l.plans).find(x=>x.id===p.batch);
  check(b&&b.phase==='active','该生产批次已完成或已撤销');
  const r=one(db,'SELECT * FROM records WHERE id=?',b.id),data=read(r.body);
  const started=!!data.assembleAt||progressOf(data)?.steps.some(s=>s.at)||one(db,"SELECT 1 FROM flow_tasks WHERE record=? AND status='done' AND node NOT IN ('start','planReview')",b.id);
  const q=p.planQty?quantity(p.planQty,kit||c.internal,true):n(b.qty);
  if(p.due)day(p.due);
  check(p.due&&p.due!==b.due.slice(0,10)||!q.eq(b.qty)||(kit||c.internal)&&p.codes, '请修改计划日期、数量或柜码',422);
  check(!started||q.eq(b.qty)&&!p.codes,'已开工批次只允许改期');
  if(kit&&(p.codes||!q.eq(b.qty))){
    const codes=codesOf(p.codes,q.toNumber()),before=cutCodes(data.codes);
    const d=one(db,'SELECT * FROM kit_docs WHERE doc=?',b.id);
    const receipt=kitReceipts(db,l.id).find(x=>x.doc===d.source&&x.line===l.id);
    check(receipt&&d.status==='assemble','已开工批次只可改期');
    const used=one(db,'SELECT COUNT(*) AS n FROM kit_cabinets x JOIN kit_docs k ON k.doc=x.plan WHERE k.source=? AND x.line=? AND x.plan<>?',d.source,l.id,b.id).n;
    check(q.plus(used).lte(receipt.received),'超出该转序行可用数量');
    for(const code of codes){
      const current=one(db,'SELECT * FROM kit_cabinets WHERE code=?',code);
      check(!current||current.plan===b.id,'柜码已被其他批次占用');
      check(receipt.assembly?receipt.codes.includes(code):!one(db,'SELECT 1 FROM assembly_units WHERE code=?',code),'柜码不属于原转序来源');
    }
    if(apply){
      for(const code of new Set([...before,...codes])){
        if(codes.includes(code)===before.includes(code))continue;
        const adding=codes.includes(code);
        if(adding)exec(db,"INSERT INTO kit_cabinets(code,plan,line,contract,product,stage,updated) VALUES(?,?,?,?,?,'assemble',?)",code,b.id,l.id,data.contract,data.product,j.updated);
        else check(exec(db,"DELETE FROM kit_cabinets WHERE code=? AND plan=? AND stage='assemble'",code,b.id).changes,'柜码状态已变更');
        exec(db,`INSERT INTO kit_events(doc,rev,code,line,action,actor,stamp,before_state,after_state,number,contract)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`,b.id,r.rev+1,code,l.id,'kitPlanChange',u.id,j.updated,adding?'':'assemble',adding?'assemble':'',d.number,d.contract);
      }
      data.codes=codes.join('\n');
      if(q.eq(0))exec(db,"UPDATE kit_docs SET status='stopped',updated=? WHERE doc=?",j.updated,b.id);
    }
  }
  if(!kit){
    const g=approvedRows(db,c.head,true)?.get(l.group);
    check(g&&!g.invalid&&q.lte(g.capacity.minus(g.scheduled).plus(b.qty)),'超出同规格未排产数量');
    if(c.internal&&(p.codes||!q.eq(b.qty))){
      const codes=codesOf(p.codes,q.toNumber());
      for(const code of codes)check(l.held.some(x=>x.code===code&&(!x.batch||x.batch===b.id)&&!x.receipt&&!x.kind),'柜码已占用或不属于本单');
      if(apply){
        exec(db,'UPDATE internal_units SET batch=NULL WHERE batch=?',b.id);
        for(const code of codes)exec(db,'UPDATE internal_units SET batch=? WHERE code=? AND line=?',b.id,code,l.id);
        data._production.codes=codes;data.cabinetCode=codes.join('\n');
      }
    }
  }
  if(apply){
    data.due=p.due?(kit?p.due+(b.due.slice(10)||'T17:00'):p.due):b.due;data.quantity=q.toFixed();
    if(!kit&&q.gt(0))exec(db,'UPDATE production_batches SET quantity=? WHERE doc=?',data.quantity,b.id);
    exec(db,'INSERT INTO suite_plan_delta VALUES(?,?,?,?,?,?)',j.id,b.id,l.id,data.quantity,data.due,j.updated);
    record(db,r,data,u,j,['quantity','due','cabinetCode','codes'],q.eq(0));
    exec(db,"UPDATE flow_tasks SET rev=rev+1 WHERE record=? AND status='open'",r.id);
    if(!kit&&q.eq(0))for(const x of c.lines.filter(x=>x.group===l.group)){
      x.j.productionAt=x.plans.filter(y=>y.id!==b.id&&y.phase!=='stopped').at(-1)?.submitted||'';
    }
    refresh(db,c,j,u);
  }
  return {number:b.number,qty:b.qty,due:b.due,newQty:q.toFixed(),newDue:p.due||b.due,codes:b.codes};
}
export function inventory(db,c,l,j,u,apply){
  const p=j.payload,k=j.kind;
  const codes=cutCodes(p.codes),prior=[];
  if(k==='direct'){
    check(codes.length&&codesOf(p.codes,codes.length),'请填写直发柜码',422);
    for(const code of codes){
      const x=l.units.find(v=>v.code===code);
      check(x&&!x.internal&&!x.transfer&&(!x.stage||x.stage==='returned'),'直发柜码已下内部单、已出库或不属于本行');
      if(apply)move(db,j,l.id,1,{code});
    }
  }else if(k==='return'){
    const shipment=l.shipments.find(s=>s.id===p.shipment),q=quantity(p.qty,c.aux||!!shipment?.codes.length);
    check(shipment&&q.lte(shipment.qty),'超过原发货单净签收量');
    const after=n(c.money.signed).minus(l.signedAmount).plus(n(l.signed).minus(q).times(l.price).toFixed(2));
    check(n(c.money.statement).lte(after),'本次退货影响已对账金额，请先冲销对应账款');
    if(shipment.codes.length){
      for(const code of codesOf(p.codes,q.toNumber())){
        check(shipment.codes.includes(code),'柜码不属本次发货或已退回');
        if(apply){
          if(shipment.route==='C2'){
            const old=l.kit.find(x=>x.code===code&&x.shipping===p.shipment);
            check(old,'柜码已变更');prior.push(old);
            exec(db,'DELETE FROM kit_cabinets WHERE code=? AND line=?',code,l.id);
          }
          move(db,j,l.id,1,{code,shipment:p.shipment});
        }
      }
    }else if(apply)move(db,j,l.id,q,{shipment:p.shipment});
  }else if(k==='kitScrap'||k==='kitReverse'){
    check(codes.length&&codesOf(p.codes,codes.length),'请选择成套柜码',422);
    for(const code of codes){
      const x=l.kit.find(v=>v.code===code);
      check(x&&x.stage==='stock'&&x.received&&!x.shipping&&!x.posted,'柜码未入库、在途或已锁定');
      if(apply){
        prior.push(x);
        if(k==='kitScrap')exec(db,'DELETE FROM kit_cabinets WHERE code=? AND line=?',code,l.id);
        else exec(db,"UPDATE kit_cabinets SET stage='packed',inbound=NULL,warehouse=NULL,received=NULL,updated=? WHERE code=?",j.updated,code);
        move(db,j,l.id,1,{batch:x.plan,code});
      }
    }
  }else{
    const lot=l.lots.find(x=>x.id===p.lot),q=quantity(p.qty,c.internal);
    check(lot&&q.lte(lot.available),'库存不足、在途锁定或已冲销');
    check(!p.lot.startsWith('B-')||k==='scrap','备货转入不能按普通入库冲销');
    if(c.internal){
      for(const code of codesOf(p.codes,q.toNumber())){
        check(lot.codes.includes(code),'柜码已锁定、已转序或不属于本批');
        if(apply){
          prior.push(l.held.find(x=>x.code===code));
          exec(db,'UPDATE internal_units SET receipt=NULL,batch=CASE WHEN ? THEN NULL ELSE batch END WHERE code=?',Number(k==='scrap'),code);
          move(db,j,l.id,1,{code,batch:p.lot});
        }
      }
    }else if(apply)move(db,j,l.id,q,{batch:p.lot});
  }
  if(apply&&!c.aux)refresh(db,c,j,u);
  if(apply&&c.aux)exec(db,'UPDATE suite_aux SET rev=rev+1,stamp=? WHERE id=?',j.updated,c.id);
  return {code:l.code,prior,available:l.available,qty:p.qty||String(codes.length)};
}
