// Temporary loopback-only workspace. Never loads a pilot database or pilot logins.
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync,writeFileSync,unlinkSync,lstatSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

process.env.STUDIO_KIT_PREVIEW='1';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=resolve(root,'data','1e9-trial','builds','kit-2j');
const host='127.0.0.1',port=14890,origin='http://'+host+':'+port;
const folder=resolve(root,'data','kit-2j-preview'),flag=resolve(folder,'stop');
const path=resolve(folder,'本次演示账号.txt');
const header='1F-2J 成套模拟库，仅限本次本机演示。服务停止后数据和账号失效。';
const info=()=>console.log('成套模拟库 '+origin+'/#/kit\n岗位表 '+path);
const check=()=>fetch(origin+'/healthz',{signal:AbortSignal.timeout(1200),redirect:'error'})
  .then(r=>r.json()).catch(()=>null);
const running=await check();
if(running&&!running.kitPreview)throw Error('14890 已被其他服务占用');
for(const dir of [resolve(root,'data'),folder]){
  if(!existsSync(dir))mkdirSync(dir);
  const stat=lstatSync(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('请检查模拟库目录');
}
if(process.argv[2]==='stop'){
  if(!running)throw Error('未发现正在运行的成套模拟库');
  writeFileSync(flag,'stop',{flag:'wx'});
  for(let i=0;i<40&&existsSync(flag);i++)await wait(250);
  if(existsSync(flag))throw Error('本机模拟库尚未停止，请核对运行状态');
  console.log('已停止本机模拟库');
  process.exit();
}
if(running){info();process.exit();}
if(existsSync(flag))throw Error('上次停止未完成，请检查模拟库目录');
if(process.argv[2]==='start'){
  const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',fileURLToPath(import.meta.url),'serve'],
    {detached:true,cwd:root,stdio:'ignore',windowsHide:true});
  child.unref();
  for(let i=0;i<80;i++){
    if((await check())?.kitPreview&&existsSync(path)){info();process.exit();}
    if(child.exitCode!=null)break;
    await wait(250);
  }
  throw Error('成套演示库启动失败，请在本机直接运行 node scripts/kit-preview.mjs 检查');
}
if(!existsSync(resolve(base,'ready.json'))||!existsSync(resolve(base,'dist','index.html')))
  throw Error('未找到 1F-2J 候选构建。请在项目目录用 node scripts/pilot.mjs build kit-2j 构建');
const {createApp}=await import('../data/1e9-trial/builds/kit-2j/server/main.mjs');
const {openStore}=await import('../data/1e9-trial/builds/kit-2j/server/store.mjs');
const {login,initTrial}=await import('../test/pilot-fixture.mjs');
const {task}=await import('../test/order-flow.mjs');
const {createOrder,finishDesign}=await import('../test/production-fixture.mjs');
const {packGoods,receiptRequest,publishWorkshop}=await import('../test/stock-fixture.mjs');
const {shipRequest,planData,goods}=await import('../test/shipping-fixture.mjs');
const {defaultOrderRule}=await import('../shared/order-rule.js');
const {configureMaterials}=await import('../shared/materials.js');
const db=openStore(':memory:',{installKitTrial:true});
const app=createApp(db,resolve(base,'dist'));
const server=app.listen(0,host);
await once(server,'listening');
const url='http://'+host+':'+server.address().port;
const listenClose=async()=>{const done=once(server,'close');server.close();server.closeAllConnections();await done};
async function setup(){
  const {admin,creds}=await initTrial(url);
  for(const name of ['enable-examples','production-trial','stock-trial','shipping-trial','kit-trial']){
    const {accounts}=await admin.call('/members/'+name,'POST',{});
    for(const {id,password} of accounts)creds[id]=password;
  }
  const users={admin};
  for(const id of ['sales','a1Review','a1Design','tech','sheetPlan','sheetInstall','sheetInspect','stockClerk','stockCheck','shipKit','kitClerk'])
    users[id]=await login(url,id,creds[id]);
  const {sales,tech,a1Review,stockClerk,stockCheck,sheetPlan,shipKit,kitClerk}=users;
  const d=await admin.call('/forms/a1-contract/draft');
  const {published}=await admin.call('/forms/a1-contract/publish','POST',{
    rev:d.rev,schema:configureMaterials({...d.schema,orderSync:defaultOrderRule()})});
  const id=await createOrder(users,published,false,'125.35');await finishDesign(tech,id);
  const group=(await sheetPlan.call('/production')).groups.find(g=>g.source===id&&g.eligible);
  await packGoods(users,group,'6',await publishWorkshop(admin));
  const [a,b]=await stockClerk.call('/stock/options');
  const rec=await stockClerk.call('/records','POST',receiptRequest([[a,'2'],[b,'4']]),201);
  await task(stockCheck,await stockCheck.get(rec.id),{confirmReceipt:'yes'});
  const lines=await sales.call('/shipping/options');
  for(const n of ['2','4']){
    const line=lines.find(l=>l.onHand===n);
    const r=await sales.call('/records','POST',shipRequest([[line,n]],{kit:'yes'}),201);
    await task(a1Review,await a1Review.get(r.id),{decision:'agree'});
    await task(stockClerk,await stockClerk.get(r.id),planData);
    if(n==='2'){
      await task(shipKit,await shipKit.get(r.id),{},'save',{shippingLock:true});
      await task(shipKit,await shipKit.get(r.id),goods);
    }
  }
  assert.deepEqual((await kitClerk.call('/kit')).receipts.map(r=>r.available),['2']);
  assert.equal(db.prepare("SELECT count(*) n FROM shipping_docs WHERE status='receiving'").get().n,1);
  const members=await admin.call('/members');
  const ids=['shipKit','kitClerk','kitWire','kitInspect','kitStock','a1Review','kitLead','shipPlanner',
    'shipDriver','shipLoad','shipWarehouse','shipFinance','admin'];
  const rows=ids.map(id=>{
    assert.ok(creds[id],id);
    return [members.find(m=>m.id===id).name,id,creds[id]].join('\t');
  });
  db.exec('DELETE FROM member_sessions;DELETE FROM sessions;');
  return [header,'2 台已转收，4 台待收。禁止录入真实数据。','岗位\t账号\t临时密码',...rows,''].join('\r\n');
}

let contents;
try{
  contents=await setup();
  await listenClose();
  server.listen(port,host);await once(server,'listening');
  if(existsSync(path)){
    const stat=lstatSync(path);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||!readFileSync(path,'utf8').startsWith(header))throw Error('演示账号路径已被占用');
    // Preserve any old or annotated credentials instead of overwriting a user file.
    const {renameSync}=await import('node:fs');
    renameSync(path,resolve(folder,'已失效-'+randomUUID()+'.txt'));
  }
  writeFileSync(path,contents,{flag:'wx',mode:0o600});
  info();
}catch(e){
  if(server.listening)await listenClose();
  db.close();throw e;
}
const own=(file,text)=>{
  if(!existsSync(file))return false;
  const s=lstatSync(file);
  return s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&readFileSync(file,'utf8')===text;
};
let stopping=false;
async function stop(){
  if(stopping)return;
  stopping=true;clearInterval(timer);
  await listenClose();db.close();
  if(own(path,contents))unlinkSync(path);
  if(own(flag,'stop'))unlinkSync(flag);
}
const timer=setInterval(()=>{if(own(flag,'stop'))void stop()},750);
process.once('SIGINT',stop);process.once('SIGTERM',stop);
