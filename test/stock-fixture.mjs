import {login,intent} from './pilot-fixture.mjs';
import {task} from './order-flow.mjs';
import {request,setup} from './production-fixture.mjs';
import {addWorkshop} from '../shared/workshop.js';
import {STOCK} from '../shared/stock.js';

export async function publishWorkshop(admin){
  const d=await admin.call('/forms/sheet-production/draft');
  return (await admin.call('/forms/sheet-production/publish','POST',{rev:d.rev,schema:addWorkshop(d.schema)})).published;
}
export async function packGoods(users,g,qty,version=2,pack=true){
  const {sheetPlan, sheetInstall, sheetInspect}=users;
  const doc=await sheetPlan.call('/records','POST',{...request(g,qty,'external'),version},201);
  for(const [user,k] of [[sheetInstall,'assembly'],[sheetInspect,'inspect'],...(pack?[[sheetInstall,'pack']]:[])])
    await task(user,await user.get(doc.id),{[k+'Done']:'yes'});
  return doc.id;
}
export const receiptRequest=(pairs,version=1,action='submit')=>({form:STOCK,version,
  stockRef:Object.fromEntries(pairs.map(([o])=>[o.key,o.stamp])),
  ...intent({receiptItems:pairs.map(([o,quantity])=>({_row:o.key,quantity}))},action)});
export const quantities=(doc,amounts)=>({receiptItems:doc.values.receiptItems.map((l,i)=>({_row:l._row,quantity:amounts[i]}))});
export async function inventory(t,{packed=true}={}){
  const a=await setup(t,{crew:true,secondPrice:'125.35'});
  const {admin,users,origin,creds,group}=a;
  for(const {id,password} of (await admin.call('/members/stock-trial','POST',{})).accounts){
    users[id]=await login(origin,id,password);creds[id]=password;
  }
  const {stockCheck:keeper,stockClerk:clerk,stockLead:lead}=users;
  const version=await publishWorkshop(admin);
  const pack=async(q='6',done=true)=>packGoods(users,await group(),q,version,done);
  const batch=await pack('6',packed);
  const options=()=>clerk.call('/stock/options');
  const desk=(u=clerk)=>u.call('/stock');
  const apply=(items,status=201,action='submit')=>clerk.call('/records','POST',receiptRequest(items,1,action),status);
  const confirm=async (r,amounts,status=200)=>{
    const d=await keeper.get(r.id);
    return task(keeper,d,{confirmReceipt:'yes',...(amounts?quantities(d,amounts):{})},'submit',{},status);
  };
  const amend=(d,amounts,status=200)=>clerk.act(d,quantities(d,amounts),'save',{stockAmend:true},status);
  return {...a,keeper,clerk,lead,batch,pack,options,desk,apply,confirm,amend};
}
