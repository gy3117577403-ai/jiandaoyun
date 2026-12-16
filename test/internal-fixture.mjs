import {login} from './pilot-fixture.mjs';
import {fixture,sample,reviewed,assign,handle,opts} from './assembly-fixture.mjs';
import {request,ref,finishDesign} from './production-fixture.mjs';
import {receiptRequest} from './stock-fixture.mjs';
import {task} from './order-flow.mjs';
import {C3} from '../shared/assembly.js';

export const crew=['sheetCut','sheetBend','sheetWeld','sheetInstall','sheetInspect','a1Quality','stockClerk','stockCheck','stockLead'];
export async function enableStock(admin,creds){
  for(const {id,password} of (await admin.call('/members/stock-trial','POST',{})).accounts)creds[id]=password;
}
export const post=(u,body,status=201)=>u.call('/records','POST',body,status);
export async function finalize(u,doc,design='yes'){
  await handle(u.a1Design,doc,'assign',{sheetOwner:'tech',sheetDesign:design});
  await handle(u.tech,doc,'materials',{nonstandard:'no',earlyPurchase:'no'});
}
export const groups=async u=>(await u.sheetPlan.call('/production')).groups;
export const sheetGroup=async(u,order)=>(await groups(u)).find(g=>g.source===order.id);
export const dispatchBody=(group,codes,type='external',qty=String(codes.length))=>({
  ...request(group,qty,type),productionRef:{...ref(group),codes}});
export const dispatch=async(u,order,codes,type)=>post(u.sheetPlan,dispatchBody(await sheetGroup(u,order),codes,type));
const roles={installCut:'sheetCut',weldCut:'sheetCut',installBend:'sheetBend',weldBend:'sheetBend',weld:'sheetWeld',
  spray:'a1Quality',assembly:'sheetInstall',inspect:'sheetInspect',pack:'sheetInstall'};
export async function openStage(u,doc,key){
  const user=u[roles[key]];
  const target=(await u.sheetPlan.get(doc.id)).pendingTasks.find(t=>t.node===key);
  if(!target)throw Error('没有待办 '+key);
  return user.call('/records/'+doc.id+'?task='+target.id);
}
export async function processStage(u,doc,key,back){
  const actor=u[roles[key]],d=await openStage(u,doc,key);
  if(back)return task(actor,d,{},'back',{target:back,workshopReason:'内部单复核尺寸'});
  const patch={[key+'Done']:'yes'};
  if(key==='spray'){
    const photo=await actor.call('/files','POST',{name:'mock.png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='},201);
    Object.assign(patch,{sprayArea:'3.25',sprayPictures:[photo]});
  }
  return task(actor,d,patch);
}
export async function pack(u,d,steps=['assembly','inspect','pack']){
  for(const key of steps)await processStage(u,d,key);
}
export const stockItems=pairs=>pairs.map(([o,codes])=>({_row:o.key,quantity:String(codes.length),unitCodes:codes.join('\n')}));
export const inbound=(pairs,action='submit')=>({...receiptRequest(pairs.map(([o,c])=>[o,String(c.length)]),1,action),
  values:{receiptItems:stockItems(pairs)}});
export const stockOptions=u=>u.stockClerk.call('/stock/options');
export const apply=(u,pairs)=>post(u.stockClerk,inbound(pairs));
export const check=async(u,d,pairs,status=200)=>task(u.stockCheck,await u.stockCheck.get(d.id),
  {confirmReceipt:'yes',...(pairs&&{receiptItems:stockItems(pairs)})},'submit',{},status);
export async function setup(t,codes=['A01 A02 A03','B01 B02']){
  const a=await fixture(t,{internal:true}),u=a.users;
  await enableStock(u.admin,a.creds);await a.add(...crew);
  const d=await reviewed(u,sample(codes));await assign(u,d);
  const lines=(await a.desk()).lines;
  const create=async(index,selected,design='yes')=>{
    const doc=await a.internal(lines[index].id,selected);await finalize(u,doc,design);return doc;
  };
  const group=doc=>sheetGroup(u,doc);
  const ready=()=>opts(u.sheetPlan,C3);
  const stock=()=>u.stockClerk.call('/stock');
  const options=()=>stockOptions(u);
  return {...a,u,d,lines,create,group,ready,stock,options,techConfirm:doc=>finishDesign(u.tech,doc.id),
    second:id=>login(a.origin,id,a.creds[id])};
}
