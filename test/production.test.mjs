import assert from 'node:assert/strict';
import {test} from 'node:test';
import {login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {PRODUCTION} from '../shared/production.js';
import {setup,ref,request,createOrder,finishDesign} from './production-fixture.mjs';

test('同规格合并 4+6 共用余量，按批次 6+4 只扣两次，回写全部匹配行',async t=>{
  const {group,dispatch,order,count,db,admin,design,tech,id,time}=await setup(t);
  const g=await group();
  assert.equal(g.fields.available,'10');assert.equal(g.matched.length,2);
  assert.deepEqual(g.matched.map(l=>l.unit),['台','台']);
  await dispatch(g,'6','both',{productionRef:ref(g,false)},422);
  await dispatch(g,'0','both',{},422);
  await dispatch(g,'11','both',{},422);
  await dispatch(g,'3','both',{...intent({quantity:'3',jobType:'both',confirmPlan:'yes',due:'2026-02-30'})},422);
  const first=await dispatch(g);
  assert.equal(first.values.planNo,'BJJH261215001');
  assert.equal(first.pendingTasks.length,2);
  const next=await group();assert.equal(next.fields.available,'4');
  time('2026-12-15T10:30:00.000Z');
  await dispatch(next,'4','install');
  const full=await group();
  assert.equal(full.eligible,false);assert.equal(full.fields.available,'0');assert.equal(full.batches.length,2);
  await dispatch(full,'1','install',{},409);
  const rows=(await order()).lines;
  assert.equal(rows.length,2);
  for(const l of rows){
    assert.equal(l.production.scheduled,'10');assert.equal(l.production.available,'0');
    assert.equal(l.production.batches.length,2);assert.equal(l.productionAt,'2026-12-15T18:30:00');
    assert.equal(l.design,'done');
  }
  assert.equal(count('production_batches'),2);assert.equal(count('production_lines'),4);
  assert.equal(count('writeback_links'),0);
  await admin.call('/design-confirmations/'+design.id+'/return','POST',{rev:design.rev,reason:'不能覆盖已投产'},409);
  await task(tech,await tech.get(id),{nonstandard:'no',earlyPurchase:'no'});
  assert.deepEqual((await order()).lines,rows);
  const audit=await admin.call('/order-sync/records/'+id);
  assert.equal(audit.runs.filter(r=>r.action==='productionSubmit').length,2);
  assert.equal(audit.header.data.total,'1000.00');
  assert.equal(audit.header.data.materialStage,'reported');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM flow_tasks WHERE node='purchasePrint'").get().n,0);
});

test('相同请求重放只入账一次，两个计划会话竞争 6+6，跨单同规格隔离',async t=>{
  const {plan,group,origin,creds,count,db,users,version,list,tech}=await setup(t);
  const other=await createOrder(users,version);await finishDesign(tech,other);
  const g=await group(),second=await login(origin,'sheetPlan',creds.sheetPlan);
  const both=await Promise.all([plan,second].map(u=>u.request('/records','POST',request(g))));
  assert.deepEqual(both.map(r=>r.status).sort(),[201,409]);
  assert.equal(count('production_batches'),1);
  assert.equal((await group()).fields.available,'4');
  const same=request(await group(),'3','external');
  const repeated=await Promise.all([1,2,3].map(()=>plan.call('/records','POST',same,201)));
  assert.equal(new Set(repeated.map(d=>d.id)).size,1);
  await plan.call('/records','POST',{...same,values:{...same.values,quantity:'1'}},409);
  assert.equal((await group()).fields.available,'1');assert.equal(count('production_batches'),2);
  assert.equal((await list()).groups.find(x=>x.source===other).fields.available,'10');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM flow_tasks WHERE node IN ('weldCut','installCut','assembly')").get().n,3);
});

test('三种派工，双支独立办理、字段及文件隔离，销售可查组进度但无生产操作权限',async t=>{
  const {group,dispatch,cut,plan,install,list,admin,sales,tech,db,count}=await setup(t);
  const g=await group();
  for(const u of [cut,install,sales,tech]){
    await u.call('/production/groups?version=1','GET',undefined,403);
    await u.call('/records','POST',request(g),403);
  }
  const file=await plan.call('/files','POST',{name:'独立试用图纸.txt',data:Buffer.from('sample').toString('base64')},201);
  const both=request(g,'3');both.values.drawings=[file];both.values.qualityTerms='计划岗可见';
  const a=await plan.call('/records','POST',both,201);
  assert.equal(a.values.price,undefined);
  const [view]= (await list(cut)).records;assert.equal(view.tasks.filter(t=>t.mine).length,2);
  assert.deepEqual(view.tasks.map(t=>t.node).sort(),['installCut','weldCut']);
  assert.equal(view.code,undefined);
  const selected=async n=>cut.call('/records/'+a.id+'?task='+a.pendingTasks.find(t=>t.node===n).id);
  const c1=await selected('installCut'),c2=await selected('weldCut');
  for(const key of ['qualityTerms','price','job','drawings','plannedDelivery','groupQty','productionRef'])assert.equal(c1.values[key],undefined);
  assert.equal((await cut.request('/files/'+file.id)).status,403);
  await task(cut,c1,{quantity:'9'},'submit',{},403);
  await task(cut,c1,{weldCutDone:'yes'},'submit',{},403);
  await task(install,c1,{},'submit',{},403);
  await task(cut,c1,{installCutDone:'yes'});
  assert.equal((await plan.get(a.id)).phase,'active');
  assert.equal((await plan.get(a.id)).pendingTasks[0].id,c2.taskId);
  await task(cut,c1,{installCutDone:'yes'},'submit',{},409);
  await task(cut,c2,{weldCutDone:'yes'});
  assert.equal((await plan.get(a.id)).phase,'done');
  const b=await dispatch(await group(),'2','install');
  assert.deepEqual(b.pendingTasks.map(t=>t.node),['installCut']);
  const third=request(await group(),'1','external');third.values.drawings=[file];
  const c=await plan.call('/records','POST',third,201);
  assert.deepEqual(c.pendingTasks.map(t=>t.node),['assembly']);
  assert.equal((await install.request('/files/'+file.id)).status,200);
  assert.equal((await install.get(c.id)).values.drawings[0].name,'独立试用图纸.txt');
  await task(install,await install.get(c.id),{assemblyDone:'yes'});
  const salesView=(await sales.call('/orders'))[0];assert.equal(salesView.productionBatches,3);
  assert.equal(salesView.lines[0].production.available,'4');
  assert.equal(salesView.lines[0].production.batches[0].doc,undefined);
  await sales.call('/records/'+a.id,'GET',undefined,403);
  assert.equal((await group()).fields.scheduled,'6');assert.equal(count('production_batches'),3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notices WHERE record=? AND kind='task' AND actor='sheetCut'").get(a.id).n,2);
  assert.equal((await admin.call('/members/production-trial','POST',{})).accounts.length,0);
});

test('后台生成确认单与草稿不扣量，过期必须重新确认，跨日重开沿用原号',async t=>{
  const {group,plan,dispatch,time,count,db}=await setup(t);
  const g=await group();
  const draft=await dispatch(g,'6','install',{action:'save'});
  const queue=await dispatch(g,undefined,undefined,{values:{},prepareOnly:true});
  assert.equal(draft.phase,'draft');assert.equal(queue.node,'planReview');
  assert.equal(queue.assigned,'user:sheetPlan');assert.equal(queue.values.entryKind,'background');
  assert.equal(count('production_batches'),0);assert.equal((await group()).fields.available,'10');
  time('2026-12-15T16:01:00Z');
  const d=await task(plan,draft,{quantity:'2'},'submit',{productionRef:ref(g)});
  assert.equal(d.values.planNo,draft.values.planNo);
  const vals={quantity:'4',jobType:'both',due:'2026-12-26',confirmPlan:'yes'};
  await task(plan,queue,vals,'submit',{productionRef:ref(g)},409);
  const q=await task(plan,queue,vals,'submit',{productionRef:ref(await group())});
  assert.equal(q.pendingTasks.length,2);assert.equal(q.values.planNo,queue.values.planNo);
  assert.equal((await group()).fields.available,'4');
  const today=await dispatch(await group(),'0.125','install');
  assert.equal(today.values.planNo,'BJJH261216001');assert.equal((await group()).fields.available,'3.875');
  assert.equal(db.prepare("SELECT count(*) n FROM serials WHERE form=?").get(PRODUCTION).n,3);
});

test('生产时间审计中断整批回滚，同请求重试不重号、不重扣、不重复派工',async t=>{
  const {db,plan,group,count}=await setup(t);
  const state=()=>['records','serials','notices','order_lines','order_headers','order_changes','requests','quote_request_digest','production_lines','production_batches','flow_tasks']
    .map(k=>db.prepare('SELECT * FROM '+k+' ORDER BY rowid').all());
  const req=request(await group()),before=state();
  db.exec("CREATE TRIGGER failProduction BEFORE INSERT ON order_changes WHEN NEW.action='productionSubmit' AND (SELECT COUNT(*) FROM production_lines)=2 BEGIN SELECT RAISE(ABORT,'rollback'); END;");
  const res=await plan.call('/records','POST',req,503);assert.equal(res.orderRolledBack,true);
  assert.deepEqual(state(),before);assert.equal((await group()).fields.available,'10');
  db.exec('DROP TRIGGER failProduction');
  const d=await plan.call('/records','POST',req,201);await plan.call('/records','POST',req,201);
  assert.equal(d.values.planNo,'BJJH261215001');assert.equal(count('production_batches'),1);
  assert.equal(count('production_lines'),2);
  assert.equal(db.prepare("SELECT count(*) n FROM order_runs WHERE status='failed' AND action='productionSubmit'").get().n,1);
});

test('待设计与免设计不计余量，同组另一行可在投产后补设计，来源图纸仅对授权节点开放',async t=>{
  const {id,list,group,dispatch,admin,tech,cut,install,order,plan}=await setup(t,{extra:true,pending:true});
  const before=(await list()).groups;
  assert.equal(before.length,3);assert.ok(before.every(g=>!g.eligible));
  assert.equal(before.filter(g=>g.matched[0].state==='skip').length,1);
  await dispatch(before[0],'1','install',{},409);
  const file=await tech.call('/files','POST',{name:'技术岗图纸.txt',data:Buffer.from('drawing').toString('base64')},201);
  await finishDesign(tech,id,1,[file]);
  const partial=await group();
  assert.equal(partial.fields.groupQty,'4');assert.equal(partial.matched.length,2);
  await dispatch(partial,'5','install',{},422);
  const a=await dispatch(partial,'3','external');
  assert.equal(a.values.sourceDrawings[0].id,file.id);
  assert.equal(a.productionSource.open,false);assert.equal((await admin.get(a.id)).productionSource.open,true);
  assert.equal((await install.get(a.id)).productionSource,undefined);
  assert.equal((await install.get(a.id)).values.sourceDrawings[0].id,file.id);
  assert.equal((await install.request('/files/'+file.id)).status,200);
  assert.equal((await plan.request('/files/'+file.id)).status,200);
  assert.equal((await cut.request('/files/'+file.id)).status,403);
  const lines=(await order()).lines;
  assert.equal(lines[0].productionAt,lines[1].productionAt);
  assert.equal(lines[1].production.available,'1');assert.ok(!lines[2].productionAt&&!lines[3].productionAt);
  const opt=(await tech.call('/design-orders')).find(o=>o.source===id);
  const line=opt.lines.find(x=>x.eligible&&x.spec===partial.fields.spec);
  await tech.call('/records','POST',{form:'sheet-design',version:1,designRef:{source:id,rev:opt.rev,ack:true},
    ...intent({designLines:[{_row:line.id,spec:line.spec}]})},201);
  const more=await group();
  assert.equal(more.fields.available,'7');assert.equal(more.batches.length,1);
  const c=await dispatch(more,'7','install');
  assert.equal((await cut.get(c.id)).values.sourceDrawings,undefined);
  assert.equal((await cut.request('/files/'+file.id)).status,403);
  assert.equal((await group()).fields.available,'0');
});

test('设计器发布校验、后台开关、停用新单及旧稿版本隔离',async t=>{
  const {group,dispatch,admin,plan}=await setup(t);
  const publish=async (edit,status=200)=>{
    const path='/forms/'+PRODUCTION;
    const {rev,schema}=await admin.call(path+'/draft');
    edit(schema);return admin.call(path+'/publish','POST',{schema,rev},status);
  };
  const g=await group();
  const draft=await dispatch(g,'2','both',{action:'save'});
  await publish(s=>{s.production.match='line'},422);
  await publish(s=>{s.flow.nodes.find(n=>n.id==='start').assign={mode:'role',value:'sales'}},422);
  await publish(s=>{s.flow.nodes.find(n=>n.id==='weldCut').permissions.qualityTerms='read'},422);
  await publish(s=>{s.flow.edges=s.flow.edges.filter(e=>e.id!=='manual_installCut')},422);
  await publish(s=>{s.production.allowBackground=false});
  await dispatch(g,'2','both',{version:2,values:{},prepareOnly:true},403);
  await publish(s=>{s.production.enabled=false});
  await dispatch(g,'2','both',{version:3},403);
  assert.equal((await plan.call('/production')).canPlan,false);
  const saved=await task(plan,draft,{},'submit',{productionRef:ref(g)});
  assert.equal(saved.version,1);assert.equal(saved.pendingTasks.length,2);
  assert.equal((await plan.call('/production/groups?version=1'))[0].fields.available,'8');
});

test('无法派给停用岗位时不入账，禁止伪造系统字段与管理动作覆盖生产记录',async t=>{
  const {group,plan,admin,dispatch,db,count}=await setup(t);
  const g=await group();
  const forged=request(g);forged.values.available='1000';
  await plan.call('/records','POST',forged,403);
  db.prepare('UPDATE members SET active=0 WHERE id=?').run('sheetCut');
  const failed=await plan.request('/records','POST',request(g));
  assert.ok([409,422].includes(failed.status),'停用岗位 '+failed.status);
  assert.equal(count('production_batches'),0);
  const d=await dispatch(g,'4','external');
  const current=await admin.get(d.id);
  assert.equal(current.canReassign,false);assert.equal(current.canTerminate,false);
  await task(admin,current,{},'terminate',{},403);
  assert.equal((await group()).fields.available,'6');
});
