import { access, activeNode } from '../shared/model.js';
import { assignmentUsers } from '../shared/participants.js';
import { quoteSchema, quoteCandidate } from '../shared/quote-directory.js';
import { reviewId } from '../shared/quote-control.js';
import { arrival, isReturn, routingActions, traceEnabled } from '../shared/quote-trace.js';
import { recordContext, assignee, fail, Problem } from './store.mjs';

export const routedQuote = (row,s) => row?.form === 'quote' && quoteSchema(s) && s.flow.enabled && !s.flow.parallel;
const relayNodes = s => s.flow.nodes.filter(n => n.kind === 'stage' &&
  (n.assign?.mode === 'field' ? n.assign.value === s.flow.handoverField :
    n.assign?.targets?.some(t => t.mode === 'field' && t.value === s.flow.handoverField)));
const userIds = (value,u) => assignmentUsers(value,u.directory);
const name = (id,u) => u.directory.find(p => p.id === id)?.name || id;

// A real task and the member picker share the same authorization checks.
// All actors use the same current directory and published policies as the requester.
function issueFor(row,s,u,node,p) {
  if (!p?.active) return '成员已停用或不存在';
  if (!quoteCandidate(s,node,p,row.owner)) return '岗位与节点不符';
  const actor = {...p,directory:u.directory,policies:u.policies};
  const test = { ...row, assigned:'user:'+p.id, node:node.id, phase:node.kind === 'start' ? 'draft' : 'active' };
  const ctx = recordContext(test,s,actor);
  if (ctx?.taskBlock) return ctx.taskBlock;
  if (!ctx?.canAct || !ctx.metadata('sysTask')) return '没有此单的办理权或任务查看权';
  if (node.kind === 'start' && s.fields.some(f => f.required && access(s,node,f) === 'edit' && access(s,ctx.node,f) !== 'edit'))
    return '没有必填字段的编辑权';
  return '';
}

function invalidHandlers(row,s,u) {
  const node = activeNode(s,row.node);
  if (!node) return ['找不到当前节点'];
  const ids = userIds(row.assigned,u);
  if (!ids.length) return ['当前节点没有可用的办理人'];
  return ids.flatMap(id => {
    const error = issueFor(row,s,u,node,u.directory.find(p => p.id === id));
    return error ? [name(id,u) + ' · ' + error] : [];
  });
}
export function assertHandlers(row,s,u) {
  const issues = invalidHandlers(row,s,u);
  if (issues.length) fail(422,'节点「' + activeNode(s,row.node)?.label + '」停止流转，' + issues.join('、'));
}
export function taskIssues(row,s,u,ctx) {
  if (!routedQuote(row,s) || row.phase !== 'active' || !ctx.metadata('sysTask') ||
      !(ctx.canManage || ctx.relation.assigned || ctx.relation.own)) return [];
  return invalidHandlers(row,s,u);
}

function relayIssue(row,s,u,target) {
  const nodes = relayNodes(s);
  if (!nodes.length) return '此流程没有使用交接字段的办理节点';
  if (row.owner === target) return '交接人不能与发起人相同';
  const candidate = u.directory.find(p => p.id === target);
  for (const node of nodes) {
    const error = issueFor(row,s,u,node,candidate);
    if (error) return '「' + node.label + '」' + error;
  }
  return '';
}
export function changeRelay(row,s,u,data,target) {
  const key = s.flow.handoverField;
  const prior = data[key] || '';
  if (prior === target) fail(422,prior ? '该成员已是交接人' : '尚未指定交接人');
  if (target !== '') {
    const error = relayIssue(row,s,u,target);
    if (error) fail(422,error);
  } else if (!u.directory.some(p => p.active && p.id === row.owner)) {
    fail(422,'发起人不可用，请更换交接人');
  }
  const values = { ...data,[key]:target };
  const nodes = relayNodes(s);
  if (!nodes.length) fail(422,'此流程未使用交接人');
  if (!target) {
    for (const node of nodes) {
      const assignment = assignee(node,row.owner,values,u.directory);
      assertHandlers({...row,node:node.id,assigned:assignment},s,u);
    }
  }
  const current = nodes.find(n => n.id === row.node);
  return { data:values, assigned:current ? assignee(current,row.owner,values,u.directory) : row.assigned,
    changesCurrent:!!current };
}

export function resumeAssignment(row,s,u,body,history) {
  const prior = history.findLast(h => h.action === '结束流程')?.route?.previous;
  if (prior) return prior;
  return assignee(activeNode(s,row.node),row.owner,body,u.directory);
}

export function replacementAllowed(row,s,u,target) {
  const ids = userIds(row.assigned,u);
  return !ids.includes(target) || (ids.length > 1 && invalidHandlers(row,s,u).length > 0);
}

export function quoteRouting(row,s,u,ctx,body,history) {
  if (!routedQuote(row,s)) return null;
  const canTrace = traceEnabled(s) && ctx.metadata('sysHistory') && ctx.metadata('sysTask');
  if (!ctx.metadata('sysTask')) return { canTrace:false };
  const node = activeNode(s,row.node);
  const active = row.phase === 'active' && row.node !== reviewId;
  const current = userIds(row.assigned,u);
  const entered = arrival(history,row.node);
  const routing = { canTrace, current, issues:taskIssues(row,s,u,ctx),
    ...(canTrace && { arrived:entered?.at, returned:isReturn(entered) }),
    ...(ctx.canManage && { manager:true }) };
  if (active && ctx.controls.handover && s.flow.handoverField) {
    const nodes = relayNodes(s), prior = body[s.flow.handoverField] || '';
    const here = nodes.some(n => n.id === row.node);
    const options = [];
    for (const id of [...u.directory.filter(p => p.active).map(p=>p.id),...(prior ? [''] : [])]) {
      if (prior === id || id === row.owner) continue;
      try {
        const result = changeRelay(row,s,u,body,id);
        if (here) assertHandlers({...row,assigned:result.assigned},s,u);
        options.push({ id, next:userIds(result.assigned,u) });
      } catch(e) { if (!(e instanceof Problem)) throw e; }
    }
    routing.relay = { prior, here, nodes:nodes.map(n => n.label), options };
  }
  if (row.phase === 'stopped' && ctx.controls.reactivate) {
    try {
      const value = resumeAssignment(row,s,u,body,history);
      routing.resume = userIds(value,u);
      routing.issues = invalidHandlers({...row,assigned:value},s,u);
    } catch(e) {
      if (!(e instanceof Problem)) throw e;
      routing.resume = [];
      routing.issues = [e.message];
    }
  }
  if ((active && (ctx.controls.reassign || (ctx.canAct && node?.actions?.transfer))) ||
      (routing.resume && ctx.controls.reassign && node?.kind === 'stage')) {
    routing.eligible = u.directory.filter(p => p.active && replacementAllowed(row,s,u,p.id) &&
      !issueFor(row,s,u,node,p)).map(p => p.id);
  }
  return routing;
}

export function snapshotRoute({ action, reason, before, after, user, copies, priorRelay, relay, rev }) {
  if (reason != null && (!routingActions.includes(action) || typeof reason !== 'string' || reason.length > 300))
    fail(422,'操作说明仅供流程调整使用，最多 300 字');
  const from = before ? userIds(before,user) : [], to = userIds(after,user);
  const users = new Set([user.id,...from,...to,...copies.flatMap(c => c.users)]);
  if (action === 'handover') for (const id of [priorRelay,relay]) if (id) users.add(id);
  return { rev, kind:action, from, to, copyNodes:copies.map(c => c.node),
    ...(copies.length && { copyGroups:copies }),
    names:Object.fromEntries([...users].map(id => [id,name(id,user)])),
    ...(action === 'terminate' && { previous:before }),
    ...(action === 'handover' && { priorRelay:priorRelay || '', relay:relay || '' }),
    ...(reason?.trim() && { note:reason.trim() }) };
}
