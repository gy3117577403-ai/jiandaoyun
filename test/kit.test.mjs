import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shipTest,planData,goods,fleet,carrier,delivered} from './shipping-fixture.mjs';
import {installKitForms} from '../server/kit-setup.mjs';
import {kitReceipts} from '../server/kit-receipts.mjs';
import {login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';

async function transfer(f,pairs,stop='done'){
  const r=await f.submit(pairs,{kit:'yes'});
  await f.handle(f.a1Review,r,{decision:'agree'});await f.handle(f.clerk,r,planData);
  if(stop==='plan')return r;
  await f.lock(r,200,f.kit);if(stop==='lock')return r;
  await f.handle(f.kit,r,goods);return r;
}
test('只认成套收货完成的 C1，跨钣金批次合并同一行并保留来源',async t=>{
  const f=await shipTest(t),{db,order,handle,loader,kit}=f;
  await f.admin.call('/kit','GET',undefined,404);
  await f.admin.call('/members/kit-trial','POST',{},404);
  await f.stock();await f.pack('4');await f.stock(['2','2']);
  const [a,b]=await f.shipOptions();
  const other=await f.submit([[b,'1']]);
  await f.plan(other);await f.lock(other);await handle(loader,other,goods);
  const doc=await transfer(f,[[a,'3'],[b,'1']],'lock');
  assert.deepEqual(kitReceipts(db),[]);
  await handle(kit,doc,goods);
  const lines=kitReceipts(db);
  assert.equal(lines.length,2);
  const first=lines.find(l=>l.sheetProduct===a.fields.productCode);
  assert.equal(first.doc,doc.id);assert.equal(first.received,'3');assert.equal(first.receiver,'shipKit');
  assert.deepEqual(first.lots.map(l=>l.quantity).sort(),['1','2']);
  assert.equal(lines.find(l=>l!==first).received,'1');
  assert.equal((await order()).lines[1].shipping.quantity,'2');
  assert.equal(first.price,undefined);
  assert.deepEqual((await order()).lines.map(l=>l.kit.received),['3','1']);
  assert.deepEqual((await order()).lines.map(l=>l.kit.posted),[0,0]);
});

import {KIT_PLAN,KIT_IN,KIT_SHIP,KIT_OUT} from '../shared/kit.js';


const client={address:'测试园区二号门',contact:'模拟收货人',phone:'000-0000',packing:'整柜防护',requestedAt:'2027-02-09T09:00'};
const schedule={planOK:'yes',loadPlan:'2027-02-08T08:00',arrivalPlan:'2027-02-09T08:00'};
const sent={...delivered,deliveredAt:'2027-02-09T08:05'};
const productionFields=(product,codes)=>({contract:'CT-TEST-01',customer:'试用成套需方',name:'试用成套柜',cabinet:'工控柜',spec:'600×800×2000',
  product,quantity:String(codes.length),codes:codes.join('\n'),ordered:'yes',due:'2027-02-02T10:30'});
const start=(form,values,kitRef,version=1)=>({form,version,...(kitRef&&{kitRef}),...intent(values)});
const formPost=(u,form,values,ref,status=201)=>u.call('/records','POST',start(form,values,ref),status);
const opt=(u,id,status=200)=>u.call('/kit/options/'+id,'GET',undefined,status);

async function fixture(t){
  const f=await shipTest(t);
  const {admin,origin,users,creds,shipOptions,stock,handle,kit}=f;
  installKitForms(f.db,new Date().toISOString());
  const {accounts}=await admin.call('/members/kit-trial','POST',{});
  for(const {id,password} of accounts){
    users[id]=await login(origin,id,password);creds[id]=password;
  }
  const {kitClerk:writer,kitLead:lead,kitWire:wire,kitInspect:qa,kitStock:wh}=users;
  const [a,b]=await shipOptions();await stock();await transfer(f,[[a,'2'],[b,'4']]);
  const available=await opt(writer,KIT_PLAN);
  const first=available.find(x=>x.sheetProduct===a.fields.productCode),second=available.find(x=>x.sheetProduct===b.fields.productCode);
  const desk=(u=admin)=>u.call('/kit');
  const issue=(ref,codes,product='CT-01',extra={},status)=>formPost(writer,KIT_PLAN,{...productionFields(product,codes),...extra},ref.key,status);
  const pack=async r=>{
    for(const [u,id] of [[kit,'assemble'],[wire,'wire'],[qa,'inspect'],[kit,'pack']])
      await handle(u,r,{[id+'Done']:'yes'});
  };
  const produce=async(ref,codes,product)=>{const p=await issue(ref,codes,product);await pack(p);return p};
  const createIn=(codes,status)=>formPost(wh,KIT_IN,{codes:codes.join('\n'),warehouse:'试用成套库'},null,status);
  const put=async codes=>{const r=await createIn(codes);await handle(wh,r,{confirm:'yes'});return r};
  const ship=(codes,extra={},status)=>formPost(writer,KIT_SHIP,{...client,codes:codes.join('\n'),...extra},null,status);
  const approve=async(r,way=carrier)=>{
    await handle(f.a1Review,r,{decision:'agree'});await handle(lead,r,schedule);await handle(f.planner,r,way);
  };
  const createOut=(r,codes,status)=>formPost(wh,KIT_OUT,{codes:codes.join('\n')},r.id,status);
  const verify=async(r,codes)=>{const o=await createOut(r,codes);await handle(wh,o,{confirm:'yes'});return o};
  const backPlan=async(u,p,target,note,status)=>task(u,await u.get(p.id),{},'back',{target,kitReason:note},status);
  const setupStock=async()=>{await produce(first,['A1','A2']);await produce(second,['B1','B2'],'CT-02');await put(['A1','A2','B1','B2'])};
  return {...f,writer,lead,wire,qa,wh,first,second,kitDesk:desk,issue,packKit:pack,produce,createIn,put,ship,approve,createOut,verify,backPlan,setupStock};
}
test('成套样单贯通两种编码、逐台入库、第三方物流和归档，钣金库存与实发不重记',async t=>{
  const f=await fixture(t);
  const {writer,wh,first,second,issue,handle,kit,wire,qa,produce,put,ship,approve,verify,loader,finance,order,kitDesk,db,count}=f;
  const sheet=()=>db.prepare('SELECT * FROM shipping_entries').all(),before=sheet();
  const p=await issue(first,['A1','A2']);
  assert.match(p.values.number,/^CTJH\d{6}001$/);
  assert.equal((await kit.get(p.id)).node,'assemble');
  await handle(kit,p,{assembleDone:'yes'});await handle(wire,p,{wireDone:'yes'});await handle(qa,p,{inspectDone:'yes'});
  assert.equal((await order()).lines[0].kit.inspected,2);
  assert.deepEqual(await opt(wh,KIT_IN),[]);
  await handle(kit,p,{packDone:'yes'});
  await produce(second,['B1','B2'],'CT-02');
  const incoming=await put(['A1','A2','B1','B2']);
  assert.equal((await wh.get(incoming.id)).phase,'done');
  const r=await ship(['A1','B2']);
  assert.equal(r.values.number,'CTFH2702001');
  assert.equal(r.values.quantity,'2');assert.match(r.values.manifest,/CT-02/);
  assert.deepEqual((await order()).lines.map(l=>[l.kit.inbound,l.kit.held,l.kit.available,l.kit.planDate]),[[2,1,1,'2027-02-09'],[2,1,1,'2027-02-09']]);
  await approve(r);
  assert.equal((await loader.get(r.id)).kitGate,'waiting');await handle(loader,r,goods,409);
  await verify(r,['B2','A1']);
  assert.equal((await loader.get(r.id)).kitGate,'ready');
  await handle(loader,r,goods);await handle(writer,r,sent);await handle(finance,r,{archived:'yes'});
  assert.equal((await writer.get(r.id)).phase,'done');
  assert.equal((await kitDesk()).events.filter(x=>x.action==='kitPost').length,2);
  assert.deepEqual((await order()).lines.map(l=>[l.kit.posted,l.kit.delivered,l.kit.available,l.kit.held]),[[1,1,1,0],[1,1,1,0]]);
  assert.deepEqual((await order()).lines.map(l=>l.shipping.quantity),['2','4']);
  assert.deepEqual(sheet(),before);assert.equal(count('writeback_links'),0);assert.equal(count('kit_cabinets'),4);
});

test('退回生产释放本批转收量，检验退回接线后重提复检，其他编码和批次保持不变',async t=>{
  const {writer,first,second,issue,kit,qa,wire,handle,order,backPlan,kitDesk,produce}=await fixture(t);
  await issue(first,['A','A'],'X',{},422);
  await issue(first,['A'],'X',{quantity:'1.5'},422);
  await issue(first,['a','b','c'],'X',{},409);
  const p=await issue(first,['A','B']);
  await issue(second,['a'],'X',{},409);
  await issue(second,['C'],'CT-01',{name:'另一种设备'},409);
  await issue(second,['C'],'CT-02',{customer:'其他客户'},409);
  await backPlan(kit,p,'start','修正柜码');
  assert.equal((await opt(writer,KIT_PLAN)).find(o=>o.key===first.key).available,'2');
  await handle(writer,p,{codes:'A\nD'});
  await produce(second,['B'],'CT-02');
  await handle(kit,p,{assembleDone:'yes'});await handle(wire,p,{wireDone:'yes'});
  await backPlan(qa,p,'wire','',422);
  await backPlan(qa,p,'wire','端子复核');
  const repair=await wire.get(p.id);assert.equal(repair.values.reworkNote,'端子复核');
  const stats=(await order()).lines.map(l=>l.kit);
  assert.deepEqual(stats.map(v=>[v.planned,v.assembled,v.wired,v.inspected,v.packed]),[[2,2,0,0,0],[1,1,1,1,1]]);
  await handle(wire,p,{wireDone:'yes'});await handle(qa,p,{inspectDone:'yes'});await handle(kit,p,{packDone:'yes'});
  assert.equal((await writer.get(p.id)).phase,'done');assert.equal((await kitDesk()).cabinets.filter(c=>c.stage==='packed').length,3);
});
test('成套仓库逐柜核验，退回和改量释放，错扫漏扫及跨合同选柜拦截',async t=>{
  const f=await fixture(t),{first,second,issue,packKit,produce,wh,createIn,put,ship,handle,back,approve,createOut,kitDesk}=f;
  await produce(first,['A1','A2']);
  const p=await issue(second,['B1'],'CT-02',{contract:'CT-TEST-02'});await packKit(p);
  await createIn(['A1','B1'],422);await createIn(['A1','A1'],422);
  const i=await createIn(['A1','A2']);await ship(['A1'],{},409);await createIn(['A1'],409);
  await back(wh,i,'start');await handle(wh,i,{codes:'A1'});await handle(wh,i,{confirm:'yes'});
  await put(['A2']);await put(['B1']);await ship(['A2','B1'],{},422);
  const r=await ship(['A2','A1']);
  await createOut(r,['A2','A1'],409);
  await approve(r);await createOut(r,['A1'],409);await createOut(r,['A2','B1'],409);await createOut(r,['A1','A1'],422);
  const out=await createOut(r,['A2','A1']);await createOut(r,['A2','A1'],409);
  assert.deepEqual((await f.loader.get(r.id)).backTargets,[]);
  await back(wh,out,'start');assert.equal((await opt(wh,KIT_OUT))[0].id,r.id);
  await handle(wh,out,{codes:'A1\nA2'});await handle(wh,out,{confirm:'yes'});
  assert.equal((await kitDesk()).cabinets.filter(c=>c.stage==='cleared').length,2);
  assert.equal((await f.order()).lines[0].kit.posted,0);
});
test('C2 退回改柜及跨月编号，公司车并行、出库后退回补正与回单先完成',async t=>{
  const f=await fixture(t);
  const {writer,lead,loader,planner,driver,finance,a1Review,setupStock,ship,handle,kitDesk,verify,order,back}=f;
  await setupStock();
  const r=await ship(['A1','B2']);await handle(a1Review,r,{decision:'reject'},422);
  await handle(a1Review,r,{decision:'reject',reason:'改柜'});
  assert.equal((await opt(writer,KIT_SHIP)).length,4);
  const changed=await handle(writer,r,{codes:'A2\nB1',requestedAt:'2027-03-02T08:00'});
  assert.equal(changed.values.number,'CTFH2703001');
  const entriesByCode=(await kitDesk()).events.filter(e=>e.action==='kitReserve');
  assert.deepEqual(entriesByCode.map(e=>[e.code,e.number]).sort(),[
    ['A1','CTFH2702001'],['A2','CTFH2703001'],['B1','CTFH2703001'],['B2','CTFH2702001']]);
  await handle(a1Review,r,{decision:'agree'});await handle(lead,r,schedule);
  await handle(planner,r,{...fleet,driver:'sales'},422);await handle(planner,r,fleet);
  assert.equal((await loader.get(r.id)).node,'load');assert.equal((await driver.get(r.id)).node,'drive');
  const stale=await loader.get(r.id);await back(driver,r,'logistics');await task(loader,stale,goods,'submit',{},409);
  await handle(planner,r,fleet);const driveTask=await driver.get(r.id);
  await verify(r,['A2','B1']);await handle(loader,r,goods);
  const entries=async()=>(await kitDesk()).events.filter(x=>x.action==='kitPost');
  const before=await entries();assert.equal(before.length,2);
  await back(driver,r,'logistics',409);await back(writer,r,'load');await back(loader,r,'logistics',409);
  await handle(loader,r,{...goods,loadedAt:'2027-02-08T08:00'});await handle(writer,r,sent);
  await back(finance,r,'deliver');assert.equal((await order()).lines[0].kit.delivered,0);
  await handle(writer,r,sent);await handle(finance,r,{archived:'yes'});
  assert.equal((await writer.get(r.id)).phase,'active');
  assert.equal((await kitDesk()).records.find(x=>x.id===r.id).status,'driving');
  await task(driver,driveTask,{depart:'yes'});assert.equal((await writer.get(r.id)).phase,'done');
  assert.deepEqual(await entries(),before);assert.equal((await order()).lines[0].kit.delivered,1);
});

test('双会话抢转收余量、同柜申请、重复扫码出库及重复装车均只记一次',async t=>{
  const f=await fixture(t),{first,writer,wh,loader,creds,origin,packKit,put,approve,handle,kitDesk,order,count}=f;
  const another=id=>login(origin,id,creds[id]);
  const writer2=await another('kitClerk'),wh2=await another('kitStock'),loader2=await another('shipLoad');
  const race=async(users,bodies)=>{
    const tries=await Promise.all(users.map((u,i)=>u.request('/records','POST',bodies[i])));
    assert.deepEqual(tries.map(r=>r.status).sort(),[201,409]);
    return tries.find(r=>r.status===201).json();
  };
  const p=await race([writer,writer2],['A','B'].map(s=>start(KIT_PLAN,productionFields('CT-1',[s+'1',s+'2']),first.key)));
  await packKit(p);
  const codes=p.values.codes.split('\n');
  await put(codes);
  const data={...client,codes:p.values.codes};
  const r=await race([writer,writer2],[start(KIT_SHIP,data),start(KIT_SHIP,data)]);
  await approve(r);const body=start(KIT_OUT,{codes:p.values.codes},r.id);
  const [o,copy]=await Promise.all([wh,wh2].map(u=>u.call('/records','POST',body,201)));
  assert.equal(o.id,copy.id);await handle(wh,o,{confirm:'yes'});
  const d=await loader.get(r.id),req={...intent(goods),rev:d.rev,task:d.taskId,taskRev:d.taskRev};
  const url='/records/'+r.id;
  await Promise.all([loader,loader2].map(u=>u.call(url,'PATCH',req)));
  await loader2.call(url,'PATCH',{...req,values:{}},409);
  await loader.call(url,'PATCH',{...req,...intent(goods)},409);
  assert.equal(count('kit_numbers'),4);assert.equal((await order()).lines[0].kit.posted,2);
  assert.equal((await kitDesk()).events.filter(e=>e.action==='kitPost').length,2);
});
test('柜码流水第二笔或订单第二行写入失败整单回滚，原任务重试成功',async t=>{
  const {db,loader,ship,setupStock,approve,verify,order}=await fixture(t);
  await setupStock();
  const r=await ship(['A2','B1']);await approve(r);await verify(r,['A2','B1']);
  const snap=()=>['kit_docs','kit_events','kit_numbers','kit_cabinets','records','requests','flow_tasks','notices',
    'order_runs','order_changes','order_headers','order_lines','shipping_entries','stock_entries'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
  const d=await loader.get(r.id),url='/records/'+r.id,before=snap();
  const req={...intent(goods),task:d.taskId,rev:d.rev,taskRev:d.taskRev};
  for(const table of ['kit_events','order_changes']){
    db.exec("CREATE TRIGGER failKit BEFORE INSERT ON "+table+" WHEN NEW.action='kitPost' AND (SELECT count(*) FROM "+table+" WHERE action='kitPost')=1 BEGIN SELECT RAISE(ABORT,'rollback');END;");
    const response=await loader.call(url,'PATCH',req,503);
    assert.match(response.message,/回滚/);assert.deepEqual(snap(),before);
    db.exec('DROP TRIGGER failKit');
  }
  await loader.call(url,'PATCH',req);
  assert.deepEqual((await order()).lines.map(x=>x.kit.posted),[1,1]);
});
test('缺岗和越权阻断，角色不能伪造计划、转收数、车号或入库来源',async t=>{
  const f=await fixture(t);
  const {db,admin,observer,sales,writer,wh,wire,first,kit,kitDesk,handle,issue,loader,order}=f;
  assert.equal((await kitDesk(wh)).browse,true);
  assert.equal((await kitDesk(f.finance)).browse,false);
  await observer.call('/kit','GET',undefined,403);await sales.call('/kit','GET',undefined,403);
  for(const u of [kit,wh,wire,loader])await opt(u,KIT_PLAN,403);
  await opt(writer,KIT_IN,403);await opt(wh,KIT_SHIP,403);
  await issue(first,['X'],'X',{received:'100'},403);
  await issue({key:'not-a-source'},['X'],'X',{},409);
  const p=await issue(first,['X']);
  await task(writer,await kit.get(p.id),{assembleDone:'yes'},'submit',{},403);
  db.exec("UPDATE members SET active=0 WHERE id='kitWire'");
  await handle(kit,p,{assembleDone:'yes'},422);
  assert.equal((await order()).lines[0].kit.assembled,0);
  db.exec("UPDATE members SET active=1 WHERE id='kitWire'");
  await handle(kit,p,{assembleDone:'yes'});
  assert.equal((await wire.get(p.id)).node,'wire');
  assert.equal((await kitDesk(loader)).records.length,0);
  assert.deepEqual((await admin.call('/members/kit-trial','POST',{})).accounts,[]);
});
test('流程设计器保护关键权限与连线，停用新单后原生产单可继续',async t=>{
  const {admin,writer,kit,first,handle,issue}=await fixture(t);
  const publish=async(id,change,status=422)=>{
    const url='/forms/'+id+'/';
    const d=await admin.call(url+'draft');change(d.schema);
    return admin.call(url+'publish','POST',{rev:d.rev,schema:d.schema},status);
  };
  await publish(KIT_PLAN,s=>s.flow.edges.pop());
  await publish(KIT_SHIP,s=>s.flow.nodes.find(n=>n.id==='load').permissions.codes='edit');
  await publish(KIT_OUT,s=>s.flow.nodes.find(n=>n.id==='verify').assign={mode:'role',value:'sales'});
  await publish(KIT_IN,s=>s.fields.find(f=>f.id==='confirm').required=false);
  const p=await issue(first,['C1']);
  await publish(KIT_PLAN,s=>s.kit.enabled=false,200);await opt(writer,KIT_PLAN,403);
  await handle(kit,p,{assembleDone:'yes'});
  assert.equal((await writer.get(p.id)).version,1);
});

test('关闭成套计划日期回写只影响新发货单，旧申请退改仍按原版回写，装车实发照常记账',async t=>{
  const {admin,writer,a1Review,setupStock,order,ship,handle,approve,verify,loader}=await fixture(t);
  await setupStock();
  const first=await ship(['A1']);
  const url='/forms/'+KIT_SHIP+'/';
  const draft=await admin.call(url+'draft');
  draft.schema.kit.writePlan=false;
  const v=await admin.call(url+'publish','POST',{rev:draft.rev,schema:draft.schema});
  assert.equal(v.published,2);
  const other=await writer.call('/records','POST',start(KIT_SHIP,{...client,codes:'B2'},null,2),201);
  const projected=async()=> (await order()).lines.map(l=>[l.kit.planDate,l.kit.held,l.kit.posted,l.kit.available]);
  assert.deepEqual(await projected(),[['2027-02-09',1,0,1],['',1,0,1]]);
  await handle(a1Review,first,{decision:'reject',reason:'改期核对'});
  await handle(writer,first,{requestedAt:'2027-02-11T12:00'});
  await approve(other);await verify(other,['B2']);await handle(loader,other,goods);
  assert.deepEqual(await projected(),[['2027-02-11',1,0,1],['',0,1,1]]);
  assert.equal((await writer.get(first.id)).version,1);
});
