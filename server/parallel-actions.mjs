import { activeNode, defaultValues, parallelTransitions } from '../shared/model.js';
import { assignmentUsers, hasRole } from '../shared/participants.js';
import { principal } from './accounts.mjs';
import { assignee, entryNode, fail, recordContext, startNode } from './store.mjs';
import { recordContent, recordedChanges } from './record-content.mjs';
import { canWithdraw, copyRecipients, scheduleTask } from './tasks.mjs';
import { addTask, ancestors, backTasks, clearTaskReminder, closeTask, getTask, openDescendants, openTasks, taskAssigned } from './parallel-tasks.mjs';
import { syncOrder } from './order-ledger.mjs';
import {workshopTargets} from './workshop-actions.mjs';
import {prepareProduction,commitProduction} from './production-actions.mjs';
import {SHIP} from '../shared/shipping.js';
import {kitForms} from '../shared/kit.js';
import {assemblyForms} from '../shared/assembly.js';
import {prepareAssembly,commitAssembly} from './a2-actions.mjs';
import {prepareKit,commitKit} from './kit-actions.mjs';
import {prepareShipping,commitShipping} from './shipping-actions.mjs';
import {STOCK} from '../shared/stock.js';
import {prepareStock,commitStock} from './stock-actions.mjs';
import {PRODUCTION} from '../shared/production.js';
import {materialTargets,returnMaterial,submitMaterial} from './materials.mjs';
import {branchName} from '../shared/materials.js';
import { applyRelatedWriteback } from './writeback.mjs';

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function changedFields(schema, before, after) {
  return schema.fields.filter((f) => !same(before[f.id], after[f.id]) ||
    !same(before._manual?.[f.id], after._manual?.[f.id]) || !same(before._refs?.[f.id], after._refs?.[f.id]));
}

function frozenAssignee(node, owner, data, directory) {
  const people = assignmentUsers(assignee(node, owner, data, directory), directory)
    .filter((id) => directory.some((p) => p.id === id && p.active));
  if (!people.length) fail(422, '节点「' + node.label + '」缺少有效办理人');
  return people.length === 1 ? 'user:' + people[0] : 'users:' + people.join(',');
}

function updateRecord(db, { row, record, owner, form, ver, phase, current, data, history, rev, stamp }) {
  const node = current?.node ?? null;
  const assigned = current?.assigned ?? null;
  const body = JSON.stringify(data);
  const log = JSON.stringify(history);
  if (row) db.prepare('UPDATE records SET node=?,assigned=?,phase=?,body=?,history=?,rev=?,updated=? WHERE id=?')
    .run(node, assigned, phase, body, log, rev, stamp, record);
  else db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(record, form, ver, owner, node, assigned, phase, body, log, rev, stamp);
}

export function writeParallel(db, args) {
  const { user, row, body, form, ver, schema, owner, record, stamp, label } = args;
  const { action } = body;
  const { directory } = user;
  const rev = (row?.rev || 0) + 1;
  const requestedTask = typeof body.task === 'string' && body.task.length < 100 ? body.task : undefined;
  const ctx = row ? recordContext(row, schema, user, { db, taskId: requestedTask })
    : { canAct: true, node: entryNode(schema, user, form), pending: [] };
  const withdrawing = action === 'withdraw' && canWithdraw(row, schema, user) && ctx?.canHandle;
  const manages = ctx?.canManage && (
    (['reassign', 'terminate'].includes(action) && row.phase === 'active') ||
    (action === 'reactivate' && row.phase === 'stopped')
  );
  const wholeRecord = withdrawing || (manages && ['terminate', 'reactivate'].includes(action));
  if (row && requestedTask && !ctx?.task) {
    const closed = getTask(db, requestedTask);
    if (closed?.record === row.id && closed.status !== 'open' && taskAssigned(closed, user))
      fail(409, '该待办已完成或已因回退关闭，请重新打开'+(form===PRODUCTION?'生产单':form===STOCK?'入库单':form===SHIP?'发货单':kitForms.includes(form)?'成套单据':'合同'));
  }
  if (!ctx || (!ctx.canAct && !manages && !withdrawing)) fail(403, '当前任务未分配给你，或此操作不可用');
  if (action === 'withdraw' && !withdrawing || ['reactivate', 'reassign'].includes(action) && !manages || action === 'handover')
    fail(403, '当前状态不允许此操作');
  const task = ctx.task;
  const node = row ? activeNode(schema, task?.node) : startNode(schema);
  if (row) {
    if (!Number.isInteger(body.rev) || body.rev < 1 || body.rev > row.rev || wholeRecord && body.rev !== row.rev)
      fail(409, '记录已经更新，请重新打开');
    if (!wholeRecord && (!requestedTask || !task || requestedTask !== task.id || task.rev !== body.taskRev))
      fail(409, '待办已经处理或变更，请重新打开');
  }
  const locking=form===SHIP&&body.shippingLock===true;
  if (action === 'save' && !locking && node?.actions?.save === false) fail(403, '本节点未开启暂存');
  if (action === 'transfer' && !node?.actions?.transfer) fail(403, '本节点未开启转交');
  if (action === 'terminate' && !manages && !node?.actions?.terminate) fail(403, '本节点未开启结束操作');
  if (body.comment && (!node?.actions?.comment || typeof body.comment !== 'string' || body.comment.length > 4000))
    fail(422, '操作意见不可用或超过4000字');
  if (body.print && (action !== 'submit' || !node?.actions?.print)) fail(403, '本节点未开启提交并打印');
  const regular = ['save', 'submit', 'back', 'transfer'].includes(action);
  if (!regular && (Object.keys(body.values || {}).length || body.tickets)) fail(403, '此操作不能更新字段');
  const history = row ? JSON.parse(row.history) : [];
  const previous = row ? JSON.parse(row.body) : defaultValues(schema.fields, { actor: user.id, stamp });
  const begun = history.some((event) => event.from === startNode(schema).id && event.action === '提交');
  const content={form,ver,schema,node,permissionNode:ctx.node,record,user,body,previous,stamp,row,
    phase:begun?'stored':row?.phase};
  const production=form===PRODUCTION?prepareProduction(db,content):null;
  const stock=form===STOCK?prepareStock(db,content):null;
  const shipping=form===SHIP?prepareShipping(db,content):null;
  const kit=kitForms.includes(form)?prepareKit(db,content):null;
  const assembly=assemblyForms.includes(form)?prepareAssembly(db,content):null;
  const data=assembly?assembly.data:kit?kit.data:shipping?shipping.data:stock?stock.data:production?production.data:regular?recordContent(db,content):previous;
  if(form==='a1-contract'&&schema.orderSync?.enabled&&node?.id==='design'&&action==='submit'){
    const owner=directory.find(p=>p.id===data.technicalOwner&&p.active);
    if(!hasRole(owner,'tech')&&!hasRole(owner,'a1DesignLead'))fail(422,'请指定在岗的钣金技术人员或技术主管');
  }
  const changed = changedFields(schema, previous, data);
  if (row && body.rev !== row.rev) {
    const updated = db.prepare('SELECT rev FROM flow_field_revisions WHERE record=? AND field=?');
    const conflicts = changed.filter((f) => updated.get(record, f.id)?.rev > body.rev);
    if (conflicts.length) fail(409, '其他任务已更新相同字段，请重新打开并核对', conflicts.map((f) => f.label));
  }

  const entered = [], copies = [], cancelled = [], targets = [];
  let returnTo,materialReason;
  function spawn(next, parent, { returned = false, assigned } = {}) {
    const item = addTask(db, record, next, parent, assigned || frozenAssignee(next, owner, data, directory), stamp, returned);
    entered.push(item);
    return item;
  }
  let current = task;
  if (!row) current = addTask(db, record, node, null, 'user:' + owner, stamp);
  if (action === 'submit') {
    let nextNodes;
    try { nextNodes = parallelTransitions(schema, node.id, data, owner); }
    catch (e) { fail(422, e.message); }
    if(schema.production?.workshop)nextNodes=workshopTargets(node.id,data,nextNodes);
    if(schema.materialRule){
      nextNodes=materialTargets(nextNodes,ctx.materialEdit);
      submitMaterial(node.id,current,data,stamp,nextNodes,ctx.materialEdit);
    }
    closeTask(db, current, 'done', stamp);
    copies.push(...copyRecipients(schema, node, null, owner, data, directory));
    for (const next of nextNodes) {
      if (next.kind !== 'end') {
        if(assembly?.retrySender&&next.id==='send')spawn(next,current.id,{returned:true,assigned:'user:'+assembly.retrySender});
        else spawn(next, current.id);
        copies.push(...copyRecipients(schema, null, next, owner, data, directory));
      }
      targets.push({ id: next.id, label: next.label });
    }
  } else if (action === 'back' || action === 'withdraw') {
    const origin = current || ctx.pending[0];
    const target = withdrawing
      ? ancestors(db, origin).find((candidate) => candidate.node === startNode(schema).id)
      : backTasks(db, origin, schema).find((candidate) => candidate.node === body.target);
    if (!target) fail(422, '当前任务没有这个回退目标');
    returnTo = { task: target.id };
    const branchBack=schema.materialRule?.branchReturn&&action==='back'&&target.node==='materials'&&
      ['powder','purchase'].includes(current.node);
    // A materials correction replaces only the returning task. Other children of
    // the original request (including concurrent corrections) keep their IDs.
    for (const descendant of branchBack||production?.rework?[current]:openDescendants(db, record, target.id)) {
      closeTask(db, descendant, 'cancelled', stamp);
      cancelled.push(activeNode(schema, descendant.node).label);
    }
    const next = activeNode(schema, target.node);
    const correction=spawn(next, target.parent, { returned: true });
    const title=branchBack?returnMaterial(current,correction,data,body):next.label;
    if(branchBack)materialReason=data._materialEdits[correction.id].reason;
    targets.push({ id: next.id, label: title });
  } else if (action === 'transfer' || action === 'reassign') {
    const target = directory.find((p) => p.id === body.target && p.active);
    const assigned = target && 'user:' + target.id;
    if (!assigned || assignmentUsers(current.assigned, directory).includes(target.id)) fail(422, '请选择其他有效成员');
    const newTask = { ...current, assigned };
    const available = ctx.pending.map((candidate) => candidate.id === current.id ? newTask : candidate);
    if (!recordContext(row, schema, principal(db, target.id), { db, taskId: current.id, tasks: available })?.canAct)
      fail(422, '该成员没有此任务的办理权限');
    clearTaskReminder(db, current.id, stamp);
    db.prepare('UPDATE flow_tasks SET assigned=?,rev=rev+1 WHERE id=?').run(assigned, current.id);
    entered.push(newTask);
    targets.push({ id: node.id, label: node.label, actor: target.id });
  } else if (action === 'terminate') {
    for (const pending of ctx.pending) {
      closeTask(db, pending, 'stopped', stamp);
      cancelled.push(activeNode(schema, pending.node).label);
    }
  } else if (action === 'reactivate') {
    const suspended = db.prepare("SELECT * FROM flow_tasks WHERE record=? AND status='stopped'").all(record);
    if (!suspended.length) fail(422, '没有可恢复的办理任务');
    for (const pending of suspended) {
      const next = activeNode(schema, pending.node);
      const resumed=spawn(next, pending.parent, { returned: Boolean(pending.returned) });
      if(data._materialEdits?.[pending.id]){
        data._materialEdits[resumed.id]=data._materialEdits[pending.id];
        delete data._materialEdits[pending.id];
      }
      db.prepare("UPDATE flow_tasks SET status='cancelled' WHERE id=?").run(pending.id);
      targets.push({ id: next.id, label: next.label });
    }
  } else if (action === 'save' && row) {
    db.prepare('UPDATE flow_tasks SET rev=rev+1 WHERE id=?').run(current.id);
  }

  const pending = openTasks(db, record);
  const only = pending.length === 1 ? pending[0] : null;
  const ended = !pending.length && action !== 'terminate';
  if(schema.production?.workshop&&ended&&!data.packAt)fail(409,'本批次尚未包装，不能结束生产');
  const end = schema.flow.nodes.find((n) => n.kind === 'end');
  const phase = action === 'terminate' ? 'stopped' : ended ? 'done' : only?.node === startNode(schema).id ? 'draft' : 'active';
  if(form==='a1-contract'&&schema.orderSync?.enabled&&entered.some(t=>t.node==='design')){
    data.designNeeded=data.orderItems.some(l=>l.needsDrawing==='yes')?'yes':'no';
  }
  const changes = recordedChanges(schema, previous, data);
  history.push({
    actor: user.id, at: stamp, action: locking?'锁定库存':label, task: current?.id,
    ...(assembly?.retrySender&&{comment:'未收到或发错，原批退回送货人重送'}),
    ...(kit&&body.action==='back'&&data.reworkNote&&{comment:'成套返工　'+data.reworkNote}),
    ...(kit&&previous.number&&data.number!==previous.number&&{numberChange:previous.number+' → '+data.number}),
    ...(shipping&&data.shipNo!==previous.shipNo&&previous.shipNo&&{numberChange:previous.shipNo+' → '+data.shipNo}),
    ...(shipping&&node.id==='approve'&&action==='submit'&&{shipDecision:data.decision==='agree'?'同意发货':'不同意发货'}),
    from: node?.id || null, fromLabel: ctx.materialEdit?branchName(ctx.materialEdit.branch)+'补正':node?.label || '流程管理',
    to: targets.length === 1 ? targets[0].id : null,
    toLabel: targets.map((t) => t.label).join('、') || null,
    ...(entered.length ? { entered: true } : {}),
    ...(cancelled.length ? { cancelled } : {}),
    ...(ended ? { finished: true } : {}),
    ...(targets.some((t) => t.actor) ? { decision: directory.find((p) => p.id === targets[0].actor)?.name } : {}),
    ...(copies.length ? { copies } : {}),
    ...(body.comment ? { comment: body.comment.trim() } : {}),
    ...(materialReason&&{materialReason}),
    ...(production?.rework&&{workshopReturn:{...production.rework,assigned:entered[0].assigned}}),
    ...(body.print ? { print: true } : {}),
    ...(changes.length ? { changes } : {}),
  });
  updateRecord(db, { row, record, owner, form, ver, phase, current: only || (ended ? { node: end.id } : { node: pending[0]?.node || row?.node }), data, history, rev, stamp });
  if(production)commitProduction(db,production,content,entered);
  if(stock)commitStock(db,stock,content,entered);
  if(assembly)commitAssembly(db,assembly,content,entered,ended);
  if(kit)commitKit(db,kit,content,entered,ended);
  if(shipping)commitShipping(db,shipping,content,entered,ended);
  const stampUpdate = db.prepare('INSERT INTO flow_field_revisions VALUES(?,?,?) ON CONFLICT(record,field) DO UPDATE SET rev=excluded.rev');
  for (const field of changed) stampUpdate.run(record, field.id, rev);
  applyRelatedWriteback(db, {
    action, schema, form, ver, record, rev, user, owner, data, stamp,
    node: node?.id, task: current?.id, pathIndex: history.length - 1, finished: ended, returnTo,
  });
  if(form==='a1-contract'&&schema.orderSync?.enabled){
    syncOrder(db,{row:db.prepare('SELECT * FROM records WHERE id=?').get(record),schema,user,stamp,action,
      rule:schema.orderSync,ruleVersion:ver,node:node?.id});
  }
  const notice = { record, rev, schema, owner, values: data, members: directory, stamp };
  if (copies.length) scheduleTask(db, { ...notice, copies, entered: false });
  for (const pendingTask of entered) scheduleTask(db, { ...notice, copies: [], entered: true,
    task: pendingTask.id, node: data._materialEdits?.[pendingTask.id]?
      {...activeNode(schema,pendingTask.node),label:branchName(data._materialEdits[pendingTask.id].branch)+'补正'}:
      activeNode(schema, pendingTask.node), assignment: pendingTask.assigned });
  return action === 'save' ? current.id : undefined;
}
