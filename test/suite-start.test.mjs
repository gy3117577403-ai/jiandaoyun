import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {openSuite} from '../server/suite.mjs';
import {backupTrial} from '../scripts/unified-backup.mjs';
import {site} from './suite-fixture.mjs';
import {intent} from './pilot-fixture.mjs';
import {sample} from './assembly-fixture.mjs';

test('blank db, stop, recovery to a separate file and isolation',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'1f3-backup-')),p=join(dir,'test.sqlite');
 try{
  const {db,passwords}=openSuite(p);
  assert.ok(passwords.admin&&passwords.sales&&passwords.kitEngineer);
  assert.deepEqual(db.prepare('SELECT DISTINCT form FROM records').all().map(x=>x.form),['contractOptions']);
  db.prepare("UPDATE members SET name='验收' WHERE id='sales'").run();
  const b=await backupTrial(p,dir);
  db.close();
  const target=join(dir,'restore.sqlite');copyFileSync(b,target);
  for(const file of [p,target]){
    const reopened=openSuite(file);assert.equal(reopened.passwords,undefined);
    assert.equal(reopened.db.prepare("SELECT name FROM members WHERE id='sales'").get().name,'验收');
    reopened.db.close();
  }
  assert.throws(()=>openSuite(p,{sample:true}),/类型不匹配/);
 }finally{if(dirname(dir)===tmpdir())rmSync(dir,{recursive:true})}
});
test('blank catalog to A1/A2 and shared numbering',async t=>{
 const {u,db}=await site(t,[],false);
 const add=async(kind,values)=>(await u.admin.call('/quote-catalog','POST',{kind,values,enabled:true},201)).id;
 const buyer=await add('customers',{company:'验收客户',short:'测试',customerCode:'ABC',rep:'sales',contact:'联系人'});
 const supplier=await add('issuers',{company:'合同开具方',issuerCode:'JS',contractCode:'HT-X',issuerShort:'试测'});
 for(const [form,version] of [['a1-contract',5],['a2-assembly',1]]){
   const v={...sample(['A01']),buyer,supplier};
   if(version===5){delete v.orderItems[0].sheetPrice;delete v.orderItems[0].cabinetCodes}
   const d=await u.sales.call('/records','POST',{form,version,...intent(v)},201);
   const b=JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(d.id).body);
   assert.equal(b._labels.buyer,'验收客户');assert.match(b.contractNo,/^HT-X-/);
 }
 assert.equal(db.prepare('SELECT max(seq) n FROM monthly_serials').get().n,2);
});
