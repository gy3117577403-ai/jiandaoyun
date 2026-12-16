import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shipTest,shipRequest,planData,carrier,fleet,goods,delivered} from './shipping-fixture.mjs';
import {task} from './order-flow.mjs';
import {login,intent} from './pilot-fixture.mjs';

test('允许提前申请，缺货整单不锁，入库后按产品锁定，物流装车、送达和财务归档',async t=>{
  const {shipOptions,submit,plan,stock,loader,lock,handle,sales,finance,order,desk,shipDesk,warehouse,count}=await shipTest(t);
  const [a,b]=await shipOptions();
  assert.equal(a.onHand,'0');assert.equal(a.available,'4');
  const r=await submit([[a,'2'],[b,'4']]);
  assert.equal(r.values.applicant,'sales');assert.equal((await shipDesk()).records[0].applicant,'sales');
  assert.equal(r.values.shipNo,'BJFH2701001');assert.equal(r.values.shipTotal,'701.40');
  const lines=(await order()).lines;
  assert.equal(lines[0].shipping.reserved,'2');assert.equal(lines[0].shipping.group.reserved,'6');
  assert.equal(lines[1].shipping.planDate,'2027-01-09');assert.equal(count('shipping_entries'),0);
  await plan(r);await lock(r,409);await handle(loader,r,goods,409);
  await stock();
  const d=await lock(r);assert.ok(d.values.dispatchItems[0].batchNumber);
  assert.equal((await desk()).items[1].locked,'4');assert.equal((await desk()).items[0].free,'0');
  await handle(loader,r,goods);
  assert.equal(count('shipping_entries'),2);assert.equal(count('shipping_holds'),0);
  assert.equal((await desk()).items[0].inStock,'0');
  const o=await order();assert.equal(o.lines[1].shipping.quantity,'4');assert.equal(o.lines[0].shipping.group.quantity,'6');
  await handle(sales,r,delivered);await handle(finance,r,{archived:'yes'});
  assert.equal((await sales.get(r.id)).phase,'done');assert.equal((await shipDesk(warehouse)).ledger.length,2);
  assert.equal((await shipDesk()).records[0].status,'done');
  assert.equal((await order()).lines[1].shipping.delivered,'4');
  assert.equal(count('writeback_links'),0);
});

test('草稿、到货月份编号、审批退改释放和重提时重占订单，旧号不会重复使用',async t=>{
  const {sales,a1Review,shipOptions,submit,handle,back,count,order}=await shipTest(t);
  const [a,b]=await shipOptions();
  const d=await sales.call('/records','POST',shipRequest([[a,'4']],{},1,'save'),201);
  assert.equal(d.values.shipNo,'BJFH2701001');assert.equal(count('shipping_holds'),0);
  const r=await handle(sales,d,{requestedAt:'2026-12-25T16:00'});
  assert.equal(r.values.shipNo,'BJFH2612001');
  await handle(a1Review,r,{decision:'reject'},422);
  await handle(a1Review,r,{decision:'reject',reason:'补齐要求'});
  assert.equal(count('shipping_holds'),0);assert.equal((await sales.get(r.id)).node,'revise');
  const r2=await submit([[a,'3']]);assert.equal(r2.values.shipNo,'BJFH2701002');
  await handle(sales,r,{memo:'已调整'},409);
  await handle(sales,r,{dispatchItems:[{_row:a.key,quantity:'1'}],memo:'按一台申请'});
  const after=await a1Review.get(r.id);assert.equal(after.values.decision,'');assert.equal(after.values.shipTotal,'100.00');
  assert.equal(after.values.shipNo,'BJFH2612001');assert.equal(after.values.applicant,'sales');
  await back(a1Review,r,'revise');assert.equal((await order()).lines[0].shipping.reserved,'3');
  await back(a1Review,r2,'start');assert.equal(count('shipping_holds'),0);
  await handle(sales,r2,{});
  assert.equal((await a1Review.get(r2.id)).values.shipNo,'BJFH2701002');
  await submit([[a,'2']],{},409);
  await submit([[b,'0']],{},422);await submit([[b,'1']],{requestedAt:'2027-02-30T08:00'},422);
  assert.equal(count('shipping_numbers'),3);
});

test('分批申请后早期单据后续办理不会覆盖新计划，转成套待办提示收货',async t=>{
  const {shipOptions,submit,handle,a1Review,clerk,kit,shipDesk,order}=await shipTest(t);
  const [a,b]=await shipOptions();
  const first=await submit([[a,'1']],{kit:'yes'});
  await submit([[b,'1']],{requestedAt:'2027-01-15T09:00'});
  await handle(a1Review,first,{decision:'agree'});await handle(clerk,first,planData);
  assert.equal((await shipDesk(kit)).records.find(r=>r.id===first.id).status,'receiving');
  assert.deepEqual((await order()).lines.map(l=>l.shipping.planDate),['2027-01-15','2027-01-15']);
});

test('公司车辆并行出车和装车，退回物流释放锁，不重复派发或跳过未完驾驶员',async t=>{
  const {sales,loader,shipOptions,submit,planner,driver,lock,handle,back,stock,plan,finance,desk,shipDesk,count}=await shipTest(t);
  await stock();const [a]=await shipOptions();const r=await submit([[a,'2']]);
  await plan(r,fleet);
  const stale=await loader.get(r.id);
  assert.equal((await driver.get(r.id)).node,'drive');assert.equal(stale.node,'load');
  assert.equal((await shipDesk(driver)).records.filter(x=>x.task).length,1);
  await lock(r);await back(driver,r,'logistics');
  assert.equal((await shipDesk(planner)).records[0].status,'logistics');
  assert.equal((await desk()).items[0].locked,'0');
  assert.equal((await shipOptions())[0].available,'2');
  await task(loader,stale,goods,'submit',{},409);
  await handle(planner,r,{...fleet,vehicle:'测试002'});
  const driverTask=await driver.get(r.id);
  await lock(r);await handle(loader,r,goods);
  assert.deepEqual((await driver.get(r.id)).backTargets,[]);
  await back(driver,r,'logistics',409);
  await handle(sales,r,delivered);await handle(finance,r,{archived:'yes'});
  assert.equal((await sales.get(r.id)).phase,'active');
  assert.equal((await shipDesk(driver)).records[0].status,'driving');
  await task(driver,driverTask,{depart:'yes'});
  assert.equal((await sales.get(r.id)).phase,'done');
  assert.equal(count('shipping_entries'),1);
});

test('装车后退回只补正，不取消实发和重复扣库，财务退回重核送达',async t=>{
  const {sales,loader,shipOptions,submit,lock,handle,back,stock,plan,finance,desk,db,order,count}=await shipTest(t);
  await stock();const [a,b]=await shipOptions(),r=await submit([[a,'1'],[b,'3']]);
  await plan(r);await lock(r);await handle(loader,r,goods);
  const entries=()=>db.prepare('SELECT * FROM shipping_entries').all(),posted=entries();
  await back(sales,r,'load');assert.deepEqual((await loader.get(r.id)).backTargets,[]);
  await back(loader,r,'logistics',409);
  await lock(r,409);
  await handle(loader,r,{...goods,loadedAt:'2027-01-08T09:05'});
  await handle(sales,r,{...delivered,deliveredAt:'2027-01-08T08:00'},422);
  await handle(sales,r,delivered);await back(finance,r,'deliver');
  assert.equal((await order()).lines[0].shipping.delivered,'0');
  await handle(sales,r,delivered);await handle(finance,r,{archived:'yes'});
  assert.deepEqual(entries(),posted);assert.equal(count('shipping_holds'),0);
  assert.deepEqual((await desk()).items.map(x=>x.inStock),['1','1']);
  assert.equal((await order()).lines[1].shipping.group.delivered,'4');
});

test('外协直发不动本仓，转成套收货锁定实物且结束，仓库抄送不带价',async t=>{
  const {sales,a1Review,clerk,kit,warehouse,shipOptions,submit,lock,handle,stock,finance,desk,order,shipDesk}=await shipTest(t);
  await stock();const [a,b]=await shipOptions();
  await submit([[a,'1']],{direct:'yes',kit:'yes'},422);
  const r=await submit([[b,'2']],{direct:'yes'});
  await handle(a1Review,r,{decision:'agree'});await handle(sales,r,planData);await handle(sales,r,goods);
  await handle(sales,r,delivered);await handle(finance,r,{archived:'yes'});
  assert.equal((await desk()).items[1].inStock,'4');
  const d=await submit([[b,'4']],{kit:'yes'});
  await handle(a1Review,d,{decision:'agree'});await handle(clerk,d,planData);
  assert.equal((await kit.get(d.id)).node,'kitReceipt');await handle(kit,d,goods,409);
  await lock(d,200,kit);await handle(kit,d,goods);
  assert.equal((await desk()).items[1].inStock,'0');
  assert.equal((await sales.get(d.id)).phase,'done');
  assert.equal((await warehouse.get(d.id)).values.shipTotal,undefined);
  assert.equal((await order()).lines[1].shipping.quantity,'6');
  assert.equal((await order()).lines[1].shipping.warehouse,'4');
  assert.equal((await shipDesk()).ledger.filter(x=>x.warehouse).length,1);
  assert.equal((await shipOptions()).length,1);
});

test('两会话竞争订单余量、锁库和重复装车，重放同一请求不重复记账',async t=>{
  const {origin,creds,sales,loader,shipOptions,submit,stock,plan,handle,lock,count,desk,order}=await shipTest(t);
  const seller=await login(origin,'sales',creds.sales),other=await login(origin,'shipLoad',creds.shipLoad);
  const [a,b]=await shipOptions();
  const requests=await Promise.all([sales,seller].map(u=>u.request('/records','POST',shipRequest([[b,'4']]))));
  assert.deepEqual(requests.map(r=>r.status).sort(),[201,409]);
  const one=await requests.find(x=>x.status===201).json();
  const body=shipRequest([[b,'2']]);
  const twins=await Promise.all([sales,seller].map(u=>u.call('/records','POST',body,201)));
  assert.equal(twins[0].id,twins[1].id);
  assert.equal(count('shipping_numbers'),2);assert.equal(count('shipping_docs'),2);
  const two=twins[0];await stock();await plan(one);await plan(two);
  const take=async(u,d)=>{
    const open=await u.get(d.id);
    return u.request('/records/'+d.id,'PATCH',{...intent({},'save'),task:open.taskId,rev:open.rev,taskRev:open.taskRev,shippingLock:true});
  };
  const locks=await Promise.all([take(loader,one),take(other,two)]);
  assert.deepEqual(locks.map(r=>r.status).sort(),[200,409]);
  const win=locks[0].status===200?one:two,real=win.id===one.id?'4':'2';
  const d=await loader.get(win.id),url='/records/'+d.id;
  const accept={...intent(goods),task:d.taskId,taskRev:d.taskRev,rev:d.rev};
  const proof=await Promise.all([loader,other].map(u=>u.call(url,'PATCH',accept)));
  assert.equal(proof[0].id,proof[1].id);
  await other.call(url,'PATCH',{...accept,values:{}},409);
  await loader.call(url,'PATCH',{...accept,...intent(goods)},409);
  assert.equal(count('shipping_entries'),1);assert.equal((await order()).lines[1].shipping.quantity,real);
  assert.equal((await desk()).items[1].inStock,String(4-Number(real)));
});

test('多个包装批次按实际入库先后分配，不可用同组别的编码替代；第二行缺货不部分占用',async t=>{
  const {stock,pack,order,desk,shipOptions,submit,plan,loader,handle,lock,count,shipDesk}=await shipTest(t);
  await stock();const [a,b]=await shipOptions(),r=await submit([[b,'3'],[a,'3']]);await plan(r);
  await lock(r,409);
  assert.deepEqual((await desk()).items.map(x=>x.locked),['0','0']);
  await pack('4');await stock(['2','2']);
  const info=await loader.call('/shipping/lock/'+r.id);assert.ok(info.rows[1].batchNumber.includes('× 2、'));
  await lock(r);await handle(loader,r,goods);
  assert.equal(count('shipping_entries'),3);
  assert.deepEqual((await order()).lines.map(l=>l.shipping.quantity),['3','3']);
  assert.equal((await shipDesk()).ledger.length,3);
  assert.equal((await shipDesk()).records[0].amount,'676.05');
});

test('来源和价格不可伪造，缺岗、锁库越权、审批越权和未授权角色均拦截',async t=>{
  const {stock,shipOptions,submit,clerk,sales,a1Review,loader,planner,driver,finance,db,handle,order,shipDesk,count,observer}=await shipTest(t);
  const [a,b]=await shipOptions();
  const fake=shipRequest([[a,'1']]);fake.values.dispatchItems[0].price='0';
  await sales.call('/records','POST',fake,403);
  await submit([[{...a,stamp:b.stamp},'1']],{},409);
  await submit([[a,'1'],[a,'1']],{},422);
  await submit([[a,'1']],{adjust:'yes'},403);
  for(const u of [clerk,loader,driver,finance]){
    await u.call('/shipping/options','GET',undefined,403);
    await u.call('/records','POST',shipRequest([[b,'1']]),403);
  }
  await observer.call('/shipping','GET',undefined,403);
  const r=await submit([[b,'2']]);
  await task(clerk,await a1Review.get(r.id),{decision:'agree'},'submit',{},403);
  await handle(a1Review,r,{decision:'agree'});
  db.exec("UPDATE members SET active=0 WHERE id='shipPlanner'");
  await handle(clerk,r,planData,422);assert.equal((await clerk.get(r.id)).node,'plan');
  db.exec("UPDATE members SET active=1 WHERE id='shipPlanner'");await handle(clerk,r,planData);
  await handle(planner,r,{...fleet,driver:'sales'},422);await handle(planner,r,fleet);
  await driver.call('/shipping/lock/'+r.id,'GET',undefined,403);
  await task(driver,await driver.get(r.id),{},'save',{shippingLock:true},409);
  for(const u of [clerk,loader,driver,planner]){
    const view=await u.get(r.id);assert.equal(view.values.shipTotal,undefined);
    assert.equal(view.values.dispatchItems[0].price,undefined);
    assert.ok(!JSON.stringify(await shipDesk(u)).includes('125.35'));
  }
  assert.equal(count('shipping_entries'),0);
});

test('出库流水或同组第二行回写失败，预占、库存、待办、抄送和版本整单回滚',async t=>{
  const {db,loader,stock,submit,plan,lock,shipOptions,order,count}=await shipTest(t);
  const snap=()=>['records','requests','flow_tasks','shipping_numbers','shipping_docs','shipping_holds','shipping_entries',
    'stock_entries','notices','order_headers','order_lines','order_changes','flow_field_revisions'].map(k=>db.prepare('SELECT * FROM '+k+' ORDER BY rowid').all());
  await stock();const [a,b]=await shipOptions(),r=await submit([[a,'2'],[b,'3']]);
  await plan(r);await lock(r);
  const before=snap(),d=await loader.get(r.id),url='/records/'+d.id;
  const accept={...intent(goods),task:d.taskId,taskRev:d.taskRev,rev:d.rev};
  for(const [table,when] of [['shipping_entries','(SELECT COUNT(*) FROM shipping_entries)=1'],
    ['order_changes',"NEW.action='shipPost' AND (SELECT COUNT(*) FROM order_changes WHERE run=NEW.run)=1"]]){
    db.exec("CREATE TRIGGER failShip BEFORE INSERT ON "+table+" WHEN "+when+" BEGIN SELECT RAISE(ABORT,'rollback'); END;");
    const err=await loader.call(url,'PATCH',accept,503);assert.equal(err.orderRolledBack,true);assert.deepEqual(snap(),before);
    db.exec("DROP TRIGGER failShip");
  }
  await loader.call(url,'PATCH',accept);
  assert.equal(count('shipping_entries'),2);assert.equal(count('shipping_holds'),0);
  assert.equal((await order()).lines[0].shipping.group.quantity,'5');
});

test('设计器发布保护、停用路径和旧单沿用原版本',async t=>{
  const {admin,sales,shipOptions,submit,handle,a1Review,order}=await shipTest(t);
  const publish=async(fn,status=200)=>{
    const path='/forms/sheet-shipping/';
    const {schema,rev}=await admin.call(path+'draft');fn(schema);
    return admin.call(path+'publish','POST',{schema,rev},status);
  };
  await publish(s=>s.shipping.postAt='approve',422);
  await publish(s=>s.flow.nodes.find(n=>n.id==='load').permissions.price='read',422);
  await publish(s=>s.flow.edges.pop(),422);
  const [a,b]=await shipOptions(),r=await submit([[b,'2']],{direct:'yes'});
  await publish(s=>{s.shipping.direct=false;s.shipping.kit=false;s.shipping.writePlan=false});
  for(const route of ['direct','kit'])await sales.call('/records','POST',shipRequest([[a,'1']],{[route]:'yes'},2),422);
  await sales.call('/records','POST',shipRequest([[a,'1']],{requestedAt:'2027-02-10T08:00'},2),201);
  assert.equal((await order()).lines[0].shipping.planDate,'2027-01-09');
  await publish(s=>s.shipping.enabled=false);
  await sales.call('/shipping/options','GET',undefined,403);
  await handle(a1Review,r,{decision:'agree'});assert.equal((await sales.get(r.id)).node,'directPlan');
});
