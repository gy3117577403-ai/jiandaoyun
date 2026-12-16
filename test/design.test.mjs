import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {localTrial,login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {defaultOrderRule} from '../shared/order-rule.js';
import {DESIGN} from '../shared/design-confirm.js';

const sample=(mixed=false)=>({hasQuote:'no',buyer:'client_a',supplier:'issuer_a',salesManager:'sales',
  signedAt:'2026-12-11T09:30',description:'试用设计',layout:'yes',paymentTerms:'样单',urgency:'regular',deliveryTerms:'样单',
  orderItems:[0,1,2].map(i=>({_row:'r'+i,job:'job'+i,internalCode:'I'+i,purchaseNo:'P'+i,itemCode:'SAMPLE-'+i,
    itemName:'试用机柜',cabinet:'contract_option_0',spec:i===2&&!mixed?'700×800×2000':'600×800×2000',
    qty:String(i+1),qtyUnit:'contract_option_7',price:'100',deliveryAt:'2026-12-30T09:00',needsDrawing:i===2?'no':'yes'}))});
const send=(o,lines,opts={})=>({form:DESIGN,version:1,designRef:{source:o.source,rev:o.rev,ack:true},
  ...intent({designLines:lines.map(([idx,spec])=>({_row:o.lines[idx].id,spec,notes:'试用备注'}))}),...opts});
const post=(u,p,code=201)=>u.call('/records','POST',p,code);
const back=(u,doc,reason='请调整图纸',status=200)=>u.call('/design-confirmations/'+doc.id+'/return','POST',{rev:doc.rev,reason},status);
async function setup(t,mixed=false){
  const {users,origin,db,creds}=await localTrial(t);
  const {admin,sales,tech}=users;
  const {accounts}=await admin.call('/members/enable-examples','POST',{});
  for(const {id,password} of accounts)if(['a1Review','a1Design','a1Layout','a1Pmc'].includes(id))users[id]=await login(origin,id,password);
  const d=await admin.call('/forms/a1-contract/draft');
  const v=await admin.call('/forms/a1-contract/publish','POST',{schema:{...d.schema,orderSync:defaultOrderRule()},rev:d.rev});
  const register=async()=>{
    const e=await sales.call('/records','POST',{form:'a1-contract',version:v.published,...intent(sample(mixed))},201);
    await task(sales,e,{proofed:'checked'});
    await task(users.a1Review,await users.a1Review.get(e.id),{contractAgreed:'yes'});
    return e.id;
  };
  const id=await register();
  const select=async()=> (await tech.call('/design-orders')).find(c=>c.source===id);
  const detail=()=>admin.call('/order-sync/records/'+id);
  const body=()=>JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(id).body);
  const assign=async (source=id)=>task(users.a1Design,await users.a1Design.get(source),{technicalOwner:'tech',
    drawingDue:'2026-12-26T12:00',drawingNotes:'注意侧板'});
  return {register,db,id,select,detail,body,assign,origin,creds,...users};
}
test('V26 主管指派后才可确认，同规格两行按原键联动，进度只记实际勾选行，物料及布局不被提前完成',async t=>{
  const {admin,tech,a1Design:lead,select,id,detail,body,assign,sales,a1Layout,observer,db}=await setup(t);
  assert.equal(await select(),undefined);
  const d=await lead.get(id);
  assert.equal(d.values.designNeeded,'yes');
  await task(lead,d,{technicalOwner:'sales'},'submit',{},422);
  await task(lead,d,{technicalOwner:'tech'},'save');
  assert.equal(await select(),undefined);
  await assign();
  const o=await select();assert.ok(o);
  assert.deepEqual(o.lines.map(l=>l.eligible),[true,true,false]);assert.equal(o.notes,'注意侧板');
  assert.doesNotMatch(JSON.stringify(o),/subtotal|cost|price|total|quoteRef/i);
  assert.ok(body().designAssignedAt);
  for(const a of [sales,a1Layout,observer])await a.call('/design-orders','GET',undefined,403);
  const initial=await detail();
  const old=body(),spec='601×800×2000';
  const payload=send(o,[[0,spec]]);
  await post(tech,{...payload,designRef:{...payload.designRef,ack:false}},422);
  await post(tech,send(o,[[0,spec],[1,'602×800×2000']]),422);
  await post(tech,send(o,[[2,spec]]),409);
  await post(tech,send(o,[[1,spec],[1,spec]]),422);
  const spoof=send(o,[[1,spec]]);spoof.values.designLines[0].code='FAKE';
  await post(tech,spoof,403);
  const draft=await post(tech,{...payload,action:'save'});
  assert.equal(draft.phase,'draft');assert.deepEqual(body(),old);
  const args={...payload,requestId:randomUUID(),rev:draft.rev};
  const saved=await tech.call('/records/'+draft.id,'PATCH',args);
  assert.equal(saved.phase,'stored');assert.equal(saved.canAct,false);assert.equal(saved.values.designer,'tech');
  assert.equal(saved.values.designLines[0].spec,spec);assert.equal(saved.values.designLines[0].code,o.lines[0].code);
  const updated=await detail(),now=body();
  assert.deepEqual(now.orderItems.map(x=>x.spec),[spec,spec,old.orderItems[2].spec]);
  assert.equal(now.drawingCompletion,'1');assert.equal(now.contractTotal,'600.00');
  assert.equal(now.orderItems[0].lineJoinKey,now.contractNo+'试用机柜工控柜'+spec);
  for(const l of updated.lines.slice(0,2)){
    assert.equal(l.data.j.spec,spec);assert.equal(l.data.j.designer,'tech');assert.ok(l.data.j.designedAt);
    assert.equal(l.data.j.designState,'0');assert.equal(l.data.j.combinedKey,now.orderItems[0].lineJoinKey);
  }
  assert.deepEqual(initial.lines[2],updated.lines[2]);
  assert.deepEqual((await select()).lines.map(l=>l.state),['done','pending','skip']);
  assert.equal((await tech.get(id)).node,'materials');assert.equal((await a1Layout.get(id)).node,'layoutAssign');
  await task(tech,await tech.get(id),{earlyPurchase:'no',nonstandard:'no'});
  assert.equal((await detail()).lines[0].data.j.spec,spec);
  assert.equal((await sales.get(id)).phase,'active');
  await task(a1Layout,await a1Layout.get(id),{layoutOwner:'tech'});
  await task(tech,await tech.get(id),{layoutDone:'done'});
  assert.equal((await sales.get(id)).phase,'done');
  assert.equal((await select()).lines[1].eligible,true);
  assert.equal(db.prepare('SELECT count(*) n FROM writeback_links').get().n,0);
  await sales.call('/records/'+draft.id,'GET',undefined,403);
  assert.equal((await admin.call('/design-confirmations'))[0].canReturn,true);
});

test('主管退回后撤销本批进度、恢复原组合键，原岗改图重提，重复请求不二次回写',async t=>{
  const {tech,a1Design:lead,assign,select,detail,body,db,sales,id,admin}=await setup(t);
  await assign();const o=await select(),old=body(),before=await detail();
  const p=send(o,[[0,'610×800×2000'],[1,'610×800×2000']]);
  const replies=await Promise.all([1,2,3].map(()=>post(tech,p)));
  const doc=replies[0];assert(replies.every(r=>r.id===doc.id));
  assert.equal((await detail()).header.rev,before.header.rev+1);
  assert.equal(await select(),undefined);
  const snapshot=async()=> (await sales.call('/orders')).find(a=>a.id===id);
  assert.equal((await snapshot()).progress.done,2);
  await post(tech,{...p,values:{designLines:[]}},409);
  await post(tech,{...p,requestId:randomUUID()},409);
  await tech.act(doc,{},'submit',{designRef:p.designRef},403);
  await back(tech,doc,'自行退回',403);
  await back(lead,doc,'',422);
  const back1=await back(lead,doc);
  assert.equal(back1.restored,2);
  await back(lead,doc,'重复退回',409);
  assert.equal((await snapshot()).progress.done,0);
  assert.deepEqual(body().orderItems,old.orderItems);assert.equal(body().drawingCompletion,'');
  assert.equal((await detail()).lines[1].data.j.designedAt,'');
  assert.equal((await select()).lines[0].state,'returned');
  const returnedTasks=async()=> (await tech.call('/notices')).filter(n=>n.record===doc.id&&n.label.includes('设计退回'));
  assert.deepEqual((await returnedTasks()).map(n=>n.closed),[false]);
  assert.equal((await admin.get(doc.id)).canAct,false);
  assert.equal((await lead.get(doc.id)).canAct,false);
  const returned=await tech.get(doc.id);
  assert.equal(returned.canAct,true);assert.equal(returned.phase,'draft');assert.equal(returned.history.at(-1).comment,'请调整图纸');
  assert.equal(returned.values.designLines[0].spec,'610×800×2000');
  const req=send(await select(),[[1,'612×800×2000']],{rev:returned.rev});
  await admin.call('/records/'+doc.id,'PATCH',req,403);
  const final=await tech.call('/records/'+doc.id,'PATCH',req);
  assert.equal(final.phase,'stored');
  await tech.call('/records/'+doc.id,'PATCH',req);
  assert.deepEqual((await returnedTasks()).map(n=>n.closed),[true]);
  const x=await snapshot();
  assert.equal(x.progress.done,1);assert.equal(x.progress.total,2);
  assert.equal(body().orderItems[0].spec,'612×800×2000');
  assert.equal(db.prepare('SELECT count(*) n FROM design_lines WHERE selected=1 AND active=1').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM design_batches').get().n,2);
  assert.equal(db.prepare("SELECT count(*) n FROM order_runs WHERE action='designSubmit'").get().n,2);
  assert.equal((await detail()).lines[0].original.j.spec,old.orderItems[0].spec);
  await back(lead,final,'请再次修改');
  const notices=await returnedTasks();
  assert.equal(notices.length,2);assert.equal(notices.filter(n=>!n.closed).length,1);
});

test('重叠行必须逆序退回，不跨合同，重复竞争只有一次生效，冲突不留下额外单据',async t=>{
  const {tech,a1Design:lead,select,assign,register,detail,db,body,admin,origin,creds}=await setup(t);
  await assign();const id2=await register();await assign(id2);
  const before=await admin.call('/order-sync/records/'+id2),o=await select();
  const session2=await login(origin,'tech',creds.tech);
  const p=send(o,[[0,o.lines[0].spec]]);
  const req=await Promise.all([tech,session2].map(u=>u.request('/records','POST',{...p,requestId:randomUUID()})));
  assert.deepEqual(req.map(r=>r.status).sort(),[201,409]);
  const a=await req.find(r=>r.status===201).json();
  const other=await select();assert.deepEqual(other.lines.map(l=>l.eligible),[false,true,false]);
  await post(tech,send(other,[[1,'999']]),409);
  const b=await post(tech,send(other,[[1,o.lines[1].spec]]));
  assert.equal((await detail()).lines.length,3);
  assert.equal(db.prepare("SELECT count(*) n FROM records WHERE form='sheet-design'").get().n,2);
  await back(lead,a,'拒绝过期回退',409);
  await back(lead,b);assert.equal(body().drawingCompletion,'1');
  assert.deepEqual((await select()).lines.map(l=>l.state),['done','returned','skip']);
  await back(lead,a);assert.equal(body().drawingCompletion,'');
  assert.deepEqual(await admin.call('/order-sync/records/'+id2),before);
});
test('故障发生在第二行或退回末端时，确认、合同、订单、审计同时回滚，修复后可重试',async t=>{
  const {assign,select,tech,db,a1Design:lead,detail}=await setup(t);
  await assign();const o=await select(),req=send(o,[[0,'730×800×2100']]);
  const state=()=>['records','requests','flow_tasks','order_headers','order_lines','order_changes','design_batches','design_lines','writeback_links','notices']
    .map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
  const before=state();
  db.exec("CREATE TRIGGER failDesign BEFORE UPDATE ON order_lines WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'sim'); END;");
  const failed=await post(tech,req,503);
  assert.equal(failed.orderRolledBack,true);assert.deepEqual(state(),before);
  db.exec('DROP TRIGGER failDesign');
  const doc=await post(tech,req);assert.equal((await detail()).runs[0].updated,2);
  const assigned=state();
  db.exec("CREATE TRIGGER failUndo BEFORE UPDATE ON order_headers BEGIN SELECT RAISE(ABORT,'sim'); END;");
  await back(lead,doc,'故障回退',503);assert.deepEqual(state(),assigned);
  db.exec('DROP TRIGGER failUndo');
  await back(lead,doc);
  assert.equal((await detail()).runs.filter(r=>r.status==='failed').length,2);
});
test('同键混有免设计行时整批拒绝，可由设计器切换为逐行，禁退、附件和停用规则随版本绑定',async t=>{
  const {admin,tech,a1Design:lead,assign,select,body}=await setup(t,true);
  await assign();const o=await select(),orig=body();
  await post(tech,send(o,[[0,'700']]),409);assert.deepEqual(body(),orig);
  const publish=async (patch,status=200)=>{
    const d=await admin.call('/forms/'+DESIGN+'/draft');
    return admin.call('/forms/'+DESIGN+'/publish','POST',{schema:{...d.schema,designSync:{...d.schema.designSync,...patch}},rev:d.rev},status);
  };
  await publish({match:'unsafe'},422);await publish({match:'line',requireDrawing:true});
  await post(tech,send(o,[[0,'650']],{version:2}),422);
  await publish({requireDrawing:false,allowReturn:false});
  const doc=await post(tech,send(o,[[0,'650']],{version:3}));
  assert.deepEqual(body().orderItems.map(l=>l.spec),['650',orig.orderItems[1].spec,orig.orderItems[2].spec]);
  await back(lead,doc,'禁退',403);
  await publish({enabled:false});await tech.call('/design-orders','GET',undefined,403);
  await post(tech,send(o,[[0,'651']],{version:4}),403);
});

test('按指派范围填报，图纸随确认单退回和重提，销售不能从附件地址读取图纸',async t=>{
  const {tech,sales,admin,assign,a1Design:lead,select,origin}=await setup(t);
  await assign();
  const o=await select(),file=await tech.call('/files','POST',{name:'模拟设计说明.txt',
    data:Buffer.from('test design attachment').toString('base64')},201);
  const path='/files/'+file.id;
  const p=send(o,[[0,'701×800×2000']]);
  p.values.designLines[0].drawings=[file];
  const saved=await post(tech,p);
  assert.equal(saved.values.designLines[0].drawings[0].id,file.id);
  assert.equal((await lead.request(path)).status,200);
  assert.equal((await sales.request(path)).status,403);
  await back(lead,saved);
  const draft=await tech.get(saved.id);
  assert.equal(draft.values.designLines[0].drawings[0].id,file.id);
  assert.equal(draft.designRef.rev,(await select()).rev);
  const changed=await tech.call('/records/'+draft.id,'PATCH',{...p,designRef:{...draft.designRef,ack:true},rev:draft.rev,requestId:randomUUID()});
  assert.equal(changed.values.designLines[0].drawings[0].id,file.id);
  assert.equal((await lead.request(path)).status,200);
  const member=(await admin.call('/members')).find(u=>u.id==='sales2');
  const password=randomUUID();
  await admin.call('/members/sales2','PUT',{...member,role:'tech',roles:['tech'],password});
  const other=await login(origin,'sales2',password);
  assert.equal((await other.call('/design-orders')).length,0);
  await post(other,send(await select(),[[1,'701×800×2000']]),403);
  assert.equal((await other.request(path)).status,403);
});
