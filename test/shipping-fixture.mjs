import {inventory} from './stock-fixture.mjs';
import {login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {SHIP} from '../shared/shipping.js';

export const address={contact:'样例收货人',phone:'000-00000000',address:'模拟收货点 1',packRequest:'整机防护',
  requestedAt:'2027-01-09T12:00',direct:'no',kit:'no'};
export const planData={confirmShip:'yes',loadPlan:'2027-01-08T08:00',arrivalPlan:'2027-01-09T10:00'};
export const carrier={transport:'carrier',carrierInfo:'试运物流 · TEST001'};
export const fleet={transport:'company',vehicle:'测试车 001',driver:'shipDriver'};
export const goods={loadCheck:'yes',loadedAt:'2027-01-08T08:05'};
export const delivered={delivered:'yes',deliveredAt:'2027-01-09T10:00'};
export const shipRequest=(pairs,extra={},version=1,action='submit')=>({form:SHIP,version,
  shippingRef:Object.fromEntries(pairs.map(([o])=>[o.key,o.stamp])),
  ...intent({...address,...extra,dispatchItems:pairs.map(([o,q])=>({_row:o.key,quantity:q}))},action)});
export async function shipTest(t){
  const fixture=await inventory(t);
  const {admin,users,origin,creds,clerk,sales,a1Review,apply,confirm}=fixture;
  for(const {id,password} of (await admin.call('/members/shipping-trial','POST',{})).accounts){
    users[id]=await login(origin,id,password);creds[id]=password;
  }
  const {shipLoad:loader,shipPlanner:planner,shipKit:kit,shipFinance:finance,shipDriver:driver,shipWarehouse:warehouse}=users;
  const options=()=>sales.call('/shipping/options');
  const desk=(u=sales)=>u.call('/shipping');
  const submit=(pairs,extra={},status=201)=>sales.call('/records','POST',shipRequest(pairs,extra),status);
  const handle=async(u,r,values,status=200)=>task(u,await u.get(r.id),values,'submit',{},status);
  const back=async(u,r,target,status=200)=>task(u,await u.get(r.id),{},'back',{target},status);
  const lock=async(r,status=200,u=loader)=>task(u,await u.get(r.id),{},'save',{shippingLock:true},status);
  const plan=async(r,way=carrier)=>{
    await handle(a1Review,r,{decision:'agree'});await handle(clerk,r,planData);await handle(planner,r,way);
  };
  const stock=async(q=['2','4'])=>{
    const src=await fixture.options();
    const r=await apply(src.flatMap((o,i)=>q[i]?[[o,q[i]]]:[]));await confirm(r);return r;
  };
  return {...fixture,loader,planner,kit,finance,driver,warehouse,plan,shipOptions:options,shipDesk:desk,submit,handle,back,lock,stock};
}
