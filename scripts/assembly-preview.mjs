// Temporary loopback-only workspace. Never loads a pilot database or pilot logins.
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync,writeFileSync,unlinkSync,lstatSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

process.env.STUDIO_ASSEMBLY_PREVIEW='1';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=resolve(root,'data','1e9-trial','builds','assembly-2k');
const host='127.0.0.1',port=14891,origin='http://'+host+':'+port;
const folder=resolve(root,'data','assembly-2k-preview'),flag=resolve(folder,'stop');
const path=resolve(folder,'本次演示账号.txt');
const header='1F-2K 成套订单模拟库，仅限本次本机演示。服务停止后数据和账号失效。';
const info=()=>console.log('成套订单模拟库 '+origin+'/#/assembly\n岗位表 '+path);
const check=()=>fetch(origin+'/healthz',{signal:AbortSignal.timeout(1200),redirect:'error'})
  .then(r=>r.json()).catch(()=>null);
const running=await check();
if(running&&!running.assemblyPreview)throw Error('14891 已被其他服务占用');
for(const dir of [resolve(root,'data'),folder]){
  if(!existsSync(dir))mkdirSync(dir);
  const stat=lstatSync(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('请检查模拟库目录');
}
if(process.argv[2]==='stop'){
  if(!running)throw Error('未发现正在运行的成套订单模拟库');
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
  for(let i=0;i<180;i++){
    if((await check())?.assemblyPreview&&existsSync(path)){info();process.exit();}
    if(child.exitCode!=null)break;
    await wait(250);
  }
  throw Error('成套演示库启动失败，请在本机直接运行 node scripts/assembly-preview.mjs 检查');
}
if(!existsSync(resolve(base,'ready.json'))||!existsSync(resolve(base,'dist','index.html')))
  throw Error('未找到 1F-2K 候选构建。请在项目目录用 node scripts/pilot.mjs build assembly-2k 构建');
const {createApp}=await import('../data/1e9-trial/builds/assembly-2k/server/main.mjs');
const {openStore}=await import('../data/1e9-trial/builds/assembly-2k/server/store.mjs');
const {login,initTrial}=await import('../test/pilot-fixture.mjs');
const {enableAssembly,reviewed,sample,assign,link,opts,handle}=await import('../test/assembly-fixture.mjs');
const {INTERNAL,C3}=await import('../shared/assembly.js');
const db=openStore(':memory:',{installAssemblyTrial:true});
const app=createApp(db,resolve(base,'dist'));
const server=app.listen(0,host);
await once(server,'listening');
const url='http://'+host+':'+server.address().port;
const listenClose=async()=>{const done=once(server,'close');server.close();server.closeAllConnections();await done};
async function setup(){
  const {admin,creds}=await initTrial(url);
  await enableAssembly(admin,creds);
  const users={admin};
  for(const id of ['sales','a1Review','kitManager','kitEngineer','a1Design','tech','sheetPlan','kitCourier','shipKit'])
    users[id]=await login(url,id,creds[id]);
  const doc=await reviewed(users,sample(['GS-01 GS-02 GS-03 GS-04','GS-05 GS-06'],'模拟样单 · 同规格两行分批转序'));
  await assign(users,doc);
  const {kitEngineer,a1Design,tech,sheetPlan,kitCourier,shipKit}=users;
  const [source]=await opts(kitEngineer,INTERNAL);
  const batch=await kitEngineer.call('/records','POST',link(INTERNAL,source.ref,'GS-01 GS-02 GS-03'),201);
  await handle(a1Design,batch,'assign',{sheetOwner:'tech',sheetDesign:'yes'});
  await handle(tech,batch,'materials',{earlyPurchase:'no',nonstandard:'no'});
  await handle(kitEngineer,doc,'designed',{designConfirmed:'yes'});
  await kitEngineer.call('/records','POST',link(INTERNAL,source.ref,'GS-04'),201);
  for(const code of ['GS-01','GS-02']){
    const tr=await sheetPlan.call('/records','POST',link(C3,batch.id,code),201);
    await handle(kitCourier,tr,'send',{sent:'yes'});
    if(code==='GS-01')await handle(shipKit,tr,'receive',{received:'yes',deliveredAt:'2026-12-16T10:00'});
  }
  const {lines}=await admin.call('/assembly');
  assert.deepEqual(lines.flatMap(l=>l.units.map(v=>v.state)),['released','receiving','ready','processing','open','open']);
  const members=await admin.call('/members');
  const ids=['admin','sales','a1Review','kitManager','kitEngineer','kitBuyer','a1Design','tech','a1Buyer','a1Quality',
    'sheetPlan','kitCourier','shipKit','kitClerk','kitWire','kitInspect','kitStock','kitLead','shipPlanner',
    'shipDriver','shipLoad','shipWarehouse','shipFinance'];
  const rows=ids.map(id=>{
    assert.ok(creds[id],id);
    return [members.find(m=>m.id===id).name,id,creds[id]].join('\t');
  });
  db.exec('DELETE FROM member_sessions;DELETE FROM sessions;');
  return [header,'禁止录入真实数据。账号仅在此服务运行期间有效。\r\nGS-01 可投产，GS-02 待收货，GS-03 待申请转序，GS-04 待分配钣金技术员，GS-05 与 GS-06 待下内部单。','岗位\t账号\t临时密码',...rows,''].join('\r\n');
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
