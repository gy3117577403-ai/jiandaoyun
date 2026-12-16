import {productGroup} from '../shared/production.js';
import {groupBatches,visibleBatches,Exact} from './production-state.mjs';
import {visibleSupply} from './materials.mjs';
import Decimal from 'decimal.js';
import { registerOrderAdmin } from './order-admin.mjs';
import {designCredits,assignmentDone,stateOf} from './design-state.mjs';
import { approvedOrder } from './order-ledger.mjs';
import { isAdmin } from './accounts.mjs';
import { entryNode, fail, formRow, mayStart, recordContext, sourcesFor, version, visibleTasks, visibleValues } from './store.mjs';
import { referenceView } from './references.mjs';
import { currentQuotation } from './quotation.mjs';

const form='a1-contract';
const matches=(q,...values)=>!q||values.some(v=>String(v??'').toLowerCase().includes(q));
const query=req=>String(req.query.q||'').trim().toLowerCase().slice(0,100);
const label=(v,key)=>v[key]?v._labels?.[key]:undefined;

// A read-only view. Never create a downstream order, a reservation or a writeback on GET.
// A saved agreement alone isn't approval. A return to registration, termination or withdrawal
// also takes the contract out of the detail view until it reaches approval again.
import {unified} from './suite-db.mjs';
function reviewed(db,row,s,body,ctx) {
  return ctx.metadata('sysPhase')&&ctx.metadata('sysTask')&&approvedOrder(db,row,s,body);
}

// The ledger is never a second read grant. Recheck both the target and each mapped
// source field against the current actor's actual A1 view, including reference rights.
function savedLines(db,head,rule,v,sources,source,user){
  const planned=groupBatches(db,head.id),shown=new Map();
  const credits=designCredits(db,head.id),assigned=assignmentDone(db,source);
  const allowed=new Map((v.orderItems||[]).map(line=>[line._row,line]));
  const lines=[];
  for(const stored of db.prepare('SELECT * FROM order_lines WHERE header=? AND active=1 ORDER BY position').iterate(head.id)){
    const line=allowed.get(stored.source_row);
    if(!line)continue;
    const {j,needsDrawing,deliveryAt,stock,shipping,kit}=JSON.parse(stored.data);
    const credit=credits.get(stored.id);
    const state=stateOf(j,assigned,credit?.done,credit?.returned);
    const visible=Object.hasOwn(line,'productCode')&&Object.hasOwn(line,'netQty');
    const show=(key,field)=>Object.hasOwn(line,field)&&Object.hasOwn(line,rule?.mappings?.[key]?.from)?j[key]:undefined;
    const key=productGroup(j);
    let production;
    if(visible&&planned.has(key)&&Object.hasOwn(line,'spec')&&Object.hasOwn(line,'itemName')){
      if(!shown.has(key)){
        const p=planned.get(key);
        const batches=visibleBatches(db,user,p.batches);
        shown.set(key,{scheduled:p.scheduled.toFixed(),capacity:'0',batches,...(p.workshop&&{workshop:p.workshop})});
      }
      production=shown.get(key);
      if(state==='done'||state==='skip'&&unified(db))production.capacity=new Exact(production.capacity).plus(j.qty).toFixed();
      production.available=new Exact(production.capacity).minus(production.scheduled).toFixed();
    }
    lines.push({id:stored.id,...(production&&{production,productionAt:j.productionAt,...(stock&&{stock})}),...(visible&&{...(kit&&{kit}),...(shipping&&{shipping}),design:state,
      ...(state==='done'&&{completed:j.designedAt||undefined,designer:j.designer||undefined})}),code:show('code','productCode'),job:show('job','job'),purchaseNo:show('purchaseNo','purchaseNo'),
      name:show('name','itemName'),spec:show('spec','spec'),qty:show('qty','netQty'),
      unit:sources.contractOptions?.rows.some(r=>r.id===line.qtyUnit)?show('unit','qtyUnit'):undefined,
      price:show('price','price'),subtotal:show('subtotal','subtotal'),
      delivery:line.deliveryAt?deliveryAt:undefined,drawing:line.needsDrawing?needsDrawing:undefined});
  }
  return lines;
}

function contracts(db,user) {
  const schemas=new Map(), references=new Map(), rows=[];
  for (const row of db.prepare('SELECT * FROM records WHERE form=? ORDER BY updated DESC,id').iterate(form)) {
    if(!schemas.has(row.ver)) schemas.set(row.ver,version(db,form,row.ver));
    const s=schemas.get(row.ver),ctx=recordContext(row,s,user,{db});
    if(!ctx) continue;
    const body=JSON.parse(row.body);
    const key=JSON.stringify([row.ver,ctx.node.permissions]);
    if(!references.has(key)) references.set(key,sourcesFor(db,user,s,ctx.node));
    const sources=references.get(key);
    const v=referenceView(db,user,s,visibleValues(s,ctx.node,body,ctx.fileGrants),body,sources);
    const tasks=visibleTasks(ctx,s,body,user).map(({id,node,label,canAct,returned})=>({id,node,label,canAct,returned}));
    const ready=reviewed(db,row,s,body,ctx);
    const head=db.prepare('SELECT id,status,rev,rule_ver,data FROM order_headers WHERE source=?').get(row.id);
    const managed=!!head||s.orderSync!==undefined;
    const lines=!ready?[]:managed?(head?.status==='active'?savedLines(db,head,s.orderSync||version(db,form,head.rule_ver).orderSync,v,sources,row.id,user):[]):(v.orderItems||[]).map(line=>({
      id:line._row, code:line.productCode, job:line.job, purchaseNo:line.purchaseNo,
      name:line.itemName, spec:line.spec, qty:line.netQty,
      unit:sources.contractOptions?.rows.some(r=>r.id===line.qtyUnit)?label(line,'qtyUnit'):undefined,
      price:line.price, subtotal:line.subtotal, delivery:line.deliveryAt, drawing:line.needsDrawing,
    }));
    const productionBatches=[...new Set(lines.flatMap(l=>l.production?.batches.map(b=>b.number)||[]))].length;
    const counted=lines.filter(l=>l.design&&!['skip','excluded'].includes(l.design));
    const owner=assignmentDone(db,row.id)&&v.technicalOwner;
    const supply=ready&&head?.status==='active'&&visibleSupply(JSON.parse(head.data),ctx);
    rows.push({id:row.id,...(productionBatches&&{productionBatches}),...(supply&&{supply}),
      ...(lines.some(l=>l.design)&&{progress:{total:counted.length,done:counted.filter(l=>l.design==='done').length,
        ...(owner&&{owner,due:v.drawingDue})}}),
      ...(isAdmin(user)&&{sync:head?.status||(!managed?'legacy':s.orderSync?.enabled?'pending':'off'),rev:row.rev}),
      number:v.contractNo,quote:label(v,'quoteRef'),buyer:label(v,'buyer'),supplier:label(v,'supplier'),
      signed:v.signedAt, total:v.contractTotal, urgency:v.urgency, tasks, lines,
      phase:ctx.canAct||ctx.canManage||ctx.metadata('sysPhase')?row.phase:undefined});
  }
  return rows;
}

export function priceDecision(quote,deal) {
  if(!quote.lines.length) return '原报价仅有总价，需手工录入明细';
  if(quote.terms?.basis!=='含税') return '原报价不含税或税别未确认，需核定含税单价';
  if(!new Decimal(quote.total).eq(deal)) return '成交与批准金额不同，需分摊价差';
  if(!new Decimal(quote.sum).eq(quote.total)) return '报价合计存在取整差额，需核定单价';
  if(quote.lines.some(l=>new Decimal(l.price).decimalPlaces()>2||
      !new Decimal(l.price).mul(l.qty).toDecimalPlaces(2).eq(l.subtotal))) return '单价精度与合同不符，需复核各行';
  return '';
}

export function wonQuotes(db,user,q,form='a1-contract') {
  const published=formRow(db,form).published;
  if(!published) fail(409,'合同登记尚未发布');
  const s=version(db,form,published),entry=entryNode(s,user,form);
  if(!mayStart(s,user,form)) fail(403,'没有发起 A1 合同的权限');
  const fields=['hasQuote','quoteRef','supplier','buyer','orderItems'];
  if(!['V26','V28'].includes(s.source?.flowVersion)||fields.some(id=>entry.permissions[id]!=='edit')) fail(403,'当前版本或发起权限不支持带入报价');
  const sources=sourcesFor(db,user,s,entry);
  const choices=new Map((sources.quote?.rows||[]).filter(r=>!r.unavailableFor?.includes('quoteRef')).map(r=>[r.id,r]));
  const seen=new Set(contracts(db,user).filter(c=>c.phase!=='stopped'&&c.quote).map(c=>c.quote));
  const hits=[];
  for (const row of db.prepare("SELECT * FROM records WHERE form='quote' AND phase='done' ORDER BY updated DESC,id").iterate()) {
    const option=choices.get(row.id);
    if(!option?.values.quoteNo||!option.values.deal) continue;
    const source=version(db,'quote',row.ver), ctx=recordContext(row,source,user,{db});
    if(!ctx?.metadata('sysPhase')) continue;
    const data=visibleValues(source,ctx.node,JSON.parse(row.body),ctx.fileGrants);
    if(data.result!=='won'||!data.deal||!new Decimal(data.deal).gt(0)) continue;
    const doc=currentQuotation(db,row,source,user,ctx);
    if(!doc || !matches(q,doc.number,doc.customer,doc.project)) continue;
    // Use the same record IDs and labels as both selectors, never a fuzzy match by name.
    const exact=(catalog,id,name)=>sources[catalog]?.rows.some(r=>r.id===id&&r.values.company===name);
    if(!exact('customers',data.customer,doc.customer)||!exact('issuers',data.issuer,doc.issuer)) continue;
    const column=key=>entry.permissions[key]==='edit';
    const warning=priceDecision(doc,data.deal);
    const lines=doc.lines.map(l=>{
      const units=sources.contractOptions?.rows.filter(r=>r.values.optionType==='unit'&&r.values.optionName===l.unit)||[];
      const values={itemName:l.name,spec:l.spec,qty:l.qty,qtyUnit:units.length===1?units[0].id:undefined,
        price:warning?undefined:l.price};
      return Object.fromEntries(Object.entries(values).filter(([key,v])=>column(key)&&v!==undefined));
    });
    hits.push({id:row.id,rev:row.rev,version:published,number:doc.number,edition:doc.edition,project:doc.project,
      customer:doc.customer,buyer:data.customer,supplier:data.issuer,issuer:doc.issuer,deal:data.deal,
      basis:doc.terms?.basis,warning,lines,linked:seen.has(doc.number)});
    if(hits.length===30) break;
  }
  return hits;
}
export function registerOrders(app,db,admin) {
  registerOrderAdmin(app,db,admin);
  app.get('/api/orders',(req,res)=>res.json(contracts(db,req.user)));
  app.get('/api/orders/quotes',(req,res)=>res.json(wonQuotes(db,req.user,query(req),req.query.target==='a2-assembly'?req.query.target:form)));
}
