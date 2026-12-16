// Self-contained local trial. Never resolves a path to the day-to-day instance.
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,cpSync,unlinkSync,readdirSync,statSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {spawn,spawnSync} from 'node:child_process';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {periodicBackup,restoreCopy,snapshot,inspect} from '../server/recovery.mjs';
const here=fileURLToPath(import.meta.url), root=resolve(dirname(here),'..');
const base=join(root,'data','1e9-trial'), builds=join(base,'builds'), copies=join(base,'backups');
const port=14889, url='http://127.0.0.1:'+port;
const mode=process.argv[2]||'status', target=process.argv[3]||'';
const stateFile=join(base,'current.json'), lock=join(base,'running.json');
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const save=(p,obj)=>{const f=p+'-'+randomUUID();writeFileSync(f,JSON.stringify(obj,null,2),{flag:'wx'});renameSync(f,p);};
const safe=s=>{if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s))throw Error('无效的版本名');return s;};
const release=id=>join(builds,safe(id));
const pathFor=name=>join(base,safe(name)+'.sqlite');
const name=()=> 'trial-'+randomUUID().slice(0,12);
const modules=async id=>{
  const load=file=>import(pathToFileURL(join(release(id),'server',file+'.mjs')));
  if(!existsSync(join(release(id),'dist','index.html'))||!existsSync(join(release(id),'ready.json'))) throw Error('版本构建不完整');
  return { ...await load('main'), ...await load('store') };
};
function running(){
  if(!existsSync(lock))return null;
  const owner=read(lock);
  try{process.kill(owner.pid,0);return owner;}catch(e){if(e.code!=='ESRCH')throw e;}
  unlinkSync(lock);
  return null;
}
async function health(){
  const h=await fetch(url+'/healthz',{signal:AbortSignal.timeout(900)}).then(r=>r.json()).catch(()=>null);
  if(h&&(!h.pilot||!h.ready))throw Error('试用端口被其他服务占用');
  return h;
}
const current=()=>read(stateFile);
async function capture(){
  const s=current(), db=new DatabaseSync(pathFor(s.database),{readOnly:true});
  try{return await snapshot(db,copies,s.release);}finally{db.close();}
}
async function switchTo(restoring){
  if(running()||await health())throw Error('请先停止隔离站');
  const old=existsSync(stateFile)?current():null;
  const archive=old?await capture():null;
  const database=name(), path=pathFor(database);
  const point=restoring?target:archive?.id;
  const meta=point && await restoreCopy(copies,point,path);
  const id=restoring?meta.release:target;
  const {openStore}=await modules(id);
  const db=openStore(path);
  try{
    inspect(db);
    const next={release:id,database,previous:archive?.id||null,restoredFrom:point||null};
    save(stateFile,next);console.log(next);
  }finally{db.close();}
}
async function serve(){
  if(running()||await health())throw Error('隔离站正在运行');
  const s=current(), token=randomUUID();
  const {createApp,openStore}=await modules(s.release);
  if(!existsSync(pathFor(s.database)))throw Error('试用库丢失，请从备份恢复');
  writeFileSync(lock,JSON.stringify({pid:process.pid,token}),{flag:'wx'});
  const db=openStore(pathFor(s.database));
  inspect(db);
  const server=createApp(db,join(release(s.release),'dist')).listen(port,'127.0.0.1');
  await once(server,'listening');
  const backups=periodicBackup(db,copies,s.release,{report:m=>save(join(base,'backup-status.json'),m)});
  await backups.save();
  let exiting=false;
  async function stop(){
    if(exiting)return;
    exiting=true;clearInterval(timer);
    const closed=once(server,'close');server.close();server.closeAllConnections();await closed;
    await backups.stop();db.close();
    if(read(lock).token===token)unlinkSync(lock);
    const flag=join(base,'stop-'+token);
    if(existsSync(flag))unlinkSync(flag);
  }
  const timer=setInterval(()=>{if(existsSync(join(base,'stop-'+token)))stop();},500);
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
process.env.STUDIO_PILOT='1';
mkdirSync(builds,{recursive:true});
if(mode==='build'){
  const to=release(target);
  mkdirSync(to);
  const result=spawnSync(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'build','--outDir',join(to,'dist')],{cwd:root,stdio:'inherit',windowsHide:true});
  if(result.status)throw Error('试用版构建未通过');
  if(!existsSync(join(to,'dist','index.html')))throw Error('未找到构建后的页面');
  for(const part of ['server','shared'])cpSync(join(root,part),join(to,part),{recursive:true});
  save(join(to,'ready.json'),{built:new Date().toISOString()});
}else if(mode==='use'||mode==='restore') await switchTo(mode==='restore');
else if(mode==='backup')console.log(await capture());
else if(mode==='serve')await serve();
else if(mode==='start'){
  if(!await health()){
    const child=spawn(process.execPath,[here,'serve'],{detached:true,stdio:'ignore',windowsHide:true,cwd:root});
    child.unref();
    for(let i=0;i<60 && !await health();i++)await wait(250);
    if(!await health())throw Error('试用站启动失败，请检查当前构建和数据库');
  }
  console.log(url+'/#/quotes');
}else if(mode==='stop'){
  const run=running();
  if(run){
    writeFileSync(join(base,'stop-'+safe(run.token)),'stop');
    for(let i=0;i<60 && running();i++)await wait(250);
    if(running())throw Error('试用站停止中，请等待备份完成');
  }
}else if(mode==='status'){
  console.log({current:existsSync(stateFile)&&current(),health:await health(),builds:readdirSync(builds).filter(id=>statSync(join(builds,id)).isDirectory()),
    backups:existsSync(copies)?readdirSync(copies).filter(n=>n.endsWith('.json')):[]});
}else throw Error('可用命令 build / use / start / stop / status / backup / restore');
