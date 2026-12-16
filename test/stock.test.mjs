import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventory,receiptRequest,quantities} from './stock-fixture.mjs';
import {login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';

test('按批次共享但按产品明细入账，确认改量后抄送正确金额，同组回写不重复',async t=>{
  const {clerk,keeper,lead,desk,options,confirm,apply,order,db,sales,a1Review,count}=await inventory(t);
  const list=await options();assert.equal(list.length,2);
  const [a,b]=list;
  assert.equal(a.available,'4');assert.equal(b.available,'6');assert.equal(a.byBatch,'6');
  assert.equal(a.header.businessOwner,'sales');assert.ok(!JSON.stringify(list).includes('125.35'));
  const r=await apply([[a,'3'],[b,'3']]);
  assert.equal(r.values.receiptNo,'BJRK2612001');
  assert.equal((await keeper.get(r.id)).node,'receive');
  assert.equal((await options()).length,0);
  const pending=(await order()).lines;
  assert.equal(pending[0].stock.group.reserved,'6');assert.equal(pending[0].stock.quantity,'0');
  assert.equal(count('stock_entries'),0);
  await confirm(r,['2','4']);
  assert.equal(count('stock_holds'),0);
  const done=await clerk.get(r.id);
  assert.equal(done.phase,'done');assert.equal(done.values.receiver,'stockCheck');
  assert.equal(done.values.receivedAt,'2026-12-15T17:27:00');
  const lines=(await order()).lines;
  assert.deepEqual(lines.map(l=>l.stock.quantity),['2','4']);
  assert.deepEqual(lines.map(l=>l.stock.group.quantity),['6','6']);
  assert.equal(lines[0].production.workshop.finished,'6');
  for(const u of [keeper,clerk,lead]){
    const d=await u.get(r.id);assert.equal(d.values.receiptTotal,undefined);
    assert.equal(d.values.receiptItems[0].unitPrice,undefined);
    assert.ok(!JSON.stringify(await desk(u)).includes('125.35'));
  }
  for(const u of [sales,a1Review]){
    const d=await u.get(r.id);
    assert.equal(d.values.receiptTotal,'701.40');
    assert.deepEqual(d.values.receiptItems.map(x=>x.requested),['3','3']);
    assert.deepEqual(d.values.receiptItems.map(x=>x.actual),['2','4']);
    assert.equal((await desk(u)).ledger.length,0);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notices WHERE record=? AND kind='cc'").get(r.id).n,2);
  assert.equal((await desk(lead)).ledger.length,2);assert.equal(count('writeback_links'),0);
});

test('包装提交后才可选，草稿重开跨月不换号，退回释放再提交',async t=>{
  const {batch,clerk,keeper,install,options,apply,order,confirm,count,time}=await inventory(t,{packed:false});
  assert.equal((await options()).length,0);
  const packaging=await task(install,await install.get(batch),{packDone:'yes'},'save');
  assert.equal((await options()).length,0);
  await task(install,packaging,{});
  const [a,b]=await options();
  const draft=await apply([[a,'2']],201,'save');
  assert.equal(count('stock_holds'),0);
  assert.equal(draft.values.receiptNo,'BJRK2612001');
  time('2026-12-31T16:00:01Z');
  const reopened=await clerk.get(draft.id);
  await task(clerk,reopened,{});
  assert.equal((await order()).lines[0].stock.reserved,'2');
  const received=await keeper.get(draft.id);
  assert.deepEqual(received.backTargets,['start']);
  const stale={rev:received.rev,task:received.taskId,taskRev:received.taskRev,...intent({confirmReceipt:'yes'})};
  await task(keeper,received,{},'back',{target:'start'});
  assert.equal(count('stock_holds'),0);assert.equal(count('stock_entries'),0);
  assert.equal((await order()).lines[0].stock.reserved,'0');
  await keeper.call('/records/'+draft.id,'PATCH',stale,409);
  const other=await apply([[b,'5']]);assert.equal(other.values.receiptNo,'BJRK2701001');
  const returned=await clerk.get(draft.id);assert.equal(returned.node,'start');
  await task(clerk,returned,{},'submit',{},409);
  await task(clerk,returned,quantities(returned,['1']));
  await confirm(draft);assert.equal((await clerk.get(draft.id)).values.receiptNo,'BJRK2612001');
  assert.equal((await order()).lines[0].stock.group.reserved,'5');
});
test('文员改量重占、仓库旧窗口拦截，改量和重复提交均须重核',async t=>{
  const {clerk,keeper,amend,apply,confirm,desk,options,count,order,sales}=await inventory(t);
  const [a,b]=await options(),r=await apply([[a,'1']]);
  await apply([[b,'3']]);const old=await keeper.get(r.id);
  assert.equal((await desk()).records.find(x=>x.id===r.id).amend,true);
  assert.equal((await desk(keeper)).records.find(x=>x.id===r.id).amend,false);
  await sales.act(r,quantities(r,['2']),'save',{stockAmend:true},403);
  await amend(r,['4'],409);
  assert.equal((await order()).lines[0].stock.reserved,'1');
  const adjusted=await amend(r,['3']);
  assert.equal(adjusted.values.receiptItems[0].quantity,'3');
  await task(keeper,old,{confirmReceipt:'yes'},'submit',{},409);
  await confirm(r,['4'],409);
  await confirm(r,['2']);assert.equal(count('stock_entries'),1);
  assert.equal((await order()).lines[0].stock.group.quantity,'2');
  assert.equal((await order()).lines[1].stock.group.reserved,'3');
  await amend(adjusted,['1'],403);
  assert.equal((await options())[0].available,'1');
});
test('跨批编码总量、同批多编码合计、无效数量及来源权限',async t=>{
  const {clerk,keeper,lead,desk,options,pack,apply,confirm,order,plan,cut,count,observer}=await inventory(t);
  const [a,b]=await options();
  await apply([[a,'4'],[b,'3']],409);
  await apply([[a,'5']],409);await apply([[a,'1'],[a,'2']],422);
  await apply([[a,'0']],422);await apply([[a,'-0.1']],422);
  await apply([[{...a,stamp:'old'},'1']],409);
  const forged=receiptRequest([[a,'2']]);forged.values.receiptItems[0].unitPrice='1';
  await clerk.call('/records','POST',forged,403);
  for(const u of [keeper,lead,plan,cut]){
    await u.call('/stock/options','GET',undefined,403);
    await u.call('/records','POST',receiptRequest([[a,'1']]),403);
  }
  await cut.call('/stock','GET',undefined,403);
  assert.equal(count('stock_receipts'),0);
  await pack('4');
  const all=await options();assert.equal(all.length,4);
  const other=all.find(x=>x.line===a.line&&x.key!==a.key);
  await apply([[a,'3'],[other,'2']],409);
  const r=await apply([[a,'2.125'],[other,'1.875']]);
  const open=await keeper.get(r.id);
  await task(keeper,open,{},'submit',{},422);
  await task(keeper,open,{receiptItems:[{_row:b.key,quantity:'3'}],confirmReceipt:'yes'},'submit',{},403);
  await confirm(r);assert.equal((await order()).lines[0].stock.quantity,'4');
  const [b1,b2]=await options();
  await confirm(await apply([[b1,b1.available],[b2,b2.available]]));
  const lines=(await order()).lines;
  assert.deepEqual(lines.map(l=>l.stock.quantity),['4','6']);
  assert.equal(lines[1].stock.group.quantity,'10');assert.equal((await options()).length,0);
  assert.equal((await desk()).ledger.length,4);
});
test('双会话争抢同一批次只能成功一次，幂等申请、重复确认及不同请求冲突',async t=>{
  const {origin,creds,options,clerk,keeper,apply,order,count}=await inventory(t);
  const c2=await login(origin,'stockClerk',creds.stockClerk);
  const k2=await login(origin,'stockCheck',creds.stockCheck);
  const [a,b]=await options(),body=receiptRequest([[b,'5']]);
  const responses=await Promise.all([clerk,c2].map((u,i)=>u.request('/records','POST',i?receiptRequest([[a,'3']]):body)));
  assert.deepEqual(responses.map(x=>x.status).sort(),[201,409]);
  const hit=await responses.find(res=>res.status===201).json();
  assert.equal(count('stock_holds'),1);assert.equal(count('stock_receipts'),1);
  const d=await keeper.get(hit.id);
  const accept={...intent({confirmReceipt:'yes'}),rev:d.rev,task:d.taskId,taskRev:d.taskRev};
  const url='/records/'+d.id;
  const result=await Promise.all([keeper,k2].map(u=>u.call(url,'PATCH',accept)));
  assert.equal(result[0].id,result[1].id);
  await k2.call(url,'PATCH',{...accept,values:{}},409);
  await keeper.call(url,'PATCH',{...accept,...intent({confirmReceipt:'yes'})},409);
  const same=receiptRequest([[b,'1']]);
  const twins=await Promise.all([clerk,c2].map(u=>u.call('/records','POST',same,201)));
  assert.equal(twins[0].id,twins[1].id);
  assert.equal(count('stock_entries'),1);assert.equal(count('stock_holds'),1);
  assert.equal((await order()).lines[1].stock.group.reserved,'1');
});
test('缺确认人或提交第二条库存流水失败，回滚库存、预占、订单、抄送和原待办，原请求重试',async t=>{
  const {db,clerk,keeper,options,apply,order,count}=await inventory(t);
  const [a,b]=await options();
  const snapshot=()=>['records','flow_tasks','stock_receipts','stock_holds','stock_entries','order_lines','order_headers','order_changes','requests','notices']
    .map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
  const before=snapshot();
  db.exec("UPDATE members SET active=0 WHERE id='stockCheck'");
  await apply([[a,'1']],422);assert.deepEqual(snapshot(),before);
  db.exec("UPDATE members SET active=1 WHERE id='stockCheck'");
  const r=await apply([[a,'2'],[b,'3']]),d=await keeper.get(r.id);
  assert.equal(r.values.receiptNo,'BJRK2612001');
  const post={...intent({confirmReceipt:'yes'}),task:d.taskId,taskRev:d.taskRev,rev:d.rev};
  const pending=snapshot();
  db.exec("CREATE TRIGGER failStock BEFORE INSERT ON stock_entries WHEN (SELECT COUNT(*) FROM stock_entries)=1 BEGIN SELECT RAISE(ABORT,'rollback'); END;");
  const err=await keeper.call('/records/'+r.id,'PATCH',post,503);
  assert.equal(err.orderRolledBack,true);assert.deepEqual(snapshot(),pending);
  db.exec('DROP TRIGGER failStock');
  db.exec("CREATE TRIGGER failWrite BEFORE INSERT ON order_changes WHEN NEW.action='stockPost' AND (SELECT COUNT(*) FROM order_changes WHERE run=NEW.run)=1 BEGIN SELECT RAISE(ABORT,'rollback'); END;");
  await keeper.call('/records/'+r.id,'PATCH',post,503);assert.deepEqual(snapshot(),pending);
  db.exec('DROP TRIGGER failWrite');
  await keeper.call('/records/'+r.id,'PATCH',post);
  assert.equal(count('stock_entries'),2);assert.equal(count('stock_holds'),0);
  assert.equal((await order()).lines[0].stock.group.quantity,'5');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notices WHERE record=? AND kind='cc'").get(r.id).n,2);
});

test('部分到货只记实收行并释放其余预占，全部为零应退回',async t=>{
  const {options,apply,confirm,order,count,desk,sales}=await inventory(t);
  const [a,b]=await options();
  const r=await apply([[a,'2'],[b,'3']]);
  await confirm(r,['0','0'],422);
  assert.equal(count('stock_holds'),2);assert.equal(count('stock_entries'),0);
  await confirm(r,['0','2']);
  const rows=(await order()).lines;
  assert.equal(count('stock_entries'),1);
  assert.equal(rows[0].stock.group.reserved,'0');assert.equal(rows[0].stock.quantity,'0');
  assert.equal(rows[1].stock.group.quantity,'2');
  assert.equal((await desk()).ledger.length,1);
  assert.equal((await sales.get(r.id)).values.receiptTotal,'250.70');
  assert.equal((await options())[0].available,'4');
});

test('设计器发布保护和版本隔离，旧待办沿用原退回与改量设置',async t=>{
  const {admin,clerk,keeper,options,apply,amend,confirm}=await inventory(t);
  const publish=async(edit,status=200)=>{
    const {schema,rev}=await admin.call('/forms/sheet-stock/draft');
    edit(schema);return admin.call('/forms/sheet-stock/publish','POST',{schema,rev},status);
  };
  const check=s=>s.flow.nodes.find(n=>n.id==='receive');
  await publish(s=>check(s).permissions.unitPrice='read',422);
  await publish(s=>s.receipt.postAt='start',422);
  await publish(s=>s.flow.edges.pop(),422);
  const [a,b]=await options(),old=await apply([[a,'1']]);
  await publish(s=>{s.receipt.amend=false;delete check(s).actions.back;});
  const fresh=await clerk.call('/records','POST',receiptRequest([[b,'2']],2),201);
  await amend(old,['2']);
  assert.deepEqual((await keeper.get(old.id)).backTargets,['start']);
  const d=await keeper.get(fresh.id);
  assert.ok(!d.backTargets?.length);await amend(fresh,['1'],403);
  await task(keeper,d,{},'back',{target:'start'},403);
  await publish(s=>{s.receipt.enabled=false;});
  await clerk.call('/stock/options','GET',undefined,403);
  await clerk.call('/records','POST',receiptRequest([[a,'1']],3),403);
  await confirm(old);await confirm(fresh);
});
