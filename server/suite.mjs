import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {openStore,transaction,version,formRow,now} from './store.mjs';
import {principal,directory,enableExamples,hash} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';
import {setupQuoteTrial} from './quote-trial.mjs';
import {addQuoteDetails} from '../shared/quote-details.js';
import {pilotSchema} from '../shared/quote-pilot.js';
import {defaultReview} from '../shared/quote-control.js';
import {defaultOrderRule} from '../shared/order-rule.js';
import {configureMaterials} from '../shared/materials.js';
import {installOperationsDesk} from './suite-db.mjs';

export function prepareSuite(db){
  const publish=(form,fn)=>{
    const row=formRow(db,form),s=fn(version(db,form,row.published));
    const stamp=now(),n=publishDefinition(db,form,s,directory(db),stamp);
    db.prepare('UPDATE forms SET draft=?,rev=rev+1,published=?,updated=? WHERE id=?').run(JSON.stringify(s),n,stamp,form);
  };
  transaction(db,()=>{
    if(formRow(db,'quote').published===2){
      publish('quote',addQuoteDetails);
      publish('quote',s=>{
        const q=pilotSchema(s,true);
        q.flow.amountRules={missingCost:'block',zeroCost:'reason',costNonnegative:true,offerRange:'positive',wonRange:'positive',lostDeal:'zero',requireLossReason:true};
        q.flow.dealReview={...defaultReview,enabled:true,inclusive:true,limit:'5'};
        return q;
      });
    }
    publish('a1-contract',s=>({...s,orderSync:defaultOrderRule()}));
    publish('a1-contract',configureMaterials);
    installOperationsDesk(db);
  });
}

// Bootstrap once, on an unused path. Refuse legacy or partially initialized databases.
export function openSuite(path,{sample=false}={}){
  const fresh=path===':memory:'||!existsSync(path);
  if(!fresh){
    const probe=new DatabaseSync(path,{readOnly:true});
    try{
      if(!probe.prepare("SELECT 1 FROM studio_updates WHERE id=?").get('unified-1f3-'+(sample?'sample':'blank')))
        throw Error('工作库类型不匹配，请检查路径。未尝试升级其他工作库。');
    }finally{probe.close()}
  }
  const db=openStore(path,{installInternalTrial:true,blankWorkspace:!sample});
  try{
    if(!fresh)return {db};
    const first=setupQuoteTrial(db,principal(db,'admin')).accounts;
    prepareSuite(db);
    const passwords=transaction(db,()=>{
      const password=randomBytes(18).toString('base64url');
      db.prepare("UPDATE members SET secret=? WHERE id='admin'").run(hash(password));
      db.prepare("UPDATE members SET active=0 WHERE id='a1Legacy'").run();
      const rows=[{id:'admin',password},...first,...enableExamples(db,directory(db))];
      db.prepare('INSERT INTO studio_updates VALUES(?,?)').run('unified-1f3-'+(sample?'sample':'blank'),now());
      return Object.fromEntries(rows.map(m=>[m.id,m.password]));
    });
    return {db,passwords};
  }catch(e){db.close();throw e}
}
