import Decimal from 'decimal.js';
import {hasRole} from '../shared/participants.js';
import {roles,operations,stockKinds,moneyKinds} from '../shared/life.js';
import {recordContext,version,fail} from './store.mjs';
import {shippingBalances} from './shipping-balances.mjs';
import {balances} from './stock-state.mjs';
import {approvedRows} from './production-state.mjs';
import {productGroup} from '../shared/production.js';
import {directoryRows} from './quote-directory.mjs';

export const D=Decimal.clone({precision:70}), n=x=>new D(x||0);
export const sum=(rows,fn=x=>x)=>rows.reduce((s,l)=>s.plus(fn(l)||0),n(0));
export const json=JSON.stringify,read=JSON.parse;
export const all=(db,q,...args)=>db.prepare(q).all(...args), one=(db,q,...args)=>db.prepare(q).get(...args);
export const exec=(db,q,...args)=>db.prepare(q).run(...args);
export function check(ok,message,status=409){if(!ok)fail(status,message)}
export const finance=u=>hasRole(u,'a1Finance'),admin=u=>hasRole(u,'admin');
export const elevated=u=>admin(u)||finance(u)||hasRole(u,'a1Review')||hasRole(u,'manager');
export const involved=u=>Object.keys(roles).some(k=>k!=='sales'&&k!=='service'&&hasRole(u,k));
export const commercial=(u,c)=>elevated(u)||hasRole(u,'sales')&&(c.owner===u.id||c.sales===u.id);
export const visible=(u,c)=>commercial(u,c)||involved(u);
export function mayRead(db,u,row){
  if(!row)return false;
  const ctx=recordContext(row,version(db,row.form,row.ver),u,{db});
  return !!ctx?.metadata('sysPhase');
}
export function party(db,id,form){
  const r=one(db,`SELECT body FROM records WHERE id=? AND form=? AND phase='stored' AND NOT EXISTS
    (SELECT 1 FROM quote_directory WHERE id=records.id AND enabled=0)`,id,form);
  check(r,'请选择有效的客户或供方',422);return read(r.body);
}
export function quantity(x,whole=false,zero=false){
  check(typeof x==='string'&&/^\d{1,12}(\.\d{1,4})?$/.test(x)&&(!whole||n(x).isInteger())&&(zero||n(x).gt(0)),'请填写有效'+(whole?'整数':'数量')+(zero?'':'，须大于零'),422);
  return n(x);
}
export function money(x,zero=false){
  check(typeof x==='string'&&/^\d{1,14}(\.\d{1,2})?$/.test(x)&&(zero||n(x).gt(0)),'金额须为'+(zero?'非负数':'正数')+'，最多两位小数',422);return n(x);
}
export function day(x){
  check(/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x,'计划日期无效',422);return x;
}
export function moves(db,line){return all(db,'SELECT * FROM suite_moves WHERE line=? ORDER BY id',line)}
export function partStock(db){
  const out=new Map();
  for(const r of all(db,"SELECT * FROM suite_moves WHERE kind IN ('parts','consume') ORDER BY id")){
    const s=out.get(r.code)||{code:r.code,product:r.line,qty:'0'};
    s.qty=n(s.qty).plus(r.qty).toFixed();out.set(r.code,s);
  }
  return [...out.values()];
}
export function ledger(db,id,signed){
  const entries=all(db,'SELECT * FROM suite_finance WHERE source=? ORDER BY rowid',id);
  const voids=new Set(entries.filter(r=>r.kind==='void').map(r=>r.ref));
  const totals={statement:'0.00',invoice:'0.00',receive:'0.00',offset:'0.00'};
  for(const e of entries){
    e.details=read(e.details);e.voided=voids.has(e.id);
    if(!e.voided&&e.kind!=='void')totals[e.kind]=n(totals[e.kind]).plus(e.amount).toFixed(2);
    if(e.kind==='receive')e.unused=n(e.amount).minus(sum(entries.filter(r=>r.kind==='offset'&&r.ref===e.id&&!voids.has(r.id)),x=>x.amount)).toFixed(2);
  }
  return {entries,...totals,signed:n(signed).toFixed(2),unbilled:n(totals.statement).minus(totals.invoice).toFixed(2),
    pending:n(signed).minus(totals.statement).toFixed(2),due:n(totals.statement).minus(totals.offset).toFixed(2),
    credit:n(totals.receive).minus(totals.offset).toFixed(2)};
}
function signs(db,l,ms,kit){
  const rows=all(db,`SELECT d.doc id,d.number,d.route,d.updated stamp,e.quantity qty FROM shipping_docs d
    JOIN shipping_entries e ON e.doc=d.doc WHERE e.line=? AND d.status='done' AND d.route<>'kit'`,l.id);
  const list=new Map();
  const add=(id,number,route,qty,stamp,code)=>{
    const item=list.get(id)||{id,number,route,qty:'0',codes:[],stamp};
    item.qty=n(item.qty).plus(qty).toFixed();if(code)item.codes.push(code);list.set(id,item);
  };
  for(const r of rows)add(r.id,r.number,r.route,r.qty,r.stamp);
  for(const k of kit)if(k.shipStatus==='done'&&k.delivered)add(k.shipping,k.shipNo,'C2',1,k.delivered,k.code);
  for(const x of ms)if(x.kind==='direct')add(x.job,'直发-'+x.job.slice(-8),'direct',x.qty,x.stamp,x.code);
  for(const x of ms)if(x.kind==='return'){
    // C2's current serial list already excludes items moved to quarantine.
    const s=list.get(x.shipment);if(!s||s.route==='C2')continue;
    s.qty=n(s.qty).minus(x.qty).toFixed();s.codes=s.codes.filter(c=>c!==x.code);
  }
  return [...list.values()];
}
export function snapshot(db){return {ship:shippingBalances(db),stock:balances(db)}}
function lineFacts(db,l,c,groups,stat){
  const data=read(l.data),j=data.j,ms=moves(db,l.id),s=stat.ship.line(l.id),inbound=stat.stock.line(l.id);
  const group=groups?.get(productGroup(j));
  const kit=all(db,`SELECT k.*,d.status shipStatus,d.number shipNo FROM kit_cabinets k LEFT JOIN kit_docs d ON d.doc=k.shipping WHERE k.line=?`,l.id);
  const units=all(db,`SELECT u.*,b.number internalNo,t.number transferNo FROM assembly_units u LEFT JOIN assembly_batches b ON b.doc=u.internal
    LEFT JOIN assembly_batches t ON t.doc=u.transfer WHERE u.line=?`,l.id);
  for(const u of units){
    u.stage=kit.find(x=>x.code===u.code)?.stage;
    const last=ms.filter(x=>x.code===u.code&&['direct','return'].includes(x.kind)).at(-1);
    if(last&&!u.stage)u.stage=last.kind==='return'?'returned':'direct';
  }
  const shipments=signs(db,l,ms,kit),signed=sum(shipments,x=>x.qty);
  const held=all(db,`SELECT i.code,i.batch,i.receipt,m.kind FROM internal_units i LEFT JOIN internal_moves m ON m.code=i.code AND
    m.id=(SELECT MAX(id) FROM internal_moves WHERE code=i.code) WHERE i.line=?`,l.id);
  const batches=all(db,`SELECT DISTINCT e.batch id,b.number FROM stock_entries e JOIN production_batches b ON b.doc=e.batch WHERE e.line=?`,l.id);
  for(const x of ms.filter(x=>x.kind==='allocate'))if(!batches.some(b=>b.id===x.batch))batches.push({id:x.batch,number:'备货转入'});
  const lots=batches.map(b=>{
    const v=stat.ship.lot(b.id,l.id),codes=held.filter(h=>h.batch===b.id&&h.receipt&&!h.kind).map(h=>h.code);
    return {...b,codes,available:c.internal?String(codes.length):v.available,held:c.internal?String(held.filter(h=>h.batch===b.id&&h.kind==='lock').length):v.held};
  });
  const plans=all(db,`SELECT b.doc id,b.number,b.quantity qty,b.submitted,r.phase,r.body FROM production_batches b JOIN production_lines p ON p.doc=b.doc
    JOIN records r ON b.doc=r.id WHERE p.line=? ORDER BY b.run`,l.id).map(({body,...v})=>{
    const b=read(body);return {...v,due:b.due,codes:b._production?.codes||[],packed:b.finishedQty||'0'};
  });
  const kitPlans=all(db,`SELECT DISTINCT d.doc id,d.number,r.phase,r.body FROM kit_docs d JOIN kit_cabinets k ON k.plan=d.doc JOIN records r ON r.id=d.doc WHERE k.line=?`,l.id)
    .map(({body,...v})=>({...v,due:read(body).due,qty:read(body).quantity,codes:read(body).codes?.split(/[,\s]+/)||[]}));
  const returns=sum(ms.filter(x=>x.kind==='return'),x=>x.qty);
  const outgoing=c.assembly?n(kit.filter(k=>k.posted).length).plus(units.filter(x=>x.stage==='direct').length):
    c.internal?n(held.filter(x=>x.kind==='out').length):n(s.quantity);
  const shippingReserved=c.assembly?n(kit.filter(k=>k.shipping&&!k.posted).length):n(s.reserved);
  const available=c.assembly?n(kit.filter(x=>x.stage==='stock').length):sum(lots,x=>x.available);
  const reserved=c.assembly?shippingReserved:sum(lots,x=>x.held);
  const planned=c.assembly?n(kit.length):n(group?.scheduled);
  const packed=c.assembly?n(kit.filter(k=>k.inbound||k.stage==='packed').length):sum(plans.filter(b=>b.phase!=='stopped'),b=>b.packed);
  return {id:l.id,row:l,data,j,qty:j.qty,code:j.code,name:j.name,spec:j.spec,unit:j.unit,cabinet:j.cabinet,delivery:j.delivery,price:j.price,
    subtotal:j.subtotal,itemCode:j.itemCode,group:group?.key,design:group?.lines.find(x=>x.row.id===l.id)?.state,
    plans,kitPlans,kit,units,held,ms,lots,shipments,signed:signed.toFixed(),signedAmount:signed.times(j.price).toFixed(2),
    planned:planned.toFixed(),packed:packed.toFixed(),stock:c.assembly?String(kit.filter(k=>k.received).length):inbound.quantity,
    stockPending:inbound.reserved,outgoing:outgoing.toFixed(),shippingReserved:shippingReserved.toFixed(),available:available.toFixed(),
    locked:reserved.toFixed(),returned:returns.toFixed()};
}
export function facts(db,id,stat){
  const a=one(db,'SELECT * FROM suite_aux WHERE id=?',id);
  let c;
  if(a){
    const b=read(a.body),reserve=a.kind==='reserve',signed=a.phase==='done'&&!reserve?b.qty:'0';
    const used=sum(moves(db,id).filter(x=>x.kind==='transfer'),x=>x.qty);
    const l={id,code:b.part||b.itemCode||a.number,name:b.product,spec:b.spec,unit:b.unit,cabinet:b.cabinet,qty:b.qty,price:b.price,
      subtotal:n(b.qty).times(b.price||0).toFixed(2),signed,signedAmount:n(signed).times(b.price||0).toFixed(2),available:reserve&&a.phase==='done'?n(b.qty).minus(used).toFixed():'0',
      returned:'0',outgoing:reserve?used.toFixed():signed,planned:b.due?b.qty:'0',packed:b.packed?b.qty:'0',stock:reserve&&a.phase==='done'?b.qty:'0',
      locked:'0',lots:[],shipments:[],plans:[],kitPlans:[],units:[],kit:[],ms:[]};
    l.ms=moves(db,id).filter(x=>['transfer','return','resend'].includes(x.kind));
    if(a.kind==='accessory'&&a.phase==='done'){
      l.shipments=[{id:a.id,number:a.number,qty:b.qty,stamp:b.signedAt,route:'parts',codes:[]}];
      for(const m of l.ms){
        if(m.kind==='resend')l.shipments.push({id:m.job,number:'补发-'+m.job.slice(-8),qty:m.qty,stamp:m.stamp,route:'parts',codes:[]});
        if(m.kind==='return'){
          const orig=l.shipments.find(x=>x.id===m.shipment);
          orig.qty=n(orig.qty).minus(m.qty).toFixed();
          l.returned=n(l.returned).plus(m.qty).toFixed();
        }
      }
      l.signed=sum(l.shipments,x=>x.qty).toFixed();l.outgoing=l.signed;
      l.signedAmount=n(l.signed).times(l.price).toFixed(2);
    }
    c={id,aux:true,kind:a.kind,reserve,head:a,body:b,number:a.number,buyer:b.customer||'备货库',owner:a.owner,phase:a.phase,updated:a.stamp,lines:[l],description:b.detail||b.reason};
  }else{
    const h=one(db,"SELECT * FROM order_headers WHERE source=? AND status='active'",id);
    if(!h)return;
    const r=one(db,'SELECT * FROM records WHERE id=?',id),body=read(r.body),d=read(h.data);
    c={id,head:h,record:r,kind:r.form,assembly:r.form==='a2-assembly',internal:r.form==='a2-internal',body,owner:r.owner,
      sales:body.salesManager,number:h.contract_no,buyer:body._labels?.buyer||d.buyer,description:body.description||d.description,
      phase:r.phase,updated:h.updated,quote:body.quoteRef||one(db,'SELECT quote FROM suite_links WHERE source=?',id)?.quote,material:[d.materialStage,d.purchaseStage,d.powderStage].filter(Boolean).join(' · ')};
    const rows=all(db,'SELECT * FROM order_lines WHERE header=? AND active=1 ORDER BY position',h.id);
    const groups=approvedRows(db,h,true,true);stat||=snapshot(db);
    c.lines=rows.map(l=>lineFacts(db,l,c,groups,stat));
  }
  if(c.aux)c.quote=one(db,'SELECT quote FROM suite_links WHERE source=?',id)?.quote;
  c.total=sum(c.lines,l=>l.subtotal).toFixed(2);
  c.money=ledger(db,id,sum(c.lines,l=>l.signedAmount));
  c.closed=one(db,'SELECT stamp FROM suite_closed WHERE source=?',id)?.stamp;
  c.canceled=c.lines.every(l=>n(l.qty).eq(0));
  return c;
}
export function canStart(u,kind,c,l){
  const op=operations[kind];if(!op||!hasRole(u,op.role))return false;
  if(op.scope==='new')return !c;
  if(!c||!visible(u,c)||c.closed||c.canceled||op.role==='sales'&&!commercial(u,c))return false;
  if(op.scope==='line'&&(!l||!n(l.qty).gt(0)))return false;
  if(c.reserve)return kind==='allocate'&&c.phase==='done'&&n(c.lines[0].available).gt(0);
  if(moneyKinds.includes(kind)||kind==='close')return !c.internal&&(!c.aux||c.phase==='done');
  if(kind==='link')return !c.internal&&!c.quote&&c.phase!=='withdrawn';
  if(c.aux)return c.kind==='accessory'&&c.phase==='done'&&
    (kind==='return'&&n(l.signed).gt(0)||kind==='resend'&&n(l.signed).lt(l.qty));
  if(['cancel','change'].includes(kind))return !c.internal;
  if(kind==='direct')return c.assembly;
  if(kind==='return')return !c.internal&&l.shipments.some(x=>n(x.qty).gt(0));
  if(kind==='kitPlan')return l.kitPlans.some(p=>p.phase==='active');
  if(kind==='kitScrap'||kind==='kitReverse')return l.kit.some(k=>k.stage==='stock');
  if(kind==='plan')return l.plans.some(p=>p.phase==='active');
  if(kind==='rectify')return l.plans.some(p=>p.phase!=='stopped');
  return stockKinds.includes(kind)&&l.lots.some(v=>n(v.available).gt(0));
}
function view(db,u,c){
  const price=commercial(u,c)&&!c.reserve,prices=price||admin(u);
  const allowed=l=>Object.keys(operations).filter(k=>canStart(u,k,c,l)&&operations[k].scope===(l?'line':'contract'));
  const fields=['id','kind','number','buyer','description','phase','closed','updated','canceled','internal','assembly','reserve','aux'];
  const out={rev:c.head.rev,...Object.fromEntries(fields.map(k=>[k,c[k]])),actions:allowed(),lines:[]};
  const q=c.quote&&one(db,"SELECT * FROM records WHERE id=? AND form='quote'",c.quote);
  if(price&&q&&mayRead(db,u,q))out.quote={id:q.id,number:read(q.body).quoteNo};
  if(!c.aux){
    out.canRead=mayRead(db,u,c.record);
    const documents=all(db,`SELECT id,form,phase,updated FROM records WHERE id IN (
      SELECT doc FROM production_batches WHERE header=? UNION SELECT doc FROM stock_receipts WHERE header=?
      UNION SELECT doc FROM shipping_docs WHERE header=? UNION SELECT doc FROM design_batches WHERE header=?
      UNION SELECT doc FROM kit_docs WHERE line IN (SELECT id FROM order_lines WHERE header=?)
      UNION SELECT doc FROM assembly_batches WHERE line IN (SELECT id FROM order_lines WHERE header=?)
    ) ORDER BY updated DESC`, ...Array(6).fill(c.head.id));
    out.documents=documents.filter(x=>mayRead(db,u,one(db,'SELECT * FROM records WHERE id=?',x.id)));
    out.trace=all(db,`SELECT action,stamp,status FROM order_runs WHERE source=? ORDER BY id DESC`,c.id);
    out.openTasks=all(db,"SELECT DISTINCT node FROM flow_tasks WHERE record=? AND status='open'",c.id).map(x=>x.node);
    out.material=c.material;
  }
  if(price&&!c.internal){
    out.total=c.total;
    out.money=finance(u)||admin(u)?c.money:{...c.money,entries:[]};
  }
  out.lines=c.lines.map(l=>{
    const {row,data,j,ms,price,subtotal,signedAmount,...v}=l;
    return {...v,actions:allowed(l),...(prices&&{price,subtotal,signedAmount}),movements:ms.map(({kind,qty,code,stamp,batch,shipment})=>({kind,qty,code,stamp,batch,shipment}))};
  });
  return out;
}
export function matchReserve(a,l){
  return ['spec','cabinet','unit'].every(k=>a[k]===l[k])&&a.product===l.name&&(!a.itemCode||a.itemCode===l.itemCode);
}
export function overview(db,u){
  const stat=snapshot(db),contracts=[];
  const ids=all(db,"SELECT source AS id,updated FROM order_headers WHERE status='active' UNION ALL SELECT id,stamp FROM suite_aux ORDER BY updated DESC");
  const allFacts=ids.map(x=>facts(db,x.id,stat)).filter(c=>visible(u,c)||c.record&&mayRead(db,u,c.record));
  for(const c of allFacts){
    const v=view(db,u,c);
    if(v.actions.includes('allocate'))v.targets=allFacts.filter(t=>t.kind==='a1-contract'&&!t.closed&&!t.canceled)
      .flatMap(t=>t.lines.filter(l=>matchReserve(c.body,l)&&n(l.qty).gt(0)).map(l=>({id:l.id,name:t.number+' · '+l.code+' · '+l.spec})));
    contracts.push(v);
  }
  const canAdd=Object.keys(operations).filter(k=>canStart(u,k));
  const list=canAdd.includes('repair')?directoryRows(db,u.directory).filter(x=>x.enabled&&['customers','issuers'].includes(x.kind))
    .map(r=>({id:r.id,name:r.values.company,kind:r.kind})):undefined;
  return {contracts,canAdd,list,parts:elevated(u)||hasRole(u,'sales')||hasRole(u,'a1SheetStock')||hasRole(u,'a1ShipWarehouse')?partStock(db):undefined};
}
