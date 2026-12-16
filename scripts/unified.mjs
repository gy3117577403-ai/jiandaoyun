import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync,writeFileSync,unlinkSync,lstatSync,mkdirSync} from 'node:fs';


process.env.STUDIO_UNIFIED='1';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=resolve(root,'data','1e9-trial','builds','unified-1f3');
const host='127.0.0.1',port=14894,origin='http://'+host+':'+port;
const folder=resolve(root,'data','unified-1f3'),flag=resolve(folder,'stop');
const path=resolve(folder,'首次试测账号.txt');
const database=resolve(folder,'studio.sqlite');
const info=()=>console.log('订单试测站 '+origin+'/#/life\n岗位表 '+path);
const check=()=>fetch(origin+'/healthz',{signal:AbortSignal.timeout(1200),redirect:'error'})
  .then(r=>r.json()).catch(()=>null);
const running=await check();
if(running&&running.stage!=='1F-3')throw Error('14894 已被其他服务占用');
for(const dir of [resolve(root,'data'),folder]){
  if(!existsSync(dir))mkdirSync(dir);
  const stat=lstatSync(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('请检查试测库目录');
}
if(process.argv[2]==='stop'){
  if(!running)throw Error('未发现正在运行的订单试测站');
  writeFileSync(flag,'stop',{flag:'wx'});
  for(let i=0;i<40&&existsSync(flag);i++)await wait(250);
  if(existsSync(flag))throw Error('本机试测库尚未停止，请核对运行状态');
  console.log('已停止本机试测库');
  process.exit();
}
if(process.argv[2]==='backup'){
  const {backupTrial}=await import('./unified-backup.mjs');
  console.log('已生成校验副本',await backupTrial(database,folder));
  process.exit();
}
if(running){info();process.exit();}
if(existsSync(flag))throw Error('上次停止未完成，请检查试测库目录');
if(process.argv[2]==='start'){
  const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',fileURLToPath(import.meta.url),'serve'],
    {detached:true,cwd:root,stdio:'ignore',windowsHide:true});
  child.unref();
  for(let i=0;i<180;i++){
    if((await check())?.stage==='1F-3'){info();process.exit();}
    if(child.exitCode!=null)break;
    await wait(250);
  }
  throw Error('订单试测库启动失败，请在本机直接运行 node scripts/unified.mjs 检查');
}
if(!existsSync(resolve(base,'ready.json'))||!existsSync(resolve(base,'dist','index.html')))
  throw Error('未找到 1F-3 候选构建。请在项目目录用 node scripts/pilot.mjs build unified-1f3 构建');
const {createApp}=await import('../data/1e9-trial/builds/unified-1f3/server/main.mjs');
const {openSuite}=await import('../data/1e9-trial/builds/unified-1f3/server/suite.mjs');
if(!existsSync(database)&&existsSync(path))throw Error('检测到原账号表，请核对数据库路径');
const {db,passwords}=openSuite(database);
if(passwords){
  const rows=db.prepare("SELECT id,name,roles FROM members WHERE active=1 ORDER BY rowid").all();
  writeFileSync(path,'\ufeff1F-3 本机试测初始账号。仅管理员保管，分发个人账号后请修改初始密码。\r\n账号\t姓名\t岗位\t初始密码\r\n'+
    rows.filter(r=>passwords[r.id]).map(r=>[r.id,r.name,JSON.parse(r.roles).join('/'),passwords[r.id]].join('\t')).join('\r\n'),{flag:'wx',mode:0o600});
}
const server=createApp(db,resolve(base,'dist')).listen(port,host);
await once(server,'listening');
info();
const timer=setInterval(()=>{
  if(!existsSync(flag))return;
  clearInterval(timer);
  server.close(()=>{db.close();unlinkSync(flag)});
  server.closeAllConnections();
},250);
