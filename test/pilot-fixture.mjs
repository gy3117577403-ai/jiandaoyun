import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createApp} from '../server/main.mjs';
import {openStore} from '../server/store.mjs';
import {addQuoteDetails} from '../shared/quote-details.js';
import {pilotSchema} from '../shared/quote-pilot.js';
import {defaultReview} from '../shared/quote-control.js';

export const ruleSample = {missingCost:'block',zeroCost:'reason',costNonnegative:true,offerRange:'positive',
  wonRange:'positive',lostDeal:'zero',requireLossReason:true};
export const intent=(values,action='submit')=>({requestId:randomUUID(),values,action});
export const base={projectType:'sheet',customer:'client_a',issuer:'issuer_a',estimator:'cost',approver:'approval'};
export const conditions={taxBasis:'gross',taxPct:'13',validDays:'30',payTerm:'按双方约定付款',leadTime:'收到确认后 20 天'};
export function session(origin){
  let cookie='';
  async function request(url,method='GET',data){
    const r=await fetch(origin+'/api'+url,{method,headers:{cookie,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
    if(r.headers.has('set-cookie')) cookie=r.headers.get('set-cookie').split(';')[0];
    return r;
  }
  async function call(url,method='GET',data,status=200){
    const r=await request(url,method,data);
    const result=await r.json();
    assert.equal(r.status,status,[url,result.message,...(result.issues||[])].join(' '));
    return result;
  }
  const get=id=>call('/records/'+id);
  const act=(r,values={},action='submit',extra={},status=200)=>call('/records/'+r.id,'PATCH',{rev:r.rev,...intent(values,action),...extra},status);
  return {call,request,act,get};
}
export async function login(origin,id,password){
  const s=session(origin);
  await s.call('/auth/login','POST',{id,password});
  return s;
}
export async function initTrial(origin,profiles){
  const admin=session(origin), password=randomBytes(18).toString('base64url');
  await admin.call('/auth/setup','POST',{password},201);
  const setup=await admin.call('/members/quote-trial','POST',{});
  const creds=Object.fromEntries([['admin',password],...setup.accounts.map(a=>[a.id,a.password])]);
  const d=await admin.call('/forms/quote/draft');
  assert.equal(d.published,2);
  const detail=addQuoteDetails(d.schema);
  const v3=await admin.call('/forms/quote/publish','POST',{schema:detail,rev:d.rev});
  const schema=pilotSchema(detail,true);
  schema.flow.amountRules=ruleSample;
  schema.flow.dealReview={...defaultReview,enabled:true,inclusive:true,limit:'5'};
  if(profiles) schema.paperProfiles=profiles;
  const v=await admin.call('/forms/quote/publish','POST',{schema,rev:v3.rev});
  assert.equal(v.published,4);
  return {creds,admin};
}
export async function localTrial(t,{path=':memory:',profiles,assets,clock,assembly=false,internal=false}={}){
  const db=openStore(path,{installAssemblyTrial:assembly,installInternalTrial:internal});
  const server=createApp(db,assets,{clock,recordClock:clock}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  let closed=false;
  const close=async()=>{if(closed)return;closed=true;await new Promise(r=>server.close(r));db.close();};
  t?.after(close);
  const {creds,admin}=await initTrial(origin,profiles);
  const users={admin};
  for(const [id,pw] of Object.entries(creds)) if(id!=='admin') users[id]=await login(origin,id,pw);
  return {origin,creds,db,users,close};
}
export const start=(u,values,action='submit',version=4)=>u.call('/records','POST',{form:'quote',version,...intent({...base,...values},action)},201);
