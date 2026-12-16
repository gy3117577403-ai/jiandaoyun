import { createHash } from 'node:crypto';
import { reviewId } from '../shared/quote-control.js';
import { assignmentUsers } from '../shared/participants.js';
import { quoteCandidate } from '../shared/quote-directory.js';
import { findQuotes } from './quote-work.mjs';
import { grants } from './policy.mjs';
import { principal } from './accounts.mjs';
import { Problem, transaction, fail } from './store.mjs';
import { assertHandlers, changeRelay, routedQuote } from './quote-routing.mjs';
import { writeBatchHandover } from './record-actions.mjs';
import { operation, readOperations } from './quote-audit.mjs';
import { registerWorkExport } from './quote-work-export.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The holder is the existing relay if one was appointed. Choosing the original
// creator must never silently displace someone already taking care of the file.
function plan(db,user,{query,source,target},stamp) {
  const sources=new Map(), preview=new Map(), candidates=new Set(), checkedVersions=new Set();
  const {rows,canBatch}=findQuotes(db,user,query,stamp,(row,r,s,ctx)=>{
    if (r.phase!=='active' || r.node===reviewId || !routedQuote(r,s) || !s.flow.handoverField ||
        !ctx.controls.handover || !ctx.metadata('sysTask') || !ctx.metadata('sysCreator') ||
        !grants(user,'quote',s,'batchHandover',ctx.relation).length) return;
    const body=JSON.parse(r.body), prior=body[s.flow.handoverField] || '';
    const holder=prior || r.owner;
    sources.set(holder,(sources.get(holder)||0)+1);
    if (!checkedVersions.has(r.ver)) {
      const business=s.flow.nodes.find(n=>n.id==='business');
      for (const p of user.directory) if (p.active && quoteCandidate(s,business,p,null)) candidates.add(p.id);
      checkedVersions.add(r.ver);
    }
    if (!source || source!==holder || !target) return;
    const item={ id:r.id,rev:r.rev,number:row.number,project:row.project,node:row.node,
      owner:r.owner,prior,current:row.assigned };
    try {
      const result=changeRelay(r,s,user,body,target);
      if (result.changesCurrent) assertHandlers({...r,assigned:result.assigned},s,user);
      item.here=result.changesCurrent;
      item.after=assignmentUsers(result.assigned,user.directory);
      item.key=digest([user.id,source,target,item]);
    } catch(e) {
      if (!(e instanceof Problem)) throw e;
      item.blocked=e.message;
    }
    preview.set(r.id,item);
  });
  if (!canBatch) fail(403,'需要批量交接和办理交接权限');
  if (source && !sources.has(source)) fail(409,'交接范围已变化，请重新查询');
  if (target && (!source || target===source || !user.directory.some(p=>p.active && p.id===target)))
    fail(422,'请选择另一位在岗成员');
  return { total:rows.length, candidates:[...candidates], sources:[...sources].map(([id,count])=>({id,count})),
    rows:rows.flatMap(row=>preview.has(row.id) ? [preview.get(row.id)] : []) };
}

function commitBatch(db,actor,b,stamp) {
  const {source,target,items,requestId}=b, note=typeof b.note==='string' ? b.note.trim() : '';
  if (!Array.isArray(items) || !items.length || items.some(x=>typeof x?.id!=='string' || typeof x.key!=='string') ||
      new Set(items.map(x=>x.id)).size!==items.length || !source || !target || !note || note.length>300 ||
      typeof requestId!=='string' || !/^[\w-]{8,100}$/.test(requestId))
    fail(422,'请先预览，勾选要交接的单据并填写 1 至 300 字说明');
  return transaction(db,()=>{
    const user=principal(db,actor);
    const batch='b_'+digest([actor,requestId]).slice(0,24);
    const fingerprint=digest([source,target,note,items.map(x=>[x.id,x.key])]);
    const replay=db.prepare("SELECT detail FROM quote_operations WHERE id=? AND actor=? AND kind='batch'").get(batch,actor);
    if (replay) {
      if (JSON.parse(replay.detail).fingerprint!==fingerprint) fail(409,'交接标识已使用，请重新预览');
      return {batch,count:items.length,replayed:true};
    }
    const fresh=plan(db,user,b,stamp);
    const index=new Map(fresh.rows.map(r=>[r.id,r]));
    const checked=items.map(item=>{
      const row=index.get(item.id);
      if (!row || row.blocked || row.key!==item.key)
        fail(409,'单据、人员或权限已变化，本批未执行，请重新预览');
      return row;
    });
    for (const row of checked)
      writeBatchHandover(db,user,row.id,row.rev,target,note,stamp.toISOString(),batch);
    const name=id=>user.directory.find(p=>p.id===id)?.name || id;
    operation(db,user,stamp.toISOString(),'batch',{source:name(source),target:name(target),note,
      count:checked.length,here:checked.filter(x=>x.here).length,fingerprint},{id:batch,batch});
    return {batch,count:checked.length};
  });
}

export function registerQuoteOperations(app,db,admin,clock) {
  app.post('/api/quote-work/handover/preview',(req,res)=>
    res.json(plan(db,req.user,req.body || {},clock())));
  app.post('/api/quote-work/handover',(req,res)=>
    res.json(commitBatch(db,req.user.id,req.body || {},clock())));
  app.get('/api/quote-work/operations',admin,(req,res)=>res.json(readOperations(db,req.query)));
  registerWorkExport(app,db,clock);
}
