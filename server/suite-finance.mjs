import {randomUUID} from 'node:crypto';
import {operations} from '../shared/life.js';
import {reserveMonthly} from './monthly-numbers.mjs';
import {all,one,exec,n,sum,json,read,quantity,money,check,party,ledger,partStock,matchReserve,facts,day} from './suite-state.mjs';
import {approvedRows} from './production-state.mjs';
import {productGroup} from '../shared/production.js';

export function move(db,j,line,qty,opts={}){
  exec(db,'INSERT INTO suite_moves(job,line,batch,shipment,code,kind,qty,stamp) VALUES(?,?,?,?,?,?,?,?)',
    j.id,line,opts.batch||null,opts.shipment||null,opts.code||null,opts.kind||j.kind,n(qty).toFixed(),j.updated);
}
export function unposted(c){
  const m=c.money;
  check(['statement','receive','invoice','offset'].every(k=>n(m[k]).eq(0)),'存在对账、开票或收款流水，请先逐笔冲销');
}
export function registerMoney(db,c,j,u){
  const m=c.money,p=j.payload,k=j.kind;
  const ref=m.entries.find(e=>e.id===p.ref&&!e.voided&&e.kind!=='void');
  if(k==='void'||k==='offset')check(ref,'关联流水无效或已冲销');
  const v=k==='void'?n(ref.amount):money(p.amount);
  if(k==='void'&&ref.kind==='receive')check(n(ref.unused).eq(v),'请先冲销该笔收款的核销');
  if(k==='offset')check(ref.kind==='receive'&&v.lte(ref.unused),'核销超过该笔可用回款');
  check(!one(db,'SELECT 1 FROM suite_finance WHERE kind=? AND externalNo=?',k,p.externalNo),'该类凭证号已登记，请勿重复入账');
  exec(db,'INSERT INTO suite_finance VALUES(?,?,?,?,?,?,?,?,?)',j.id,c.id,k,v.toFixed(2),p.externalNo,ref?.id||null,u.id,j.updated,
    json({reason:p.reason,tax:p.tax,reference:ref?.externalNo}));
  const t=ledger(db,c.id,m.signed);
  check(n(t.pending).gte(0),'对账不得超过净签收金额');
  check(n(t.unbilled).gte(0),'开票不得超过已对账金额，冲销时先冲发票');
  check(n(t.receive).lte(t.statement),'回款总额不得超过已对账金额，请先处理回款');
  check(n(t.due).gte(0)&&n(t.credit).gte(0),'核销不得超过应收和未核销回款');
  return {amount:v.toFixed(2),before:m.due,after:t.due};
}
export function closable(db,c,j){
  check(c.phase==='done','合同或登记审批还有未办节点');
  check(!one(db,"SELECT id FROM suite_jobs WHERE source=? AND id<>? AND status IN ('open','returned')",c.id,j.id),'还有待办或退回未撤销的业务');
  for(const l of c.lines){
    check(n(l.signed).eq(l.qty)&&!n(l.shippingReserved).gt(0),'仍有未交清、未回单或待发的产品');
    check(!n(l.stockPending).gt(0)&&!n(l.available).gt(0)&&!n(l.locked).gt(0)&&![...l.plans,...l.kitPlans].some(b=>b.phase==='active'),'存在未清库存或生产计划');
    for(const x of l.units)if(x.internal)check(!one(db,"SELECT 1 FROM suite_jobs WHERE source=? AND status IN ('open','returned')",x.internal),'关联内部单还有待办');
  }
  const m=c.money;
  check(['signed','statement','invoice','receive','offset'].every(k=>n(m[k]).eq(c.total)),'交付、对账、开票、回款和核销金额需与合同金额一致');
}
export function auxStart(db,j,u){
  const p=j.payload,k=j.kind,qty=quantity(p.qty,true);
  let body={...p},number;
  if(k==='reserve'){
    number='B-'+j.updated.slice(0,10).replaceAll('-','')+'-'+j.id.slice(-8).toUpperCase();
  }else{
    const customer=party(db,p.buyer,'customers'),issuer=party(db,p.supplier,'issuers');
    body.customer=customer.company;body.issuer=issuer.company;
    money(p.price,true);
    const part=k==='accessory'||!!p.part;
    check(k!=='accessory'||p.part,'配件销售必须选择配件编码',422);
    if(part){
      const need=k==='accessory'?qty:quantity(p.partQty,true);
      const source=partStock(db).find(x=>x.code===p.part);
      check(k!=='accessory'||!source||source.product===p.product,'品名与配件编码不匹配',422);
      check(need.lte(source?.qty||0),'配件库存不足');
      body.partQty=need.toFixed();
    }else check(!p.partQty,'免配件时无需填写配件用量',422);
    const period=new Date(Date.parse(j.updated)+8*3600000).toISOString().slice(0,7);
    number=reserveMonthly(db,{form:k==='repair'?'a3-repair':'a4-parts',ver:1,actor:u.id,request:j.id,record:j.id,
      field:{id:'contractNo',serial:{group:'contracts',digits:3}},binding:{prefix:issuer.contractCode,period}}).value;
  }
  exec(db,'INSERT INTO suite_aux VALUES(?,?,?,?,?,?,1,?)',j.id,k,number,u.id,json(body),'active',j.updated);
  return {number};
}
export function auxStep(db,j,stage){
  const a=one(db,'SELECT * FROM suite_aux WHERE id=?',j.source),b={...read(a.body),...j.payload};
  if(stage.label==='备货排产')day(b.due);
  if(stage.label==='包装完成')b.packed=j.updated;
  if(stage.label==='配件出库'){
    const item=partStock(db).find(x=>x.code===b.part);
    check(j.kind!=='accessory'||item?.product===b.product,'品名与配件编码不匹配',422);
    check(item&&n(item.qty).gte(b.partQty),'配件结余不足，出库已拦截');
    move(db,j,item.product,n(b.partQty).neg(),{kind:'consume',code:b.part});
    b.issued=j.updated;
  }
  if(stage.label==='签收核对')b.signedAt=j.updated;
  exec(db,'UPDATE suite_aux SET body=?,phase=?,stamp=?,rev=rev+1 WHERE id=?',json(b),j.status==='done'?'done':'active',j.updated,j.id);
}
export function replacement(db,c,j,mode){
  const q=quantity(j.payload.qty,true),l=c.lines[0];
  check(c.kind==='accessory'&&q.lte(n(l.qty).minus(l.signed)),'补发数量超过待补发数量');
  if(mode==='confirm'){
    check(one(db,"SELECT 1 FROM suite_moves WHERE job=? AND kind='consume'",j.id),'未完成配件出库');
    move(db,j,l.id,q,{code:l.code});
    exec(db,'UPDATE suite_aux SET rev=rev+1,stamp=? WHERE id=?',j.updated,c.id);
  }else{
    const item=partStock(db).find(x=>x.code===c.body.part);
    check(item&&n(item.qty).gte(q),'配件库存不足，退货待处理品不可直接补发');
    if(mode==='issue')move(db,j,item.product,q.neg(),{kind:'consume',code:item.code});
  }
}
export function parts(db,j,apply){
  const p=j.payload;
  check(p.part,'必须填写配件编码',422);quantity(p.qty,true);
  const existing=partStock(db).find(x=>x.code===p.part);
  check(!existing||existing.product===p.product,'同一配件编码的品名必须一致');
  if(apply)move(db,j,p.product,p.qty,{code:p.part});
}
export function allocate(db,j,c,apply){
  const p=j.payload,q=quantity(p.qty,true);
  const r=one(db,`SELECT h.source FROM order_lines l JOIN order_headers h ON h.id=l.header WHERE l.id=? AND l.active=1`,p.target);
  const target=r&&facts(db,r.source),l=target?.lines.find(x=>x.id===p.target);
  check(l&&target.kind==='a1-contract'&&!target.closed&&matchReserve(c.body,l),'备货与目标产品名称、规格、柜型、单位或编码不匹配');
  const g=approvedRows(db,target.head)?.get(productGroup(l.j));
  check(g&&!g.invalid&&['done','skip'].includes(l.design),'请先完成目标订单设计或确认免设计');
  check(q.lte(c.lines[0].available)&&q.lte(n(l.qty).minus(l.stock).minus(l.stockPending))&&q.lte(g.capacity.minus(g.scheduled)),'备货不足或目标行已排产、已入库');
  if(apply){
    move(db,j,c.id,q,{kind:'transfer',shipment:target.id});
    move(db,j,l.id,q,{batch:'B-'+c.id});
  }
  return target;
}
