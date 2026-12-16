import assert from 'node:assert/strict';
import {intent} from './pilot-fixture.mjs';
import {contractFromQuote} from '../shared/contract-from-quote.js';

export const task=(account,doc,values,action='submit',extra={},status=200)=>account.act(doc,values,action,
  {task:doc.taskId,taskRev:doc.taskRev,...extra},status);
export async function registerSample(sales,hit,{cancel=false,status=201}={}){
  const d=await sales.call('/forms/a1-contract/live');
  assert.equal(d.schema.writeback?.enabled||false,false);
  const v=contractFromQuote(d,d.initialValues,hit);
  assert.equal(v.quoteRef,hit.id);assert.equal(v.orderItems.length,2);
  assert.equal(v.contractNo,undefined);
  assert.throws(()=>contractFromQuote(d,v,hit),/避免覆盖/);
  assert.throws(()=>contractFromQuote(d,d.initialValues,{...hit,rev:hit.rev+1}),/变更/);
  const values={hasQuote:v.hasQuote,quoteRef:v.quoteRef,buyer:v.buyer,supplier:v.supplier,salesManager:'sales',
    signedAt:'2026-12-15T09:30',description:'隔离模拟 · '+v.description,layout:'yes',
    paymentTerms:'隔离样单，验收后付款',urgency:'regular',deliveryTerms:'交货时间见订货明细，仅供试用',
    orderItems:v.orderItems.map((l,i)=>({_row:l._row,job:'DEMO-J'+(i+1),internalCode:'D0'+(i+1),
      purchaseNo:'DEMO-P1',itemCode:'SAMPLE-0'+(i+1),itemName:l.itemName,cabinet:'contract_option_0',
      spec:l.spec,qty:l.qty,...(cancel&&i===0?{canceledQty:'1'}:{}),qtyUnit:l.qtyUnit,
      price:l.price,deliveryAt:'2026-12-30T09:00',needsDrawing:'yes'}))};
  return sales.call('/records','POST',{form:d.id,version:d.version,...intent(values)},status);
}
export async function parallelSample(users,id){
  const {a1Design:design,a1Layout:layout,a1Pmc:pmc,tech,sales}=users;
  for(const account of [design,pmc]){
    const [view]=await account.call('/orders');
    assert.equal(view.id,id);assert.equal(view.total,undefined);assert.equal(view.lines.length,2);
    assert.ok(view.lines.every(l=>l.price===undefined&&l.subtotal===undefined));
    assert.equal(view.quote,undefined);
    assert.equal(view.tasks.filter(t=>t.canAct).length,account===design?1:0);
  }
  const d=await design.get(id),l=await layout.get(id);
  await Promise.all([task(design,d,{designNeeded:'yes',technicalOwner:'tech'}),task(layout,l,{layoutOwner:'tech'})]);
  const [both]=await tech.call('/orders');
  assert.equal(both.tasks.filter(t=>t.canAct).length,2);
  const pending=await tech.get(id);
  const load=node=>tech.call('/records/'+id+'?task='+pending.pendingTasks.find(t=>t.node===node).id);
  const first=await load('materials'),second=await load('layoutComplete');
  await task(tech,first,{earlyPurchase:'no',nonstandard:'no'});
  const [active]=await sales.call('/orders');
  assert.equal(active.phase,'active');assert.equal(active.tasks.length,1);
  await task(tech,second,{layoutDone:'done'});
  const [end]=await sales.call('/orders');
  assert.equal(end.phase,'done');assert.equal(end.tasks.length,0);assert.equal(end.lines.length,2);
  return end;
}
