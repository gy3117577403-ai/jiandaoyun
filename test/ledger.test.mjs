import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {unlinkSync,existsSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {localTrial,login,intent} from './pilot-fixture.mjs';
import {parallelSample,task} from './order-flow.mjs';
import {defaultOrderRule,jFields} from '../shared/order-rule.js';

const FORM='a1-contract', ledger=id=>'/order-sync/records/'+id;
const values=n=>({hasQuote:'no',buyer:'client_a',supplier:'issuer_a',salesManager:'sales',
  signedAt:'2026-12-11T09:30',description:'台账验收',layout:'yes',paymentTerms:'样单',urgency:'regular',deliveryTerms:'样单',
  orderItems:Array.from({length:n},(_,i)=>({_row:'row'+i,job:'J'+i,internalCode:'I'+i,purchaseNo:'P1',itemCode:'SAMPLE-'+i,
    itemName:'试用机柜',cabinet:'contract_option_0',spec:'600×800×2000',qty:'2',qtyUnit:'contract_option_7',
    price:'100.00',deliveryAt:'2026-12-30T09:00',needsDrawing:i%2?'no':'yes'}))});
const publish=async(admin,rule=defaultOrderRule(),edit=()=>{},status=200)=>{
  const d=await admin.call('/forms/'+FORM+'/draft');
  const schema={...d.schema,orderSync:rule};
  edit(schema);
  return admin.call('/forms/'+FORM+'/publish','POST',{schema,rev:d.rev},status);
};
async function setup(t,path){
  const fixture=await localTrial(t,{path});
  const {users,origin}=fixture;
  const {accounts}=await users.admin.call('/members/enable-examples','POST',{});
  for(const {id,password} of accounts)if(['a1Review','a1Design','a1Layout','a1Pmc'].includes(id))users[id]=await login(origin,id,password);
  return {...fixture,...users};
}
const entry=(sales,version=4,n=2)=>sales.call('/records','POST',{form:FORM,version,...intent(values(n))},201);
const proof=(sales,doc)=>task(sales,doc,{proofed:'checked'});
const approve=async(r,id)=>task(r,await r.get(id),{contractAgreed:'yes'});
const payload=doc=>({...intent({contractAgreed:'yes'}),rev:doc.rev,task:doc.taskId,taskRev:doc.taskRev});
const manual=d=>({rev:d.rev,ruleVersion:d.ruleVersion,headerRev:d.header?.rev||0,action:d.legacy?'backfill':'reconcile'});

test('J 39 项映射按发布版本执行，评审退回、暂存不入账，同请求仅一次，停用再启用保留原行，价格权限隔离',async t=>{
  const {users,admin,sales,a1Review:r,service,a1Design:design,observer,db}=await setup(t);
  const p=await publish(admin);
  assert.equal(p.published,4);
  const e=await entry(sales),id=e.id;
  const detail=()=>admin.call(ledger(id));
  assert.equal((await detail()).header,undefined);
  await proof(sales,e);
  await task(r,await r.get(id),{},'back',{target:'proof',comment:'回校对'});
  await proof(sales,await sales.get(id));
  await task(r,await r.get(id),{contractAgreed:'yes'},'save');
  assert.equal((await detail()).lines.length,0);
  await publish(admin,{...defaultOrderRule(),enabled:false});
  const data=payload(await r.get(id));
  await Promise.all([1,2,3].map(()=>r.call('/records/'+id,'PATCH',data)));
  await r.call('/records/'+id,'PATCH',{...data,values:{contractAgreed:'no'}},409);
  const first=await detail();
  assert.equal(first.ruleVersion,4);
  assert.equal(first.header.rev,1);
  assert.equal(first.runs.length,1);
  assert.equal(first.header.data.total,'400.00');
  assert.equal(first.lines.length,2);
  const j=first.lines[0].data.j;
  assert.equal(Object.keys(j).length,39);
  assert.equal(jFields.filter(f=>f.source).length,30);
  assert.equal(jFields.filter(f=>f.update).length,23);
  assert.equal(j.unit,'台');assert.ok(j.buyer);assert.ok(j.cabinet);
  assert.equal(j.spec,'600×800×2000');assert.equal(j.qty,'2');assert.equal(j.subtotal,'200.00');
  assert.equal(j.jingneng,'京能');assert.equal(j.assemblyNo,'外部订单');
  assert.equal(j.delivery,'2026-12-30');assert.equal(j.shipPlan,j.delivery);
  assert.equal(j.planDate,j.delivery);assert.equal(j.designPlan,'2026-12-27');
  assert.equal(j.designState,'0');assert.equal(first.lines[1].data.j.designState,'-1');
  assert.equal(j.technical,'未指定');assert.equal(j.sales,'sales');
  assert.equal(j.combinedKey,first.lines[1].data.j.combinedKey);
  assert.notEqual(j.code,first.lines[1].data.j.code);
  const run=first.runs[0].id;
  assert.equal((await admin.call('/order-sync/runs/'+run)).changes.length,3);
  for(const acct of [sales,design,observer]){
    for(const path of [ledger(id),'/order-sync/runs','/order-sync/runs/'+run])await acct.call(path,'GET',undefined,403);
    await acct.call(ledger(id),'POST',manual(first),403);
  }
  assert.deepEqual(await observer.call('/orders'),[]);
  assert.equal((await sales.call('/orders'))[0].lines[0].id,first.lines[0].id);
  await task(service,await service.get(id),{},'terminate');
  assert.equal((await detail()).header.status,'suspended');
  assert.deepEqual((await sales.call('/orders'))[0].lines,[]);
  await task(service,await service.get(id),{},'reactivate');
  const again=await detail();
  assert.deepEqual(again.lines.map(l=>l.id),first.lines.map(l=>l.id));
  await admin.call(ledger(id),'POST',manual(first),409);
  const same=await admin.call(ledger(id),'POST',manual(again));
  assert.equal(same.rev,again.header.rev);
  await parallelSample(users,id);
  const end=await detail();
  assert.equal(end.header.data.phase,'done');
  assert.equal(end.lines[0].original.j.technical,'未指定');
  assert.notEqual(end.lines[0].data.j.technical,'未指定');
  assert.equal(db.prepare('SELECT count(*) n FROM writeback_links').get().n,0);
  const other=await entry(sales,5);
  await proof(sales,other);await approve(r,other.id);
  const off=await admin.call(ledger(other.id));
  assert.equal(off.lines.length,0);assert.equal(off.canImport,false);
  assert.equal((await sales.call('/orders')).find(d=>d.id===other.id).lines.length,0);
});

test('一单十行并发评审，第二行写入中断全单回滚，原请求可重试，两个独立写入者仅一方通过',async t=>{
  const path=join(tmpdir(),'studio-j-'+randomUUID()+'.sqlite');
  const {admin,sales,a1Review:r,db}=await setup(t,path);
  t.after(()=>{for(const p of [path+'-wal',path+'-shm',path])if(existsSync(p))unlinkSync(p);});
  await publish(admin);
  const e=await entry(sales,4,10), id=e.id;
  await proof(sales,e);
  const before=await r.get(id),data=payload(before);
  const state=()=>['records','flow_tasks','requests','order_headers','order_lines','order_changes','writeback_links']
    .map(tbl=>db.prepare('SELECT * FROM '+tbl+' ORDER BY rowid').all());
  const original=state();
  db.exec("CREATE TRIGGER fail_j BEFORE INSERT ON order_lines WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'QA injected'); END;");
  const fail=await r.call('/records/'+id,'PATCH',data,503);
  assert.equal(fail.orderRolledBack,true);assert.doesNotMatch(fail.message,/QA injected/);
  assert.deepEqual(state(),original);
  assert.equal((await r.get(id)).taskRev,before.taskRev);
  const failures=await admin.call('/order-sync/runs?status=failed');
  assert.equal(failures.rows.length,1);assert.equal(failures.rows[0].created,0);
  db.exec('DROP TRIGGER fail_j');
  const wait=new SharedArrayBuffer(4);
  const worker=new Worker(`
    const {workerData:d,parentPort:p}=require('node:worker_threads');
    const {openStore}=require('./server/store.mjs');
    const {writeRecord}=require('./server/record-actions.mjs');
    const db=openStore(d.path),flag=new Int32Array(d.wait);
    p.postMessage('ready'); Atomics.wait(flag,0,0,5000);
    try{writeRecord(db,{id:'a1Review'},d.id,d.data);p.postMessage(200);}
    catch(e){p.postMessage(e.status||e.message);}
    finally{db.close();}
  `,{eval:true,workerData:{path,wait,id,data:{...data,requestId:randomUUID()}}});
  const exited=once(worker,'exit');
  assert.deepEqual(await once(worker,'message'),['ready']);
  const reply=once(worker,'message');
  const request=r.request('/records/'+id,'PATCH',data);
  Atomics.store(new Int32Array(wait),0,1);Atomics.notify(new Int32Array(wait),0);
  const outcomes=[(await request).status,...await reply];
  await exited;
  assert.deepEqual([...outcomes].sort(),[200,409]);
  await r.call('/records/'+id,'PATCH',data,outcomes[0]);
  const d=await admin.call(ledger(id));
  assert.equal(d.runs.length,2);assert.equal(d.lines.length,10);
  assert.equal(new Set(d.lines.map(l=>l.id)).size,10);
  assert.equal(new Set(d.lines.map(l=>l.data.j.code)).size,10);
  assert.equal(d.header.data.total,'2000.00');
  assert.equal(d.runs[0].created,10);assert.equal(d.runs[1].status,'failed');
  assert.equal((await r.get(id)).rev,before.rev+1);
});

test('旧版只读明细兼容，只有完成单可单独补录，重复操作幂等，补录不改合同或流程',async t=>{
  const {admin,sales,a1Review:r,users,db}=await setup(t);
  const e=await entry(sales,3), id=e.id;
  await proof(sales,e);await approve(r,id);
  const before=await admin.call(ledger(id));
  assert.equal(before.canImport,false);
  const rule=defaultOrderRule();
  rule.mappings.job.from='internalCode';delete rule.mappings.details;
  await publish(admin,rule);
  const active=await admin.call(ledger(id));
  assert.equal(active.canImport,false);
  await admin.call(ledger(id),'POST',manual(active),409);
  await parallelSample(users,id);
  const state=()=>['records','flow_tasks','requests','writeback_links'].map(tbl=>db.prepare('SELECT * FROM '+tbl+' ORDER BY rowid').all());
  const saved=state();
  const d=await admin.call(ledger(id));
  assert.equal(d.canImport,true);
  await admin.call(ledger(id),'POST',manual(before),409);
  const results=await Promise.all([0,1].map(()=>admin.request(ledger(id),'POST',manual(d))));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const done=await admin.call(ledger(id));
  assert.equal(done.canImport,false);assert.equal(done.lines.length,2);
  assert.equal(done.lines[0].data.j.job,'I0');assert.equal(done.lines[0].data.j.details,'');
  assert.equal((await sales.call('/orders'))[0].lines[0].job,'I0');
  assert.deepEqual(state(),saved);
});

test('发布拒绝误配，命中条件可选，流程完成时才入账',async t=>{
  const {admin,sales,a1Review:r,a1Design,tech,a1Layout}=await setup(t);
  const invalid=defaultOrderRule();invalid.mappings.qty.from='price';invalid.mappings.inspectionAt={from:'deliveryAt',update:true};
  const refused=await publish(admin,invalid,undefined,422);
  assert.match(refused.issues.join(' '),/订单映射/);
  await publish(admin,{...defaultOrderRule(),filter:'rush'});
  const ex=await entry(sales);
  await proof(sales,ex);await approve(r,ex.id);
  assert.equal((await admin.call(ledger(ex.id))).lines.length,0);
  await publish(admin,{...defaultOrderRule(),event:'finished',dateFallback:false});
  const e=await entry(sales,5), id=e.id;
  await proof(sales,e);await approve(r,id);
  const read=()=>admin.call(ledger(id));
  assert.equal((await read()).lines.length,0);
  await task(a1Design,await a1Design.get(id),{designNeeded:'yes',technicalOwner:'tech'});
  await task(tech,await tech.get(id),{earlyPurchase:'no',nonstandard:'no'});
  assert.equal((await read()).lines.length,0);
  await task(a1Layout,await a1Layout.get(id),{layoutOwner:'tech'});
  await task(tech,await tech.get(id),{layoutDone:'done'});
  const done=await read();
  assert.equal(done.header.data.phase,'done');
  assert.equal(done.lines[0].data.j.designPlan,'');
});

test('隔离规则允许退回校对时，同规格换序、改价、减量、增删行均保留原值和设计信息，失败可原样重试',async t=>{
  const {admin,sales,a1Design,a1Review:r,db}=await setup(t);
  await publish(admin,defaultOrderRule(),s=>{
    // 仅在试验版本开放回到校对、取消数量。实际 V26 的节点权限不改动。
    const stage=id=>s.flow.nodes.find(n=>n.id===id);
    stage('design').actions={...stage('design').actions,back:['proof']};
    stage('proof').permissions.canceledQty='edit';
  });
  const e=await entry(sales,4,3),id=e.id,detail=()=>admin.call(ledger(id));
  await proof(sales,e);
  const req=payload(await r.get(id));
  db.exec("CREATE TRIGGER fail_once BEFORE INSERT ON order_changes BEGIN SELECT RAISE(ABORT,'QA'); END;");
  await r.call('/records/'+id,'PATCH',req,503);
  assert.equal((await detail()).lines.length,0);
  db.exec('DROP TRIGGER fail_once');
  await r.call('/records/'+id,'PATCH',req);
  const first=await detail();
  const [a,b,c]=first.lines;
  db.prepare("UPDATE order_lines SET data=json_set(data,'$.j.designer','tech','$.j.inspectionAt','2026-12-29T11:00') WHERE id=?").run(a.id);
  await task(a1Design,await a1Design.get(id),{},'back',{target:'proof'});
  assert.equal((await detail()).header.status,'suspended');
  const items=values(3).orderItems;
  const second=[items[1],{...items[0],price:'110',canceledQty:'1',deliveryAt:'2027-01-10T09:00'}];
  const reproof=async rows=>{
    await task(sales,await sales.get(id),{proofed:'checked',orderItems:rows});
    assert.equal((await detail()).lines.filter(l=>l.active).length,0);
    await approve(r,id);
    return detail();
  };
  const after=await reproof(second);
  const [x,y,z]=after.lines;
  assert.equal(x.id,b.id);assert.equal(y.id,a.id);assert.equal(z.id,c.id);assert.equal(z.active,false);
  assert.equal(y.data.j.code,b.data.j.code);
  assert.equal(y.data.j.price,'110.00');assert.equal(y.original.j.price,'100.00');
  assert.equal(y.data.j.qty,'1');assert.equal(y.data.j.subtotal,'110.00');
  assert.equal(y.data.j.delivery,'2027-01-10');assert.equal(y.data.j.planDate,'2026-12-30');
  assert.equal(y.data.j.designPlan,'2026-12-27');assert.equal(y.data.j.designer,'tech');
  assert.equal(y.data.j.inspectionAt,'2026-12-29T11:00');
  assert.equal(after.header.data.total,'310.00');assert.equal(after.header.original.total,'600.00');
  assert.equal((await sales.call('/orders'))[0].lines.length,2);
  await task(a1Design,await a1Design.get(id),{},'back',{target:'proof'});
  const next=await reproof([...second,{...items[2],_row:'row3'}]);
  assert.equal(next.lines.length,4);assert.equal(next.lines.filter(l=>l.active).length,3);
  assert.notEqual(next.lines[2].id,c.id);
  const log=await admin.call('/order-sync/runs/'+after.runs[0].id);
  const changed=log.changes.find(c=>c.entity===a.id);
  assert.equal(changed.previous.j.qty,'2');assert.equal(changed.current.j.qty,'1');
  assert.equal((await admin.call('/order-sync/runs?status=failed')).rows.length,1);
});

test('撤回后原号重提，仅评审时入账的规则不随之后的设计指派改值，授权核对时按最新已保存数据更新',async t=>{
  const {admin,sales,a1Review:r,a1Design}=await setup(t);
  await publish(admin,{...defaultOrderRule(),event:'review'});
  const e=await entry(sales),id=e.id;
  const detail=()=>admin.call(ledger(id));
  const number=(await detail()).number;
  const draft=await task(sales,e,{},'withdraw');
  assert.equal(draft.phase,'draft');assert.equal((await detail()).runs.length,0);
  await task(sales,draft,{});
  await proof(sales,await sales.get(id));await approve(r,id);
  const first=await detail();
  assert.equal(first.number,number);assert.equal(first.lines.length,2);
  await task(a1Design,await a1Design.get(id),{designNeeded:'yes',technicalOwner:'tech'});
  const current=await detail();
  assert.equal(current.runs.length,1);
  assert.equal(current.lines[0].data.j.technical,'未指定');
  await admin.call(ledger(id),'POST',manual(first),409);
  const done=await admin.call(ledger(id),'POST',manual(current));
  assert.equal(done.updated,2);assert.equal(done.created,0);
  const after=await detail();
  assert.notEqual(after.lines[0].data.j.technical,'未指定');
  assert.equal(after.lines[0].id,first.lines[0].id);
  assert.equal(after.runs[0].action,'reconcile');
});
