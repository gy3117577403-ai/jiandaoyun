import {DatabaseSync,backup} from 'node:sqlite';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

export async function backupTrial(database,folder){
  const src=new DatabaseSync(database,{readOnly:true});
  const dest=resolve(folder,'backup-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,8)+'.sqlite');
  try{
    if(!src.prepare("SELECT 1 FROM studio_updates WHERE id='unified-1f3-blank'").get())throw Error('不是统一试测库');
    await backup(src,dest);
  }finally{src.close()}
  const db=new DatabaseSync(dest,{readOnly:true});
  try{
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
      throw Error('备份校验失败，请勿使用该副本');
    return dest;
  }finally{db.close()}
}
