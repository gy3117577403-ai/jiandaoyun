import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {site,begin,act,complete,desk} from './suite-fixture.mjs';
import {login,start,conditions} from './pilot-fixture.mjs';
import {createOrder} from './production-fixture.mjs';
import {sample,reviewed} from './assembly-fixture.mjs';

test('密码轮换、旧会话失效、合同变更定人、待办快照、错误角色与失效凭证',async t=>{
  const {u,db,origin,passwords}=await site(t,['a1Design','stockClerk']);
  const prev=await login(origin,'sales',passwords.sales),next=randomUUID();
  await u.sales.call('/auth/password','POST',{prior:randomUUID(),next},422);
  await u.sales.call('/auth/password','POST',{prior:passwords.sales,next});
  await prev.call('/life','GET',undefined,401);
  const sales=await login(origin,'sales',next);
  const put=(user,people,rev=0,status)=>user.call('/life/routes','PUT',{kind:'change',rev,people},status);
  await put(sales,['a1Review','a1Finance'],0,403);
  await put(u.admin,['stockClerk','a1Finance'],0,409);
  await put(u.admin,['a1Review','a1Finance']);
  await put(u.admin,['',''],0,409);
  const id=await createOrder(u,5),c=(await desk(u.sales)).contracts[0];
  const j=await begin(sales,'change',id,c.lines[0].id,{newPrice:'89.53'});
  await put(u.admin,['',''],1);
  const review=(await desk(u.a1Review)).jobs[0];
  assert.equal(review.route[0].person,'a1Review');
  await act(u.a1Review,j,{newPrice:'5'},422);
  const step=await act(u.a1Review,j);
  db.exec("CREATE TRIGGER test_rollback BEFORE INSERT ON suite_events WHEN new.actor='a1Finance' BEGIN SELECT RAISE(ABORT,'SIMULATED'); END;");
  const status=await u.a1Finance.request('/life','POST',{id:j.id,rev:step.rev,token:randomUUID(),action:'approve',patch:{}});
  assert.equal(status.status,500);assert.equal((await desk(sales)).contracts[0].total,'1000.00');
  db.exec('DROP TRIGGER test_rollback');
  await act(u.a1Finance,step);assert.equal((await desk(sales)).contracts[0].total,'958.12');
});

test('补关联已中标报价不触发已下单，不可重复关联',async t=>{
 const {u,db}=await site(t,['cost','approval','review','a1Design']);
 const reg=await createOrder(u,5);
 const q=await start(u.sales,{project:'补关联模拟单'});
 await u.cost.act(await u.cost.get(q.id),{_manual:{total:'75'},cabinetQty:'10'});
 await u.sales.act(await u.sales.get(q.id),{...conditions,offerLines:[{_row:'item',offerItem:'机柜',offerSpec:'样单',offerUnit:'contract_option_7',offerQty:'10',offerPrice:'100'}]});
 await u.review.act(await u.review.get(q.id),{opinion:'ok'});
 await u.approval.act(await u.approval.get(q.id),{approvalOpinion:'ok'});
 await u.sales.act(await u.sales.get(q.id),{result:'won',deal:'1000'});
 const source=()=>db.prepare("select rev,body from records where id=?").get(q.id),before=source();
 await begin(u.sales,'link',reg,null,{quote:q.id});
 await begin(u.sales,'link',reg,null,{quote:q.id},403);
 const [c]=(await desk(u.sales)).contracts;
 assert.equal(c.quote.id,q.id);
 assert.deepEqual(source(),before);
});

test('同类型重复凭证、跨合同核销、超额核销、冲销顺序、变更前先冲账再退货',async t=>{
 const {u}=await site(t,['shipPlanner','shipFinance','stockCheck']);
 const create=async code=>{
   const {id}=await reviewed(u,sample([code]));
   const c=(await desk(u.sales)).contracts.find(c=>c.id===id),line=c.lines[0].id;
   const direct=await complete(begin(u.sales,'direct',id,line,{codes:code,address:'测试仓'}),u.a1Review,[u.shipPlanner,{tracking:code}],[u.shipFinance,{receiver:'签收人',evidence:code}]);
   return {id,line,direct};
 };
 const a=await create('F01'),b=await create('F02');
 const pay=(order,k,amount,ref,status=200,externalNo=randomUUID())=>begin(u.a1Finance,k,order.id,null,{amount,ref,externalNo},status);
 const statement=await pay(a,'statement','3210',undefined,200,'M01');
 await pay(b,'statement','3210',undefined,409,'M01');
 const inv=await pay(a,'invoice','3210');
 const receipt=await pay(a,'receive','1300');
 await pay(a,'offset','1300.01',receipt.id,409);
 await pay(b,'offset','1',receipt.id,409);
 await pay(a,'void',undefined,statement.id,409);
 const back=status=>begin(u.sales,'return',a.id,a.line,{shipment:a.direct.id,codes:'F01',qty:'1'},status);
 await back(409);await begin(u.sales,'change',a.id,a.line,{newPrice:'3200'},409);
 for(const x of [inv,receipt,statement])await pay(a,'void',undefined,x.id);
 await complete(back(),u.a1Review,[u.stockCheck,{proof:'待处理'}]);
 await complete(begin(u.sales,'change',a.id,a.line,{newPrice:'3200'}),u.a1Review,u.a1Finance);
 assert.equal((await desk(u.sales)).contracts.find(c=>c.id===a.id).total,'3200.00');
});
