import { createHash } from 'node:crypto';
import { access, activeNode, defaultValues, nextTransition } from '../shared/model.js';
import { assignmentUsers } from '../shared/participants.js';
import { grants } from './policy.mjs';
import {amendStock} from './stock-actions.mjs';
import {STOCK} from '../shared/stock.js';
import { copyRecipients, scheduleTask, canWithdraw, backOptions } from './tasks.mjs';
import { recordContent, recordedChanges } from './record-content.mjs';
import { updateQuotation } from './quotation.mjs';
import { checkReviewAction, reopenQuote, requestReview, resolveReview } from './deal-review.mjs';
import { archiveOffer } from './quote-log.mjs';
import { reviewId } from '../shared/quote-control.js';
import { parallelFlow } from './parallel-tasks.mjs';
import {DESIGN} from '../shared/design-confirm.js';
import {prepareDesign,commitDesign} from './design-actions.mjs';
import { reportOrderFailure } from './order-ledger.mjs';
import {assemblyForms} from '../shared/assembly.js';
import {kitForms} from '../shared/kit.js';
import { writeParallel } from './parallel-actions.mjs';
import { applyRelatedWriteback } from './writeback.mjs';
import {
  transaction,
  formRow,
  version,
  now,
  fail,
  newKey,
  recordContext,
  startNode,
  entryNode,
  mayStart,
  getRecord,
  present,
  assignee,
} from './store.mjs';
import { principal } from './accounts.mjs';
import { routedQuote, snapshotRoute, assertHandlers, changeRelay, resumeAssignment, replacementAllowed } from './quote-routing.mjs';
import { arrival, routingActions } from '../shared/quote-trace.js';
import { operation } from './quote-audit.mjs';
const labels = {
  acceptDeal: '同意成交',
  returnDeal: '退回成交',
  save: '保存',
  submit: '提交',
  back: '手动回退',
  transfer: '转交',
  withdraw: '撤回',
  terminate: '结束流程',
  reactivate: '激活流程',
  handover: '指定交接人',
  reassign: '调整办理人',
};
function ensureMember(id, members) {
  if (!members.some((p) => p.id === id && p.active)) fail(422, '请选择有效成员');
  return id;
}
function receipt(db, row, user, taskId) {
  if (recordContext(row, version(db, row.form, row.ver), user, { db })) return present(db, row, user, taskId);
  return { receiptOnly: true };
}
export function writeRecord(db, u, id, b, stamp = now()) {
  try {return transaction(db, () => writeInTransaction(db,u,id,b,stamp));}
  catch(error){reportOrderFailure(db,error);throw error;}
}
export function writeBatchHandover(db,u,id,rev,target,routeNote,stamp,batch) {
  if (db.isTransaction === false || !batch) throw Error('批量交接需要事务');
  return writeInTransaction(db,u,id,{rev,action:'handover',target,routeNote,requestId:newKey('relay')},stamp,batch);
}
function writeInTransaction(db,u,id,b,stamp,batch) {
    u = principal(db, u.id);
    const people = u.directory;
    const token = b.requestId;
    if (typeof token !== 'string' || token.length < 8 || token.length > 120)
      fail(400, '提交标识无效');
    const scope = id ? id + (typeof b.task === 'string' ? '/' + b.task : '') : 'new:' + b.form,
      replay = db.prepare('SELECT * FROM requests WHERE actor=? AND token=?').get(u.id, token);
    const fingerprint=()=>createHash('sha256').update(JSON.stringify(b)).digest('hex');
    if (replay) {
      const used=db.prepare('SELECT digest FROM quote_request_digest WHERE actor=? AND token=?').get(u.id,token);
      if(used && used.digest!==fingerprint()) fail(409,'本次重试与已保存的内容不同，请重新打开'+(({quote:'报价','sheet-design':'设计确认单','sheet-production':'生产计划','sheet-stock':'入库单','sheet-shipping':'发货单'})[getRecord(db,replay.record).form]||'合同'));
      if (replay.scope !== scope) fail(409, '提交标识已用于其他请求');
      return receipt(db, getRecord(db, replay.record), u);
    }
    const action = b.action;
    if (!Object.hasOwn(labels, action)) fail(400, '无效的办理操作');
    const row = id ? getRecord(db, id) : null,
      form = row?.form || b.form,
      f = formRow(db, form);
    const ver = row?.ver || f.published,
      s = version(db, form, ver),
      owner = row?.owner || u.id,
      record = row?.id || newKey('rec');
    if(row&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_closed'").get()&&db.prepare("SELECT 1 FROM suite_closed WHERE source=?").get(record))fail(409,'已结案合同已冻结');
    if (!row && (b.version !== ver || !['save', 'submit'].includes(action)))
      fail(409, '请重新打开已发布的填报入口');
    if (!row && !mayStart(s, u, form)) fail(403, '当前角色不能发起此流程');
    if (['acceptDeal','returnDeal'].includes(action) &&
        (form !== 'quote' || !s.flow.dealReview?.enabled || row?.node !== reviewId || parallelFlow(s)))
      fail(403, '当前单据没有待办理的成交价复批');
    if (parallelFlow(s)) {
      const write=form===STOCK&&row&&b.stockAmend===true?amendStock:writeParallel;
      const current = write(db, { user: u, row, body: b, form, ver, schema: s, owner, record, stamp, label: labels[action] });
      db.prepare('INSERT INTO requests VALUES(?,?,?,?)').run(u.id, token, scope, record);
      if(form==='a1-contract'||form==='sheet-production'||form==='sheet-stock'||form==='sheet-shipping'||assemblyForms.includes(form)||kitForms.includes(form))db.prepare('INSERT INTO quote_request_digest VALUES(?,?,?)').run(u.id,token,fingerprint());
      return receipt(db, getRecord(db, record), u, current);
    }
    const start = startNode(s),
      node = row ? (s.flow.enabled ? activeNode(s, row.node) : null) : start,
      ctx = row ? recordContext(row, s, u) : { canAct: true, node: entryNode(s, u, form) };
    const quote = routedQuote({ form },s);
    const history = row ? JSON.parse(row.history) : [],
      previous = row ? JSON.parse(row.body) : defaultValues(s.fields, { actor: u.id, stamp });
    const manage = !!ctx?.controls?.[action];
    const administrative =
      action === 'withdraw'
        ? canWithdraw(row, s, u) && grants(u, form, s, 'handle', ctx?.relation).length > 0
        : action === 'reactivate'
          ? manage && row?.phase === 'stopped'
          : ['handover', 'reassign'].includes(action)
            ? manage && row?.phase === 'active'
            : action === 'terminate'
              ? manage && row?.phase === 'active'
              : false;
    if (!ctx || (!ctx.canAct && !administrative)) fail(403, '当前单据未分配给你，或此操作不可用');
    if (row && b.rev !== row.rev) fail(409, '记录已经更新，请重新打开');
    if (quote && ['reassign','handover','reactivate'].includes(action) && !ctx.metadata('sysTask'))
      fail(403,'无权管理当前任务');
    checkReviewAction(node, action, b, u, row);
    if (
      (action === 'withdraw' &&
        !(canWithdraw(row, s, u) && grants(u, form, s, 'handle', ctx?.relation).length > 0)) ||
      (action === 'reactivate' && !administrative) ||
      (['handover', 'reassign'].includes(action) && !administrative)
    )
      fail(403, '当前状态不允许此操作');
    if (action === 'terminate' && !administrative && !node?.actions?.terminate)
      fail(403, '当前节点不允许结束流程');
    if (action === 'transfer' && !node?.actions?.transfer) fail(403, '当前节点不允许转交');
    if (action === 'back' && !backOptions(node, s, history).includes(b.target))
      fail(422, '当前节点没有这个回退目标');
    if (
      b.comment &&
      (!node?.actions?.comment || typeof b.comment !== 'string' || b.comment.length > 4000)
    )
      fail(422, '操作意见不可用或超过4000字');
    if (b.print && (!node?.actions?.print || action !== 'submit'))
      fail(403, '当前节点未启用提交并打印');
    const regular = ['save', 'submit', 'back', 'transfer'].includes(action),
      rev = (row?.rev || 0) + 1;
    if (!regular && (Object.keys(b.values || {}).length || b.tickets))
      fail(403, '此操作不能同时修改表单字段');
    const args={form,ver,schema:s,node,permissionNode:ctx.node,record,user:u,body:b,
      previous,stamp,phase:row?.phase,submitted:history.some(h=>h.action==='提交')};
    const design=form===DESIGN?prepareDesign(db,args):null;
    let data=design?design.data:regular?recordContent(db,args):previous;
    let to = node,
      phase = row?.phase || 'draft',
      assigned = row ? row.assigned : 'user:' + u.id,
      decision = '',
      entered = false,
      departed = false;
    if (form === 'quote' && node?.id === reviewId) {
      ({ to, data } = resolveReview(db, { row, schema: s, ctx, data, user: u, stamp, action, comment: b.comment }));
      assigned = assignee(to, owner, data, people);
      phase = to.kind === 'end' ? 'done' : 'active';
      entered = departed = true;
    } else if (action === 'submit' && s.flow.enabled) {
      let edge;
      try {
        ({ node: to, edge } = nextTransition(s, node.id, data));
      } catch (e) {
        fail(422, e.message);
      }
      if (edge.when) {
        const field = s.fields.find((x) => x.id === edge.when.field);
        decision =
          field?.options?.find((o) => o.id === data[field.id])?.label ||
          String(data[edge.when.field] ?? '');
      }
      const review = row && node.id === 'track' && to.kind === 'end' &&
        requestReview(db, { row, schema: s, data, user: u, stamp, reason: b.dealReason, rev });
      if (review) {
        ({ to, data, assigned } = review);
        decision = '转成交价复批';
      } else {
        assigned = assignee(to, owner, data, people);
      }
      phase = to.kind === 'end' ? 'done' : 'active';
      entered = true;
      departed = true;
    } else if (action === 'submit') {
      phase = 'stored';
      assigned = null;
    } else if (action === 'withdraw' || action === 'back') {
      to = action === 'withdraw' ? start : activeNode(s, b.target);
      assigned = assignee(to, owner, data, people);
      phase = to.kind === 'start' ? 'draft' : 'active';
      entered = true;
      departed = true;
    } else if (action === 'transfer' || action === 'reassign') {
      const target = ensureMember(b.target, people);
      const candidate = principal(db, target);
      if (!recordContext({ ...row, assigned: 'user:' + target }, s, candidate)?.canAct)
        fail(422, '该成员没有此单的办理权限');
      if (quote ? !replacementAllowed(row,s,u,target) : assignmentUsers(assigned, people).includes(target))
        fail(422, '请选择其他办理人');
      assigned = 'user:' + target;
      departed = true;
      entered = true;
      decision = people.find((p) => p.id === target).name;
    } else if (action === 'terminate') {
      phase = 'stopped';
      assigned = null;
      departed = true;
    } else if (action === 'reactivate') {
      phase = node.kind === 'start' ? 'draft' : 'active';
      if (quote && b.target) {
        if (!ctx.controls.reassign || node.kind !== 'stage') fail(403,'无权在激活时调整办理人');
        assigned = 'user:' + ensureMember(b.target,people);
      } else assigned = quote ? resumeAssignment(row,s,u,data,history) : assignee(node, owner, data, people);
      entered = true;
    } else if (action === 'handover') {
      const relay = s.flow.handoverField;
      if (!relay || !s.fields.some((f) => f.id === relay && f.type === 'member'))
        fail(422, '本表未配置交接字段');
      if (quote) {
        const changed = changeRelay(row,s,u,data,b.target);
        data = changed.data;
        assigned = changed.assigned;
        entered = departed = changed.changesCurrent && assigned !== row.assigned;
      } else {
        data = { ...data, [relay]: ensureMember(b.target, people) };
        if (node.assign.targets?.some((t) => t.mode === 'field' && t.value === relay)) {
          assigned = assignee(node, owner, data, people);
          entered = departed = true;
        }
      }
      decision = b.target ? people.find(p => p.id === b.target).name : '取消交接';
    }
    const staffing = quote && entered && ['handover','reassign','transfer'].includes(action);
    const arrivedAt = staffing ? arrival(history,node.id)?.at || row.updated : stamp;
    const copies =
      action === 'submit' && s.flow.enabled
        ? copyRecipients(s, node, to, owner, data, people)
        : entered && to && !staffing
          ? copyRecipients(s, null, to, owner, data, people)
          : [];
    const changes = recordedChanges(s, previous, data);
    if (quote && action === 'back' && node.id === 'track') data = reopenQuote(s, data, changes);
    if (
      entered &&
      to &&
      to.id !== node?.id &&
      to.reselectOnReturn !== false &&
      history.some((h) => h.from === to.id && ['提交', '手动回退'].includes(h.action))
    ) {
      for (const edge of s.flow.edges.filter((e) => e.from === to.id && e.when && !e.disabled)) {
        const field = s.fields.find((f) => f.id === edge.when.field);
        if (field && ['radio', 'select'].includes(field.type) && access(s, to, field) === 'edit')
          delete data[field.id];
      }
    }
    const returnTo = (action === 'withdraw' || action === 'back') && {
      pathIndex: to.id === start.id ? -1 : history.findLastIndex((entry) => entry.to === to.id && entry.entered),
    };
    history.push({
      actor: u.id,
      at: stamp,
      action: labels[action],
      from: node?.id || null,
      fromLabel: node?.label || '填报',
      to: to?.id || null,
      toLabel: to?.label || null,
      decision,
      ...(quote && { route:snapshotRoute({ action, reason:b.routeNote, user:u, rev,
        before:row?.assigned, after:assigned, priorRelay:previous[s.flow.handoverField],
        relay:data[s.flow.handoverField], copies }) }),
      ...(entered ? { entered: true } : {}),
      ...(copies.length ? { copies } : {}),
      ...(b.comment ? { comment: b.comment.trim() } : {}),
      ...(changes.length ? { changes } : {}),
      ...(b.print ? { print: true } : {}),
    });
    if (quote && entered && assigned && to.kind !== 'end') {
      const next = { id:record,form,ver,owner,phase,node:to.id,assigned,history:JSON.stringify(history) };
      assertHandlers(next,s,u);
    }
    if (row)
      db.prepare(
        'UPDATE records SET node=?,assigned=?,phase=?,body=?,history=?,rev=?,updated=? WHERE id=?',
      ).run(
        to?.id || null,
        assigned,
        phase,
        JSON.stringify(data),
        JSON.stringify(history),
        rev,
        stamp,
        record,
      );
    else
      db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
        record,
        form,
        ver,
        owner,
        to?.id || null,
        assigned,
        phase,
        JSON.stringify(data),
        JSON.stringify(history),
        rev,
        stamp,
      );
    if(design)commitDesign(db,design,u,stamp);
    updateQuotation(db, {
      form, schema: s, record, action, node: node?.id, to: to?.id, phase, rev, data, stamp,
    });
    archiveOffer(db, { form, schema: s, record, action, node: node?.id, to: to?.id, rev, data, stamp, user: u });
    applyRelatedWriteback(db, {
      action, schema: s, form, ver, record, rev, user: u, owner, data, stamp,
      node: node?.id, pathIndex: history.length - 1, finished: phase === 'done', returnTo,
    });
    if (s.flow.enabled)
      scheduleTask(db, {
        record,
        rev,
        schema: s,
        node: to,
        assignment: assigned,
        arrivedAt,
        owner,
        values: data,
        stamp,
        copies,
        members: people,
        entered,
        departed,
      });
    db.prepare('INSERT INTO requests VALUES(?,?,?,?)').run(u.id, token, scope, record);
    if(form===DESIGN||quote && s.fields.some(f=>f.id==='competitorPrice'))
      db.prepare('INSERT INTO quote_request_digest VALUES(?,?,?)').run(u.id,token,fingerprint());
    if (quote && routingActions.includes(action)) {
      const {route,fromLabel,toLabel}=history.at(-1);
      const list=ids=>ids.map(id => route.names[id] || id);
      operation(db,u,stamp,action==='handover' && !route.relay ? 'cancelRelay' : action,{
        rev,fromLabel,toLabel, before:list(route.from),after:list(route.to), note:route.note,
        ...(action==='handover' && { prior:route.names[route.priorRelay] || '',relay:route.names[route.relay] || '' }),
      },{record,number:data.quoteNo,batch});
    }
    if (batch) return;
    return receipt(db, getRecord(db, record), u);
}
