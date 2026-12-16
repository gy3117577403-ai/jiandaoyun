import {localTrial,login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {defaultOrderRule} from '../shared/order-rule.js';
import {configureMaterials} from '../shared/materials.js';
import {PRODUCTION} from '../shared/production.js';
const sample=(extra=false,secondPrice='100')=>({hasQuote:'no',buyer:'client_a',supplier:'issuer_a',salesManager:'sales',
  signedAt:'2026-12-15T09:30',description:'投产验收 · 机柜',layout:'',paymentTerms:'样单',urgency:'regular',deliveryTerms:'样单',
  orderItems:(extra?[4,6,2,3]:[4,6]).map((n,i)=>({_row:'r'+i,job:'J-'+i,internalCode:'I'+i,purchaseNo:'P-'+i,itemCode:'SAMPLE-'+i,
  itemName:'试用机柜',cabinet:'contract_option_0',spec:i<2?'600×800×2000':'600×800×200'+i,qty:String(n),qtyUnit:'contract_option_7',
  price:i===1?secondPrice:'100',deliveryAt:'2026-12-30T09:00',needsDrawing:i===3?'no':'yes'}))});
export async function createOrder(users,v,extra=false,secondPrice){
  const {sales,a1Review,a1Design}=users;
  const d=await sales.call('/records','POST',{form:'a1-contract',version:v,...intent(sample(extra,secondPrice))},201);
  await task(sales,d,{proofed:'checked'});
  await task(a1Review,await a1Review.get(d.id),{contractAgreed:'yes'});
  await task(a1Design,await a1Design.get(d.id),{technicalOwner:'tech'});
  return d.id;
}
export async function finishDesign(tech,id,n=2,files=[]){
  const o=(await tech.call('/design-orders')).find(x=>x.source===id);
  return tech.call('/records','POST',{form:'sheet-design',version:1,designRef:{source:id,rev:o.rev,ack:true},
    ...intent({designLines:o.lines.slice(0,n).map(l=>({_row:l.id,spec:l.spec,drawings:files}))})},201);
}
export const ref=(g,ack=true)=>({source:g.source,line:g.line,stamp:g.stamp,ack});
export const request=(g,quantity='6',jobType='both',extra={})=>({form:PRODUCTION,version:1,productionRef:ref(g),
  ...intent({quantity,jobType,due:'2026-12-24',confirmPlan:'yes'}),...extra});
export async function setup(t,opts={}){
  let now='2026-12-15T09:27:00.000Z';
  const {users,db,origin,creds}=await localTrial(t,{clock:()=>new Date(now)});
  const {admin,tech}=users;
  for(const path of ['/members/enable-examples','/members/production-trial']){
    const {accounts}=await admin.call(path,'POST',{});
    for(const {id,password} of accounts)if(['a1Review','a1Design','sheetPlan','sheetCut','sheetInstall',...(opts.crew?['sheetBend','sheetWeld','sheetInspect','a1Quality']:[])].includes(id)){
      users[id]=await login(origin,id,password);creds[id]=password;
    }
  }
  const d=await admin.call('/forms/a1-contract/draft');
  const p=await admin.call('/forms/a1-contract/publish','POST',{rev:d.rev,schema:configureMaterials({...d.schema,orderSync:defaultOrderRule()})});
  const id=await createOrder(users,p.published,opts.extra,opts.secondPrice);
  const plan=users.sheetPlan;
  const list=async(u=plan)=>u.call('/production');
  const group=async()=> (await list()).groups.find(g=>g.source===id&&g.matched.length===2);
  const order=async()=> (await admin.call('/orders')).find(c=>c.id===id);
  const dispatch=(g,q,type,extra,status=201)=>plan.call('/records','POST',request(g,q,type,extra),status);
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n;
  const design=opts.pending?null:await finishDesign(tech,id);
  return {...users,users,db,id,origin,creds,list,group,order,dispatch,count,design,plan,cut:users.sheetCut,install:users.sheetInstall,
    version:p.published,time:s=>now=s};
}
