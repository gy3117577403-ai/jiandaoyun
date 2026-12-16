import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {constants,copyFileSync,createReadStream,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

async function checksum(file) {
  const sum=createHash('sha256');
  for await (const block of createReadStream(file)) sum.update(block);
  return sum.digest('hex');
}
export function inspect(db) {
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get())
    throw Error('数据库一致性检查失败');
  const tables=['records','versions','quote_documents','quote_revisions','quote_contacts','members','files','file_parts'];
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='order_headers'").get())
    tables.push('order_headers','order_lines','order_runs','order_changes');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='design_batches'").get())
    tables.push('design_batches','design_lines');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_batches'").get())
    tables.push('production_batches','production_lines');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stock_receipts'").get())
    tables.push('stock_receipts','stock_holds','stock_entries');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shipping_docs'").get())
    tables.push('shipping_docs','shipping_numbers','shipping_holds','shipping_entries');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='kit_docs'").get())
    tables.push('kit_docs','kit_numbers','kit_cabinets','kit_events');
  return Object.fromEntries(tables.map(name=>[name,db.prepare('SELECT count(*) n FROM '+name).get().n]));
}
function checkFile(path,clean){
  const db=new DatabaseSync(path,{readOnly:!clean});
  try{
    if(clean){
      // Do not let a restored session authenticate with yesterday's cookie.
      db.exec('PRAGMA journal_mode=DELETE;BEGIN IMMEDIATE;DELETE FROM member_sessions;DELETE FROM sessions;COMMIT');
    }
    return inspect(db);
  }finally{db.close();}
}
export async function snapshot(db,folder,release) {
  mkdirSync(folder,{recursive:true});
  const id='b'+new Date().toISOString().replace(/[^0-9]/g,'')+'-'+randomUUID().slice(0,8);
  const path=join(folder,id+'.sqlite');
  await backup(db,path+'.partial',{rate:256});
  const counts=checkFile(path+'.partial',true);
  const sha256=await checksum(path+'.partial');
  renameSync(path+'.partial',path);
  const meta={id,release,counts,sha256,created:new Date().toISOString()};
  writeFileSync(path+'.json',JSON.stringify(meta,null,2),{flag:'wx'});
  return meta;
}
export async function restoreCopy(folder,id,target) {
  if(!/^b[0-9]{17}-[a-f0-9]{8}$/.test(id)) throw Error('无效备份编号');
  const file=join(folder,id+'.sqlite');
  const m=JSON.parse(readFileSync(file+'.json','utf8'));
  if(m.id!==id || await checksum(file)!==m.sha256) throw Error('备份校验失败');
  copyFileSync(file,target,constants.COPYFILE_EXCL);
  if(await checksum(target)!==m.sha256 || JSON.stringify(checkFile(target,false))!==JSON.stringify(m.counts)) throw Error('恢复文件核对失败');
  return m;
}
export function periodicBackup(db,folder,release,{interval=4*60*60*1000,report=()=>{}}={}) {
  let previous=-1,flight;
  async function save(force=false){
    if(flight) return flight;
    const changes=db.prepare('SELECT total_changes() n').get().n;
    if(!force && previous===changes) return;
    flight=snapshot(db,folder,release).then(meta=>{previous=changes;report(meta);return meta;}).finally(()=>{flight=null;});
    return flight;
  }
  const timer=setInterval(()=>save().catch(e=>report({error:e.message})),interval);
  timer.unref();
  return {save,stop:async()=>{clearInterval(timer);await flight;await save();}};
}
