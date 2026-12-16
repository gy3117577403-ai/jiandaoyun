// Temporary loopback-only workspace. Never loads a pilot database or pilot logins.
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync,writeFileSync,unlinkSync,lstatSync,mkdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

process.env.STUDIO_INTERNAL_PREVIEW='1';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=resolve(root,'data','1e9-trial','builds','internal-2l');
const host='127.0.0.1',port=14892,origin='http://'+host+':'+port;
const folder=resolve(root,'data','internal-2l-preview'),flag=resolve(folder,'stop');
const path=resolve(folder,'本次演示账号.txt');
const header='1F-2L 内部钣金模拟库，仅限本次本机演示。服务停止后数据和账号失效。';
const info=()=>console.log('内部钣金模拟库 '+origin+'/#/assembly/units\n岗位表 '+path);
const check=()=>fetch(origin+'/healthz',{signal:AbortSignal.timeout(1200),redirect:'error'})
  .then(r=>r.json()).catch(()=>null);
const running=await check();
if(running&&!running.internalPreview)throw Error('14892 已被其他服务占用');
for(const dir of [resolve(root,'data'),folder]){
  if(!existsSync(dir))mkdirSync(dir);
  const stat=lstatSync(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('请检查模拟库目录');
}
if(process.argv[2]==='stop'){
  if(!running)throw Error('未发现正在运行的内部钣金模拟库');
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
    if((await check())?.internalPreview&&existsSync(path)){info();process.exit();}
    if(child.exitCode!=null)break;
    await wait(250);
  }
  throw Error('内部钣金演示库启动失败，请在本机直接运行 node scripts/internal-preview.mjs 检查');
}
if(!existsSync(resolve(base,'ready.json'))||!existsSync(resolve(base,'dist','index.html')))
  throw Error('未找到 1F-2L 候选构建。请在项目目录用 node scripts/pilot.mjs build internal-2l 构建');
const {createApp}=await import('../data/1e9-trial/builds/internal-2l/server/main.mjs');
const {openStore}=await import('../data/1e9-trial/builds/internal-2l/server/store.mjs');
const {login,initTrial}=await import('../test/pilot-fixture.mjs');
const {enableAssembly,reviewed,sample,assign,link,opts,handle}=await import('../test/assembly-fixture.mjs');
const {crew,enableStock,finalize,dispatch,pack,stockOptions,apply,check:receiveStock}=await import('../test/internal-fixture.mjs');
const {finishDesign}=await import('../test/production-fixture.mjs');
const {INTERNAL,C3}=await import('../shared/assembly.js');
const db=openStore(':memory:',{installInternalTrial:true});
const app=createApp(db,resolve(base,'dist'));
const server=app.listen(0,host);
await once(server,'listening');
const url='http://'+host+':'+server.address().port;
const listenClose=async()=>{const done=once(server,'close');server.close();server.closeAllConnections();await done};
async function setup(){
  const {admin,creds}=await initTrial(url);
  await enableAssembly(admin,creds);
  await enableStock(admin,creds);
  const users={admin};
  for(const id of ['sales','a1Review','kitManager','kitEngineer','a1Design','tech','sheetPlan','kitCourier','shipKit',...crew])
    users[id]=await login(url,id,creds[id]);
  const doc=await reviewed(users,sample(['GS-01 GS-02 GS-03 GS-04 GS-05 GS-06','GS-07 GS-08 GS-09'],'模拟样单 · 内部钣金逐柜生产与转序'));
  await assign(users,doc);
  const {kitEngineer,tech,sheetPlan,kitCourier,shipKit}=users;
  const [source,other]=await opts(kitEngineer,INTERNAL);
  const makeOrder=async(row,codes,design='yes')=>{
    const doc=await kitEngineer.call('/records','POST',link(INTERNAL,row.ref,codes),201);
    await finalize(users,doc,design);
    return doc;
  };
  const batch=await makeOrder(source,source.codes.join(' '));
  await finishDesign(tech,batch.id);
  await handle(kitEngineer,doc,'designed',{designConfirmed:'yes'});
  const complete=await dispatch(users,batch,['GS-01','GS-02','GS-03'],'both');
  await pack(users,complete,['installCut','weldCut','weldBend','weld','installBend','spray','assembly','inspect','pack']);
  const [option]=await stockOptions(users);
  const receipt=await apply(users,[[option,option.unitCodes]]);
  await receiveStock(users,receipt);
  await pack(users,await dispatch(users,batch,['GS-04']));
  await dispatch(users,batch,['GS-05'],'both');
  await makeOrder(other,'GS-07');
  await makeOrder(other,'GS-08','no');
  for(const code of ['GS-01','GS-02']){
    const tr=await sheetPlan.call('/records','POST',link(C3,batch.id,code),201);
    await handle(kitCourier,tr,'send',{sent:'yes'});
    if(code==='GS-01')await handle(shipKit,tr,'receive',{received:'yes',deliveredAt:'2026-12-16T10:00'});
  }
  const {lines}=await admin.call('/assembly');
  assert.deepEqual(lines.flatMap(l=>l.units.map(v=>v.state)),['released','receiving','ready','sheetPacked','sheetWorking','sheetPlanning','sheetDesign','sheetPlanning','open']);
  const inventory=await users.stockClerk.call('/stock');
  assert.deepEqual(inventory.units.map(x=>[x.code,x.state]).sort(),[
    ['GS-01','已转收'],['GS-02','转序锁定'],['GS-03','在库可转序'],['GS-04','待申请入库']]);
  assert.equal(db.prepare('SELECT count(*) n FROM writeback_links').get().n,0);
  const members=await admin.call('/members');
  const ids=['admin','sales','a1Review','kitManager','kitEngineer','kitBuyer','a1Design','tech','a1Buyer','a1Quality',
    'sheetPlan','kitCourier','shipKit','kitClerk','kitWire','kitInspect','kitStock','kitLead','shipPlanner',
    'shipDriver','shipLoad','shipWarehouse','shipFinance'];
  const rows=[...new Set([...ids,...crew])].map(id=>{
    assert.ok(creds[id],id);
    return [members.find(m=>m.id===id).name,id,creds[id]].join('\t');
  });
  db.exec('DELETE FROM member_sessions;DELETE FROM sessions;');
  return [header,'禁止录入真实数据。账号仅在此服务运行期间有效。\r\nGS-01 成套可投产，GS-02 C3 待收货，GS-03 可申请转序。\r\nGS-04 已包装待入库，GS-05 车间双路下料，GS-06 可排产。\r\nGS-07 待钣金设计确认，GS-08 免设计可排产，GS-09 待下内部单。','岗位\t账号\t临时密码',...rows,''].join('\r\n');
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
