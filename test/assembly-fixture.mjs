import {localTrial,login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {A2,INTERNAL,C3} from '../shared/assembly.js';
import {KIT_PLAN} from '../shared/kit.js';

export function sample(codes=['A01 A02','B01'],description='成套合同 · 隔离样单'){
  return {hasQuote:'no',buyer:'client_a',supplier:'issuer_a',salesManager:'sales',
    signedAt:'2026-12-16T09:00',description,paymentTerms:'模拟付款条件',urgency:'regular',deliveryTerms:'样单约定',
    orderItems:codes.map((v,i)=>({_row:'r'+i,job:'CT-J-'+i,internalCode:'I'+i,purchaseNo:'N-'+i,itemCode:'SAMPLE-'+i,
      itemName:'试用成套柜',cabinet:'contract_option_0',spec:'600×800×2000',qty:String(v?v.split(' ').length:1),
      cabinetCodes:v,sheetPrice:i?'349.27':'458.15',qtyUnit:'contract_option_7',price:i===1?'1968':'3210',deliveryAt:'2027-01-08T09:00',needsDrawing:'yes'}))};
}
export const trialPaths=['enable-examples','production-trial','shipping-trial','kit-trial','assembly-trial'];
export async function enableAssembly(admin,creds){
  for(const path of trialPaths){
    for(const {id,password} of (await admin.call('/members/'+path,'POST',{})).accounts)creds[id]=password;
  }
}
export const link=(form,ref,codes)=>({form,version:1,assemblyRef:ref,...intent({due:'2027-01-03T10:00',codes})});
export const newOrder=(sales,v=sample(),status=201)=>sales.call('/records','POST',{form:A2,version:1,...intent(v)},status);
export async function handle(u,doc,node,values={},status=200,back){
  const detail=await u.get(doc.id);
  const todo=detail.pendingTasks?.find(t=>t.node===node&&t.canAct);
  if(!todo)throw new Error('未找到待办 '+node+'，现有 '+JSON.stringify(detail.pendingTasks?.map(t=>t.node)));
  return task(u,detail,values,back?'back':'submit',{task:todo.id,taskRev:todo.rev,...(back&&{target:back})},status);
}
export async function reviewed(users,v){
  const doc=await newOrder(users.sales,v);
  await handle(users.sales,doc,'proof',{proofed:'checked'});
  await handle(users.a1Review,doc,'review',{contractAgreed:'yes'});
  return doc;
}
export const assign=(users,d)=>handle(users.kitManager,d,'assign',{technicalOwner:'kitEngineer'});
export const opts=(u,f)=>u.call('/assembly/options/'+f);
export const plan=(r,codes,extra={})=>({form:KIT_PLAN,version:1,kitRef:r.key,...intent({contract:r.contract,
  product:r.product,customer:r.customer,cabinet:r.cabinet,spec:r.spec,name:r.name,codes,quantity:String(codes.split(' ').length),
  due:'2027-01-05T10:30',ordered:'yes',...extra})});
export async function fixture(t,options={}){
  const x=await localTrial(t,{assembly:true,...options}),{users,creds,origin,db}=x;
  await enableAssembly(users.admin,creds);
  const add=async(...ids)=>{for(const id of ids)if(!users[id])users[id]=await login(origin,id,creds[id])};
  await add('a1Review','kitManager','kitEngineer','a1Design','sheetPlan','kitCourier','shipKit','kitClerk');
  const desk=(u=users.admin)=>u.call('/assembly');
  const internal=async(ref,codes)=>users.kitEngineer.call('/records','POST',link(INTERNAL,ref,codes),201);
  const finish=async doc=>{
    await handle(users.a1Design,doc,'assign',{sheetOwner:'tech'});
    await handle(users.tech,doc,'materials',{nonstandard:'no',earlyPurchase:'no'});
  };
  const transfer=async(doc,codes)=>users.sheetPlan.call('/records','POST',link(C3,doc.id,codes),201);
  const send=doc=>handle(users.kitCourier,doc,'send',{sent:'yes'});
  const receive=doc=>handle(users.shipKit,doc,'receive',{received:'yes',deliveredAt:'2027-01-03T10:10'});
  const design=d=>handle(users.kitEngineer,d,'designed',{designConfirmed:'yes'});
  const available=()=>users.kitClerk.call('/kit/options/'+KIT_PLAN);
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n;
  return {...x,add,desk,internal,finish,transfer,send,receive,design,available,count};
}
