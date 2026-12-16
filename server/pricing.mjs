import { recordContext, version } from './store.mjs';
import { currentQuotation } from './quotation.mjs';

// Only return approved customer-facing prices within the caller's current download scope.
export function registerPricing(app,db) {
  app.get('/api/quote-prices',(req,res)=>{
    const query=String(req.query.q||'').trim().slice(0,100).toLowerCase();
    const product=String(req.query.product||'').trim().slice(0,100).toLowerCase();
    const customer=String(req.query.customer||'');
    const answers=[];
    for(const row of db.prepare(`SELECT r.* FROM records r JOIN quote_documents d ON d.record=r.id
      WHERE r.form='quote' AND d.revoked_rev IS NULL ORDER BY r.updated DESC,r.id`).iterate()) {
      const s=version(db,'quote',row.ver);
      const ctx=recordContext(row,s,req.user,{db});
      const q=currentQuotation(db,row,s,req.user,ctx);
      if(!q || ![q.customer,q.number,q.project].some(v=>v.toLowerCase().includes(query))) continue;
      const body=JSON.parse(row.body);
      if(customer && body.customer!==customer) continue;
      const lines=q.lines.filter(l=>[l.name,l.spec].some(v=>v.toLowerCase().includes(product)));
      if(product && !lines.length) continue;
      answers.push({id:row.id,number:q.number,edition:q.edition,date:q.date,customer:q.customer,
        issuer:q.issuer,project:q.project,total:q.total,lines,tax:q.terms?.basis,until:q.terms?.until});
      if(answers.length===30) break;
    }
    res.json(answers);
  });
}
