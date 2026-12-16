import { activeNode, access } from '../shared/model.js';
import { assignmentUsers, businessTime } from '../shared/participants.js';
import { reviewId } from '../shared/quote-control.js';
import { queues, phases, dueHours } from '../shared/quote-work.js';
import { recordContext, version, formRow, mayStart, fail, recordDeadline } from './store.mjs';
import { grants } from './policy.mjs';
import { isAdmin } from './accounts.mjs';
import { expiry } from '../shared/quote-pilot.js';
import { taskIssues } from './quote-routing.mjs';
import { arrival, isReturn } from '../shared/quote-trace.js';

const match = (value, pattern) => !pattern || String(value || '').normalize('NFKC')
  .toLowerCase().includes(pattern.normalize('NFKC').trim().toLowerCase());
const names = (people, ids) => Object.fromEntries(people.filter(p => ids.has(p.id))
  .map(p => [p.id,p.name + (people.some(o => o.id !== p.id && o.name === p.name) ? ' · ' + p.id : '')]));

function brief(db, row, s, u, clock) {
  const ctx = recordContext(row,s,u,{db});
  if (!ctx) return;
  const body = JSON.parse(row.body);
  const history = JSON.parse(row.history);
  const field = key => {
    const f = s.fields.find(f => f.id === key);
    return f && access(s,ctx.node,f) !== 'hide' ? body[key] : undefined;
  };
  const until = row.phase==='active' && ['track',reviewId].includes(row.node) && field('validDays')
    ? JSON.parse(db.prepare('SELECT snapshot FROM quote_documents WHERE record=? AND revoked_rev IS NULL').get(row.id)?.snapshot || '{}').terms?.until : null;
  const latest = arrival(history,row.node);
  const phase = ctx.metadata('sysPhase') || ctx.canAct ? row.phase : null;
  const task = ctx.metadata('sysTask') ? activeNode(s,row.node) : null;
  const assigned = task ? assignmentUsers(row.assigned,u.directory) : [];
  const returned = !!task && ['draft','active'].includes(phase) && isReturn(latest);
  const exception = taskIssues(row,s,u,ctx).length > 0;
  const deadline = phase === 'active' && task ? recordDeadline(row,s,ctx,body,history) : null;
  const remaining = deadline && (Date.parse(deadline) - clock);
  const urgency = !deadline ? '' : remaining <= 0 ? 'overdue' : remaining <= dueHours*3600000 ? 'soon' : '';
  const result = phase === 'done' && ['won','lost'].includes(field('result')) ? field('result') : '';
  const submitted = ctx.metadata('sysSubmitted') ? history.find(h => h.action === '提交')?.at : null;
  const group = ['all'];
  if (exception) group.push('exception');
  if (ctx.relation.own) group.push('mine');
  if (history.some(h => h.actor === u.id && h.action !== '保存')) group.push('processed');
  if (history.some(h => h.copies?.some(c => c.users.includes(u.id)))) group.push('copied');
  if (ctx.canAct && (phase === 'active' || returned)) group.push('todo');
  if (returned) group.push('returned');
  if (phase === 'active' && task) {
    if (['cost','business','track'].includes(task.id)) group.push(task.id);
    if (['review','approve'].includes(task.id)) group.push('review');
    if (task.id === reviewId) group.push('dealReview');
    if (urgency) group.push(urgency);
  }
  if (result) group.push(result);
  return { group, ctx, row:{
    ...(until && {until, expiry:expiry(until,businessTime(clock).slice(0,10))}),
    id:row.id, number:field('quoteNo'), project:field('project'),
    customer:field('customer') ? body._labels?.customer : undefined, rep:field('owner'), amount:field('offer'),
    status:result ? queues[result] : returned ? '退回待修改' : phases[phase],
    phase, node:task?.label, nodeId:task?.id, assigned, deadline, urgency, submitted,
    exception, canAct:ctx.canAct, updated:ctx.metadata('sysUpdated') ? row.updated : null,
  }};
}
const filterKeys = ['tab','page','picker','number','project','customer','rep','handler','phase','node','from','to','sort','timing','mineOnly'];
export function findQuotes(db,u,q,stamp,collect) {
    const schema = version(db,'quote',formRow(db,'quote').published);
    const canStart = mayStart(schema,u,'quote');
    if (!canStart && !grants(u,'quote',schema,'read').length) fail(403,'未授权报价工作台');
    if (!q || typeof q !== 'object' || Array.isArray(q) || Object.keys(q).some(k=>!filterKeys.includes(k)))
      fail(422,'无效的报价筛选条件');
    const tab = q.tab || 'all';
    if (!Object.hasOwn(queues,tab) || Object.values(q).some(v => typeof v !== 'string' || v.length > 200) ||
        (q.sort && !['deadline','updated'].includes(q.sort)) ||
        (q.timing && !['soon','overdue','none','timed'].includes(q.timing)) ||
        (q.from && q.to && q.from > q.to)) fail(422,'请检查分类和查询条件');
    const versions = new Map();
    const reps = new Set(), handlers = new Set(), rows = [];
    const counts = Object.fromEntries(Object.keys(queues).map(k => [k,0]));
    let mineOverdue = 0, mineSoon = 0;
    for (const r of db.prepare("SELECT * FROM records WHERE form='quote' ORDER BY updated DESC,id").iterate()) {
      if (!versions.has(r.ver)) versions.set(r.ver,version(db,'quote',r.ver));
      const item = brief(db,r,versions.get(r.ver),u,stamp.getTime());
      if (!item) continue;
      const { group, row } = item;
      if (row.canAct && row.urgency==='overdue') mineOverdue++;
      if (row.canAct && row.urgency==='soon') mineSoon++;
      if (row.rep) reps.add(row.rep);
      for (const id of row.assigned) handlers.add(id);
      const date = row.submitted && businessTime(row.submitted).slice(0,10);
      if (!match(row.number,q.number) || !match(row.project,q.project) || !match(row.customer,q.customer) ||
          (q.rep && row.rep !== q.rep) || (q.handler && !row.assigned.includes(q.handler)) ||
          (q.phase && q.phase !== row.phase) || (q.node && row.nodeId !== q.node) ||
          (q.mineOnly === '1' && !group.includes('todo')) ||
          (q.timing && (q.timing === 'timed' ? !row.deadline :
            q.timing === 'none' ? row.phase !== 'active' || !row.node || !!row.deadline : q.timing !== row.urgency)) ||
          (q.from && (!date || date < q.from)) || (q.to && (!date || date > q.to))) continue;
      for (const k of group) counts[k]++;
      if (group.includes(tab)) {
        rows.push(row);
        if (collect) collect(row,r,versions.get(r.ver),item.ctx);
      }
    }
    if (q.sort==='deadline' || (!q.sort && ['overdue','soon'].includes(tab)))
      rows.sort((a,b)=>a.deadline===b.deadline ? 0 : (a.deadline || '~') < (b.deadline || '~') ? -1 : 1);
    const allowed = action => grants(u,'quote',schema,action).length > 0;
    return { rows,counts,canStart,canBatch:allowed('batchHandover') && allowed('handover'),
      canExport:allowed('recordExport'),mineOverdue,mineSoon,
      reps:names(u.directory,reps), handlers:names(u.directory,handlers), stamp };
}
export function registerQuoteWork(app,db,clock) {
  app.get('/api/quote-work',(req,res) => {
    const q=req.query, {rows,...metadata}=findQuotes(db,req.user,q,clock());
    if (q.picker === '1' && isAdmin(req.user))
      return res.json({ rows:rows.map(({id,number,project}) => ({id,number,project})) });
    const limit = 20, pages = Math.max(1,Math.ceil(rows.length/limit));
    const page = Math.min(pages,Math.max(1,Math.trunc(Number(q.page)) || 1));
    res.json({ rows:rows.slice((page-1)*limit,page*limit), page, pages, total:rows.length, ...metadata });
  });
}
