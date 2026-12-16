import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { initialForms, customerRows } from './seed.mjs';
import {
  defaultValues,
  calculate,
  access,
  fieldShown,
  people,
  lookupChange,
  empty,
  activeNode,
  displayValue,
  numberTargets,
  roundInput,
} from '../shared/model.js';
import { installAccounts, isAdmin, principal } from './accounts.mjs';
import { grants, permitsField, permitsEdit, rowAccess } from './policy.mjs';
import { flowControls } from '../shared/rights.js';
import { quoteCandidate } from '../shared/quote-directory.js';
import { arrival } from '../shared/quote-trace.js';
import { quoteRouting, routedQuote } from './quote-routing.mjs';
import { sourcesFor, lookupKeys, referenceView } from './references.mjs';
export { sourcesFor } from './references.mjs';
import { installContract } from './a1-definition.mjs';
import { installQuote } from './quote-upgrade.mjs';
import { installOperations } from './quote-audit.mjs';
import { currentQuotation, installQuotations } from './quotation.mjs';
import { installQuoteLog, logSummary, archivedFileAllowed } from './quote-log.mjs';
import { installReviews, reviewData } from './deal-review.mjs';
import { reviewId } from '../shared/quote-control.js';
import { deriveValues } from '../shared/derived.js';
import { recipients, assignmentUsers } from '../shared/participants.js';
import { unionReadNode, canWithdraw, backOptions, resolveDeadline } from './tasks.mjs';
import { validateValues } from '../shared/validation.js';
import { candidate } from '../shared/registration.js';
import { installRegistration } from './a1-registration.mjs';
import { installContractFlow } from './a1-flow.mjs';
import { installDesignForm,installDesignTables } from './design-setup.mjs';
import { correctionNode } from '../shared/materials.js';
import { DESIGN } from '../shared/design-confirm.js';
import {workshopView} from './workshop-state.mjs';
import {stageInputs,stages} from '../shared/workshop.js';
import {installShipping,installShippingForm} from './shipping-setup.mjs';
import {SHIP} from '../shared/shipping.js';
import {installInternal} from './internal-sheet.mjs';
import {installAssembly} from './a2-setup.mjs';
import {assemblyForms} from '../shared/assembly.js';
import {kitForms} from '../shared/kit.js';
import {installKit,installKitForms} from './kit-setup.mjs';
import {installStock,installStockForm} from './stock-setup.mjs';
import {STOCK} from '../shared/stock.js';
import {installProductionForm,installProductionTables} from './production-setup.mjs';
import {PRODUCTION} from '../shared/production.js';
import { installLedger } from './order-ledger.mjs';
import { installTaskTables, parallelFlow, openTasks, taskAssigned, taskSummary, backTasks } from './parallel-tasks.mjs';
import { installA1WritebackDraft, installWritebackTables } from './writeback.mjs';

export class Problem extends Error {
  constructor(status, message, issues = []) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}
export const fail = (status, message, issues) => {
  throw new Problem(status, message, issues);
};
export const now = () => new Date().toISOString();
export function openStore(path, { installFullQuote = true, installContractRegistration = true, installParallelContract = true, installKitTrial = false, installAssemblyTrial = false, installInternalTrial = false, blankWorkspace = false } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY,draft TEXT NOT NULL,rev INTEGER NOT NULL,published INTEGER NOT NULL,updated TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS versions(form TEXT,ver INTEGER,schema TEXT NOT NULL,stamp TEXT,PRIMARY KEY(form,ver));' +
      'CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,form TEXT,ver INTEGER,owner TEXT,node TEXT,assigned TEXT,phase TEXT,body TEXT,history TEXT,rev INTEGER,updated TEXT);' +
      'CREATE INDEX IF NOT EXISTS record_form ON records(form,updated);' +
      'CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,owner TEXT,name TEXT,mime TEXT,content BLOB);' +
      'CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,actor TEXT);' +
      'CREATE TABLE IF NOT EXISTS requests(actor TEXT,token TEXT,scope TEXT,record TEXT,PRIMARY KEY(actor,token));',
  );
  if (!db.prepare('SELECT id FROM forms LIMIT 1').get())
    transaction(db, () => {
      for (const [id, s] of initialForms) {
        const json = JSON.stringify(s);
        db.prepare('INSERT INTO forms VALUES(?,?,1,1,?)').run(id, json, now());
        db.prepare('INSERT INTO versions VALUES(?,1,?,?)').run(id, json, now());
      }
      for (const [id, data] of blankWorkspace?[]:customerRows)
        db.prepare('INSERT INTO records VALUES(?,?,1,?,NULL,NULL,?,?,?,?,?)').run(
          id,
          'customers',
          'admin',
          'stored',
          JSON.stringify(data),
          '[]',
          1,
          now(),
        );
    });
  db.exec(`CREATE TABLE IF NOT EXISTS studio_updates(id TEXT PRIMARY KEY, stamp TEXT);
    CREATE TABLE IF NOT EXISTS quote_request_digest(actor TEXT,token TEXT,digest TEXT NOT NULL,PRIMARY KEY(actor,token));
    CREATE TABLE IF NOT EXISTS serials(ticket TEXT PRIMARY KEY,form TEXT,ver INTEGER,field TEXT,day TEXT,seq INTEGER,value TEXT,actor TEXT,request TEXT,bound TEXT,UNIQUE(form,field,day,seq),UNIQUE(form,field,value),UNIQUE(actor,request));
    CREATE TABLE IF NOT EXISTS monthly_serials(ticket TEXT PRIMARY KEY,form TEXT NOT NULL,ver INTEGER NOT NULL,field TEXT NOT NULL,group_id TEXT NOT NULL,period TEXT NOT NULL,prefix TEXT NOT NULL,seq INTEGER NOT NULL,value TEXT NOT NULL,actor TEXT NOT NULL,request TEXT NOT NULL,bound TEXT,UNIQUE(group_id,period,seq),UNIQUE(group_id,value),UNIQUE(actor,request));
    CREATE TABLE IF NOT EXISTS monthly_number_baselines(group_id TEXT NOT NULL,form TEXT NOT NULL,period TEXT NOT NULL,highest INTEGER NOT NULL,actor TEXT NOT NULL,stamp TEXT NOT NULL,PRIMARY KEY(group_id,period,form));
    CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY,record TEXT,rev INTEGER,node TEXT,actor TEXT,kind TEXT,label TEXT,due TEXT,channel TEXT,seen INTEGER,UNIQUE(record,rev,node,actor,kind,label,due));
    CREATE INDEX IF NOT EXISTS notice_inbox ON notices(actor,due);
    CREATE TABLE IF NOT EXISTS file_parts(file TEXT,part INTEGER,bytes BLOB,PRIMARY KEY(file,part));
    CREATE TABLE IF NOT EXISTS file_sizes(file TEXT PRIMARY KEY,size INTEGER);`);
  transaction(db, () => {
    installAccounts(db);
    db.exec(`CREATE TABLE IF NOT EXISTS quote_directory (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL, enabled INTEGER NOT NULL,
      rev INTEGER NOT NULL, actor TEXT NOT NULL, stamp TEXT NOT NULL
    )`);
    installQuotations(db);
    installQuoteLog(db);
    installOperations(db);
    installReviews(db);
    installTaskTables(db);
    installLedger(db);
    installDesignTables(db);
    installProductionTables(db);
    installStock(db);
    installShipping(db);
    installKit(db);
    installWritebackTables(db);
  });
  if (installFullQuote)
    transaction(db, () => {
      installQuote(db, sourcesFor, now(),blankWorkspace);
      installContract(db, now());
      if (installContractRegistration) installRegistration(db, now(),blankWorkspace);
      if (installContractRegistration && installParallelContract) {
        installContractFlow(db, now());
        installA1WritebackDraft(db, now());
        installDesignForm(db,now(),installInternalTrial);
        if(installInternalTrial)installInternal(db);
        installProductionForm(db,now(),installInternalTrial);
        installStockForm(db,now(),installInternalTrial);
        installShippingForm(db,now());
        // C1→C2 contract mapping and warehouse policy are trial-only until approved.
        if(installKitTrial||installAssemblyTrial||installInternalTrial)installKitForms(db,now());
        if(installAssemblyTrial||installInternalTrial)installAssembly(db,now(),installInternalTrial);
      }
    });
  return db;
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = fn();
    db.exec('COMMIT');
    return res;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function formRow(db, id) {
  return db.prepare('SELECT * FROM forms WHERE id=?').get(id) || fail(404, '表单不存在');
}
export function version(db, id, v) {
  const r = db.prepare('SELECT schema FROM versions WHERE form=? AND ver=?').get(id, v);
  if (!r) fail(404, '此版本尚未发布');
  return JSON.parse(r.schema);
}
export const startNode = (s) =>
  s.flow.enabled ? s.flow.nodes.find((n) => n.kind === 'start') : null;
export function mayStart(s, u, form) {
  if(assemblyForms.includes(form)&&!s.assembly?.enabled)return false;
  if(kitForms.includes(form)&&!s.kit?.enabled)return false;
  if(form===SHIP&&!s.shipping?.enabled)return false;
  if(form===STOCK&&!s.receipt?.enabled)return false;
  return grants(u, form, s, 'start').length > 0;
}
export function entryNode(s, u, form) {
  const node = startNode(s),
    groups = grants(u, form, s, 'start'),
    permissions = {};
  for (const [f, parent] of s.fields.flatMap((f) => [
    [f, null],
    ...(f.columns || []).map((col) => [col, f]),
  ])) {
    const original = access(s, node, f, parent);
    permissions[f.id] = !permitsField(groups, f.id, original !== 'hide') ? 'hide' :
      original === 'edit' && !permitsEdit(groups, f.id) ? 'read' : original;
  }
  return { ...(node || { kind: 'start' }), permissions };
}
export function recordContext(row, s, u, { db, taskId, tasks } = {}) {
  const parallel = parallelFlow(s);
  const pending = parallel ? tasks || openTasks(db, row.id) : [];
  const owned = pending.filter((task) => taskAssigned(task, u));
  const relation = rowAccess(parallel ? { ...row, assigned: owned.length ? 'user:' + u.id : null } : row, u),
    history = JSON.parse(row.history);
  if([STOCK,SHIP,...kitForms,...assemblyForms].includes(row.form)&&row.phase==='draft'&&!relation.own&&!isAdmin(u))return null;
  const readers = grants(u, row.form, s, 'read', relation);
  if (!readers.length) return null;
  const handlers = grants(u, row.form, s, 'handle', relation);
  const combined = grants(u, row.form, s, 'manage', relation).length > 0;
  const controls = Object.fromEntries(Object.keys(flowControls).map(a =>
    [a, combined || (row.form === 'quote' && grants(u, row.form, s, a, relation).length > 0)]));
  const canManage = Object.values(controls).some(Boolean);
  const draft = (row.form === 'quote'||row.form===PRODUCTION||row.form===STOCK||row.form===SHIP||kitForms.includes(row.form)||assemblyForms.includes(row.form)) && row.phase === 'draft';
  const entry = draft && entryNode(s, u, row.form);
  const task = parallel && (taskId
    ? (canManage ? pending : owned).find((item) => item.id === taskId)
    : owned[0] || (canManage && pending[0]));
  const original = activeNode(s, parallel ? task?.node : row.node);
  const materialData=s.materialRule&&task?.node==='materials'&&task.returned?JSON.parse(row.body):null;
  const materialEdit=materialData?._materialEdits?.[task?.id];
  const current=correctionNode(original,materialEdit,materialData);
  const canAct =
    (row.form!==DESIGN || (row.phase==='draft' && relation.own)) && !!handlers.length && (!draft || mayStart(s, u, row.form)) &&
    (row.form !== 'quote' || quoteCandidate(s,current,u,row.owner)) &&
    (s.flow.enabled
      ? ['draft', 'active'].includes(row.phase) && (parallel ? taskAssigned(task, u) : relation.assigned)
      : relation.own || isAdmin(u));
  const last = history.findLast((h) => h.actor === u.id);
  const ccNodes = history
    .flatMap((h) =>
      (h.copies || []).filter((c) => c.users.includes(u.id)).map((c) => activeNode(s, c.node)),
    )
    .filter(Boolean);
  const readNodes = parallel
    ? [...history.filter((h) => h.actor === u.id).map((h) => activeNode(s, h.from)), ...(relation.own ? [startNode(s)] : [])].filter(Boolean)
    : [activeNode(s, last?.from) || (relation.own ? startNode(s) : null)].filter(Boolean);
  const natural = canAct || (parallel && task && canManage)
    ? current
    : s.flow.enabled
      ? unionReadNode(s, [...ccNodes, ...readNodes])
      : null;
  const permissions = {};
  const locked = row.phase === 'stored' || (parallel && history.some((h) => h.from === startNode(s)?.id && h.action === '提交'))
    ? new Set(s.fields.filter((f) => f.serial?.period === 'month').flatMap((f) => [f.id, f.serial.prefixLookup, f.serial.dateField, f.serial.trigger]))
    : new Set();
  for (const [f, parent] of s.fields.flatMap((f) => [
    [f, null],
    ...(f.columns || []).map((col) => [col, f]),
  ])) {
    const base = access(s, natural, f, parent);
    const readable = permitsField(readers, f.id, base !== 'hide') &&
      (!entry || !canAct || entry.permissions[f.id] !== 'hide');
    const editable =
      canAct && !locked.has(f.id) && access(s, current, f, parent) === 'edit' &&
      (!entry || entry.permissions[f.id] === 'edit') && permitsEdit(handlers, f.id);
    permissions[f.id] = !readable ? 'hide' : editable ? 'edit' : 'read';
  }
  const metadata = (key) => permitsField(readers, key, relation.related || !!s.catalog);
  // A saved, complete value must not let a handler submit after losing the
  // node's mandatory edit permissions. Keep any independent read grants.
  let taskBlock;
  if(canAct&&s.production?.workshop&&current&&Object.hasOwn(stages,current.id)){
    if(!metadata('sysTask')||stageInputs(current.id).some(k=>permissions[k]!=='edit')||
      current.id==='spray'&&!permitsField(grants(u,row.form,s,'file',relation),'sprayPictures',true))
      taskBlock='缺少本工序必填字段或喷塑单图片权限，请联系管理员';
    if(taskBlock)for(const id of Object.keys(permissions))if(permissions[id]==='edit')permissions[id]='read';
  }
  if (canAct && row.phase === 'active' && routedQuote(row,s)) {
    if (!metadata('sysTask')) taskBlock = '没有任务查看权';
    else if (s.fields.some(f => f.required && access(s,current,f) === 'edit' && permissions[f.id] !== 'edit'))
      taskBlock = '没有必填字段的编辑权';
    if (taskBlock) for (const id of Object.keys(permissions)) {
      if (permissions[id] === 'edit') permissions[id] = 'read';
    }
  }
  return {
    node: { ...(canAct ? current : natural), permissions },
    materialEdit,
    canAct: canAct && !taskBlock,
    taskBlock,
    relation,
    task,
    pending,
    canHandle: Boolean(handlers.length),
    metadata,
    nodeAllows: field => access(s,natural,field) !== 'hide',
    canManage,
    controls,
    fileGrants: grants(u, row.form, s, 'file', relation),
    referenceGrants: grants(u, row.form, s, 'reference', relation),
  };
}
export function visibleValues(s, node, body, fileGrants) {
  function project(fields, data, parent) {
    const result = {};
    if (data._row) result._row = data._row;
    for (const f of fields) {
      if (
        access(s, node, f, parent) === 'hide' ||
        (f.type === 'file' && fileGrants && !permitsField(fileGrants, f.id, true))
      )
        continue;
      if (data[f.id] !== undefined)
        result[f.id] =
          f.type === 'table' ? (data[f.id] || []).map((r) => project(f.columns, r, f)) : data[f.id];
      if (data._manual?.[f.id] !== undefined) (result._manual ||= {})[f.id] = data._manual[f.id];
      if (data._labels?.[f.id] !== undefined) (result._labels ||= {})[f.id] = data._labels[f.id];
    }
    return result;
  }
  return project(s.fields, body, null);
}
export function recordDeadline(row, s, ctx, body, history) {
  const active = activeNode(s,row.node);
  if (row.phase !== 'active' || (!ctx.canAct && !ctx.metadata('sysTask'))) return null;
  if (row.form === 'quote' && active?.deadline?.mode === 'field') {
    const field = s.fields.find(f => f.id === active.deadline.field);
    if (!field || access(s,ctx.node,field) === 'hide') return null;
  }
  const since = row.form === 'quote' ? arrival(history,row.node) :
    history.findLast(h => h.to === row.node && h.entered);
  return resolveDeadline(active,body,since?.at || row.updated);
}
export function present(db, row, u, taskId) {
  if (!u.directory) u = principal(db, u.id);
  const s = version(db, row.form, row.ver),
    ctx = recordContext(row, s, u, { db, taskId });
  if (!ctx) fail(403, '没有查看这条记录的权限');
  const body = JSON.parse(row.body),
    sources = sourcesFor(db, u, s, ctx.node, false, row.id);
  const values = referenceView(
    db,
    u,
    s,
    visibleValues(s, ctx.node, body, ctx.fileGrants),
    body,
    sources,
  );
  const quotation = currentQuotation(db, row, s, u, ctx);
  const quoteLog = logSummary(db, row, s, u, ctx, quotation);
  const reviews = reviewData(db, row, s, ctx);
  const reviewing = row.form === 'quote' && row.node === reviewId;
  const history = JSON.parse(row.history);
  const routing = quoteRouting(row,s,u,ctx,body,history);
  let productionSource;
  if(row.form===PRODUCTION&&body._production&&mayStart(s,u,PRODUCTION)&&ctx.node.permissions.affected!=='hide'){
    const {line,source}=body._production,orig=getRecord(db,source);
    productionSource={line,source,open:!!recordContext(orig,version(db,orig.form,orig.ver),u,{db})};
  }
  const canLocate = !routing || ctx.metadata('sysTask');
  return {
    id: row.id,
    ...(productionSource&&{productionSource}),
    ...(row.form==='kit-shipping'&&ctx.canAct&&ctx.task?.node==='load'&&!body.postedAt&&{kitGate:
      db.prepare("SELECT count(*) n FROM kit_cabinets WHERE shipping=? AND stage='cleared' AND checked IS NOT NULL").get(row.id).n===Number(body.quantity)?'ready':'waiting'}),
    ...(assemblyForms.includes(row.form)&&ctx.canAct&&ctx.task?.node==='start'&&body._assemblyRef&&{assemblyRef:body._assemblyRef}),
    ...(kitForms.includes(row.form)&&ctx.canAct&&['start','revise'].includes(ctx.task?.node)&&body._kitRef&&{kitRef:body._kitRef}),
    ...(row.form===SHIP&&ctx.metadata('sysTask')&&ctx.metadata('sysPhase')&&{shipping:{
      posted:!!body.postedAt,locked:!!body._shipment.locked&&!body.postedAt,
      held:row.phase==='active'&&row.node!=='revise'&&!body.postedAt}}),
    ...(row.form===SHIP&&ctx.canAct&&['start','revise'].includes(ctx.task?.node)&&{shippingRef:Object.fromEntries(
      Object.entries(body._shipment.links).map(([k,v])=>[k,v.stamp]))}),
    ...(row.form===STOCK&&ctx.canAct&&ctx.task?.node==='start'&&{stockRef:Object.fromEntries(
      Object.entries(body._stock.links).map(([k,v])=>[k,v.stamp]))}),
    ...(s.production?.workshop&&{workshop:workshopView(s,body,ctx,u)}),
    ...(row.form===DESIGN&&ctx.canAct&&{designRef:body._design}),
    ...(row.form===PRODUCTION&&ctx.canAct&&['start','planReview'].includes(ctx.node.id)&&{productionRef:body._production}),
    ...(routing && { routing }),
    ...(quoteLog && { quoteLog }),
    ...(reviews?.length && { dealReviews: reviews }),
    ...(quotation && { quotation: { edition: quotation.edition, date: quotation.date,
      number: quotation.number, total: quotation.total,
      ...(quotation.terms && {until:quotation.terms.until,basis:quotation.terms.basis}) } }),
    form: row.form,
    version: row.ver,
    rev: row.rev,
    phase: ctx.canAct || ctx.canManage || ctx.metadata('sysPhase') ? row.phase : null,
    node: ctx.metadata('sysTask') || ctx.task ? ctx.task?.node || row.node : null,
    assigned: ctx.metadata('sysTask') || ctx.task ? ctx.task?.assigned || row.assigned : null,
    owner: ctx.metadata('sysCreator') ? row.owner : null,
    updated: ctx.metadata('sysUpdated') ? row.updated : null,
    submitted: ctx.metadata('sysSubmitted')
      ? JSON.parse(row.history).find((h) => h.action === '提交')?.at || null
      : null,
    schema: s,
    permissionNode: ctx.node,
    canAct: ctx.canAct,
    ...(parallelFlow(s) && {
      taskId: ctx.task?.id,
      taskRev: ctx.task?.rev,
      ...(ctx.canAct&&ctx.materialEdit&&{materialEdit:ctx.materialEdit}),
      taskUnavailable: Boolean(taskId && !ctx.task),
      canManageTasks: ctx.canManage,
      pendingTasks: visibleTasks(ctx, s, body, u),
    }),
    history: (ctx.metadata('sysHistory') && (!routing || routing.canTrace) ? history : []).map(
      ({ copies, changes, decision, route, materialReason, workshopReturn, ...h }) => ({
        ...(workshopReturn&&(ctx.canManage||ctx.relation.own||h.actor===u.id||taskAssigned(workshopReturn,u))
          &&{comment:'返工原因　'+workshopReturn.reason}),
        ...h,
        ...(materialReason&&(isAdmin(u)||h.actor===u.id||body.technicalOwner===u.id||body.technicalHandover===u.id)
          &&{comment:'退回原因　'+materialReason}),
        ...(route && routing?.canTrace && { route }),
        ...(decision &&
          (() => {
            const condition = s.flow.edges.find(
              (e) => e.from === h.from && e.to === h.to && e.when,
            )?.when;
            const field = s.fields.find((f) => f.id === (h.decisionField || condition?.field));
            return !field || access(s, ctx.node, field) !== 'hide' ? { decision } : {};
          })()),
        ...(copies?.length ? { copied: [...new Set(copies.flatMap((c) => c.users))] } : {}),
        ...(changes
          ? {
              changes: changes.filter((c) => {
                const f = s.fields.find((f) => f.id === c.field);
                return f && access(s, ctx.node, f) !== 'hide';
              }),
            }
          : {}),
      }),
    ),
    canReassign: !assemblyForms.includes(row.form) && !kitForms.includes(row.form) && row.form!==SHIP && row.form!==STOCK && row.form!==PRODUCTION && canLocate && !reviewing && row.phase === 'active' && ctx.controls.reassign && (!parallelFlow(s) || Boolean(ctx.task)),
    canHandover: canLocate && !reviewing && row.phase === 'active' && !parallelFlow(s) && !!s.flow.handoverField && ctx.controls.handover && (!routing || !!routing.relay?.nodes.length),
    canWithdraw: !!grants(u, row.form, s, 'handle', ctx.relation).length && canWithdraw(row, s, u),
    canReactivate: canLocate && row.phase === 'stopped' && ctx.controls.reactivate,
    canTerminate: !assemblyForms.includes(row.form) && !kitForms.includes(row.form) && row.form!==SHIP && row.form!==STOCK && row.form!==PRODUCTION && !reviewing && ((ctx.canAct && ctx.node?.actions?.terminate) || (ctx.controls.terminate && row.phase === 'active')),
    backTargets: ctx.canAct ? (parallelFlow(s) ? backTasks(db, ctx.task, s).map((t) => t.node) : backOptions(ctx.node, s, JSON.parse(row.history))) : [],
    deadline:
      ctx.task ? resolveDeadline(activeNode(s, ctx.task.node), body, ctx.task.arrived) :
      !parallelFlow(s) ? recordDeadline(row,s,ctx,body,JSON.parse(row.history)) : null,
    values,
    sources,
  };
}
export function visibleTasks(ctx, schema, body, user) {
  return ctx.pending.filter((task) => ctx.metadata('sysTask') || ctx.canManage || taskAssigned(task, user))
    .map((task) => taskSummary(task, schema, body, ctx.canHandle && taskAssigned(task, user)));
}
export function getRecord(db, id) {
  return db.prepare('SELECT * FROM records WHERE id=?').get(id) || fail(404, '记录不存在');
}
export function assignee(node, owner, values, members = people) {
  if (!node || node.kind === 'end') return null;
  const a = node.assign;
  if (a.mode === 'creator' || node.kind === 'start') return 'user:' + owner;
  if (a.mode === 'role' && assignmentUsers('role:' + a.value, members).length)
    return 'role:' + a.value;
  if (a.mode === 'anyOf') {
    const ids = recipients(a.targets, owner, values, members);
    if (ids.length) return (ids.length > 1 ? 'users:' : 'user:') + ids.join(',');
  }
  if (a.mode === 'field' && members.some((p) => p.id === values[a.value] && p.active !== false))
    return 'user:' + values[a.value];
  fail(422, '节点「' + node.label + '」缺少办理人，请先指定成员');
}
export function allowedFile(db, id, u) {
  if (!u.directory) u = principal(db, u.id);
  const file = db.prepare('SELECT id,owner,name FROM files WHERE id=?').get(id);
  if (!file) return false;
  if (isAdmin(u)) return true;
  const rows = db.prepare('SELECT * FROM records WHERE instr(body,?)>0').all(id);
  // A removed attachment may still belong to an archived commercial revision.
  if (!rows.length) return archivedFileAllowed(db, id, u) ?? (file.owner === u.id);
  function contains(fields, data, ctx) {
    return fields.some((f) =>
      f.type === 'file'
        ? permitsField(ctx.fileGrants, f.id, true) && data[f.id]?.some((x) => x.id === id)
        : f.type === 'table' && data[f.id]?.some((r) => contains(f.columns, r, ctx)),
    );
  }
  return rows.some((row) => {
    const s = version(db, row.form, row.ver),
      ctx = recordContext(row, s, u, { db });
    if (!ctx) return false;
    const data = JSON.parse(row.body);
    const views = [ctx, ...ctx.pending.filter((task) => task.id !== ctx.task?.id && (taskAssigned(task, u) || ctx.canManage))
      .map((task) => recordContext(row, s, u, { db, taskId: task.id, tasks: ctx.pending }))];
    return views.some((view) => view && contains(s.fields, visibleValues(s, view.node, data), view));
  }) || !!archivedFileAllowed(db, id, u);
}
export function prepareValues(db, s, node, previous, patch, sources, u, submit, stamp = now(), finalize) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail(400, '字段数据格式无效');
  const generated = numberTargets(s);
  function apply(fields, prev, input, parent) {
    const out = { ...prev },
      map = new Map(fields.map((f) => [f.id, f])),
      tables = [];
    for (const [id, v] of Object.entries(input)) {
      if (id === '_row' || id === '_manual') continue;
      const f = map.get(id);
      if (
        !f ||
        access(s, node, f, parent) !== 'edit' ||
        ['formula', 'serial', 'heading'].includes(f.type) ||
        f.derive ||
        f.system ||
        generated.has(id)
      )
        fail(403, '无权写入字段「' + (f?.label || id) + '」');
      if (f.visibleWhen && !fieldShown(f, { ...prev, ...input })) continue;
      if (f.type === 'table') {
        tables.push([f, v]);
      } else if (f.type === 'file') {
        if (!Array.isArray(v) || v.length > (f.maxFiles || 12))
          fail(422, f.label + '最多允许 ' + (f.maxFiles || 12) + ' 个附件');
        out[id] = v.map((a) => {
          if (!a?.id || !allowedFile(db, a.id, u)) fail(403, '附件不可用');
          const meta = db
            .prepare(
              'SELECT id,name,COALESCE((SELECT size FROM file_sizes WHERE file=files.id),length(content)) AS size FROM files WHERE id=?',
            )
            .get(a.id);
          if (meta.size > (f.maxMB || 5) * 1048576) fail(422, '附件超过字段设置的大小上限');
          return meta;
        });
      } else {
        if (v !== null && typeof v !== 'string' && typeof v !== 'number')
          fail(422, '字段「' + f.label + '」数据类型无效');
        out[id] =
          f.unique && f.type === 'text' && typeof v === 'string'
            ? v.trim()
            : roundInput(f, v ?? '');
      }
    }
    for (const [id, v] of Object.entries(input._manual || {})) {
      const f = map.get(id);
      if (!f?.allowOverride || f.type !== 'formula' || access(s, node, f, parent) !== 'edit')
        fail(403, '不允许覆写此计算字段');
      out._manual = { ...out._manual };
      if (empty(v)) delete out._manual[id];
      else out._manual[id] = roundInput(f, v);
    }
    for (const f of fields.filter((f) => f.type === 'lookup')) {
      const requested = Object.hasOwn(input, f.id),
        changed = prev[f.id] !== out[f.id];
      const source = sources[f.source],
        isWorkflow = source?.schema.flow?.enabled || !!prev._refs?.[f.id];
      if (
        f.enabledWhen &&
        access(s, node, f, parent) === 'edit' &&
        out[f.enabledWhen.field] !== f.enabledWhen.value
      ) {
        out[f.id] = '';
        if (out._refs) {
          out._refs = { ...out._refs };
          delete out._refs[f.id];
        }
        out._labels = { ...out._labels, [f.id]: '' };
        for (const m of f.mappings || []) out[m.to] = '';
        continue;
      }
      if (isWorkflow && out[f.id] && access(s, node, f, parent) === 'edit') {
        const row = source?.rows.find((r) => r.id === out[f.id]);
        if (row?.unavailableFor?.includes(f.id))
          fail(409, f.label + '当前已占用或状态不可选，请重新选择');
        if (!candidate(f, row)) fail(403, '没有引用此来源单据的权限，请清除或重新选择');
        if (changed || !prev._refs?.[f.id]) {
          const values = Object.fromEntries(
            lookupKeys(f)
              .filter((id) => Object.hasOwn(row.values, id))
              .map((id) => [id, row.values[id]]),
          );
          out._refs = {
            ...out._refs,
            [f.id]: {
              form: f.source,
              record: row.id,
              version: row.version,
              revision: row.revision,
              label: row.values[f.display],
              values,
            },
          };
        }
      }
      if (!requested || !changed) continue;
      if (isWorkflow && !out[f.id] && out._refs) {
        out._refs = { ...out._refs };
        delete out._refs[f.id];
      }
      if (
        out[f.id] &&
        !source?.rows.some((r) => r.id === out[f.id] && candidate(f, r))
      )
        fail(422, f.label + '：关联记录不可选');
      const before = { ...out };
      for (const m of f.mappings || []) before[m.to] = prev[m.to] ?? '';
      Object.assign(out, lookupChange(f, out[f.id], before, sources));
      out._labels = { ...out._labels, [f.id]: displayValue(f, out[f.id], sources) };
    }
    for (const [f, rows] of tables) {
      if (!Array.isArray(rows) || rows.length > 500) fail(422, '子表行数或格式无效');
      const ids = new Set();
      const old = new Map((out[f.id] || []).map((r) => [r._row, r]));
      if (node?.fixedRows?.includes(f.id) &&
        (rows.length !== old.size || rows.some((row, i) => row?._row !== out[f.id][i]._row)))
        fail(403, f.label + '：当前节点仅可修改已有行的授权列');
      out[f.id] = rows.map((r) => {
        if (!r || typeof r._row !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(r._row) || ids.has(r._row))
          fail(422, '明细行标识无效或重复');
        ids.add(r._row);
        return { ...apply(f.columns, old.get(r._row) || defaultValues(f.columns), r, f), _row: r._row };
      });
    }
    for (const [id, value] of Object.entries(input._manual || {})) {
      const rule = map.get(id).rule;
      if (!empty(value) && rule?.op === 'sum' && rule.manualWhenEmpty && out[rule.table]?.length)
        fail(422, map.get(id).label + '已有明细，请修改明细行，不能手填汇总金额');
    }
    return out;
  }
  const raw = apply(s.fields, previous, patch, null);
  const computed = calculate(s.fields, finalize ? finalize(raw) : raw, undefined, previous);
  try {
    computed.values = deriveValues(s, computed.values, previous, sources, {
      node: node?.id,
      actor: u.id,
      members: u.directory || people,
      stamp,
    });
  } catch (e) {
    fail(422, e.message);
  }
  const errors = [
    ...computed.errors,
    ...validateValues(s, node, computed.values, sources, submit, u.directory || people, previous),
  ];
  if (errors.length) fail(422, '请检查填写内容', errors);
  return computed.values;
}
export function recordList(db, u) {
  if (!u.directory) u = principal(db, u.id);
  const list = [];
  for (const row of db.prepare('SELECT * FROM records ORDER BY updated DESC').all()) {
    const s = version(db, row.form, row.ver),
      ctx = recordContext(row, s, u, { db });
    if (!ctx) continue;
    const body = JSON.parse(row.body);
    const val = visibleValues(s, ctx.node, body, ctx.fileGrants),
      history = JSON.parse(row.history);
    if (body._refs && s.fields.some((f) => body._refs[f.id] && f.mappings?.length))
      referenceView(db, u, s, val, body, sourcesFor(db, u, s, ctx.node, false, row.id));
    const label =
      (s.source?.flowVersion === 'V3' && s.fields.find((f) => f.id === 'project' && val.project)) ||
      s.fields.find((f) => (f.serial?.period === 'month'||row.form===PRODUCTION&&f.id==='planNo') && val[f.id]) ||
      s.fields.find((f) => f.type === 'text' && val[f.id]);
    list.push({
      id: row.id,
      form: row.form,
      ...(s.production?.workshop&&{workshop:true}),
      title: s.title,
      name: label ? val[label.id] : '未命名记录',
      phase: ctx.canAct || ctx.canManage || ctx.metadata('sysPhase') ? row.phase : null,
      node: ctx.metadata('sysTask') ? activeNode(s, ctx.task?.node || row.node)?.label : null,
      assigned: ctx.metadata('sysTask') ? ctx.task?.assigned || row.assigned : null,
      owner: ctx.metadata('sysCreator') ? row.owner : null,
      updated: ctx.metadata('sysUpdated') ? row.updated : null,
      canAct: ctx.canAct,
      ...(parallelFlow(s) && { pendingTasks: visibleTasks(ctx, s, body, u), taskId: ctx.task?.id }),
      returned:
        (ctx.canAct || ctx.metadata('sysPhase')) &&
        row.phase === 'draft' &&
        history.some((h) => ['撤回', '手动回退'].includes(h.action) && h.to === row.node),
      processed: history.some((h) => h.actor === u.id && h.action !== '保存'),
      copied: history.some((h) => h.copies?.some((c) => c.users.includes(u.id))),
      version: row.ver,
    });
  }
  return list;
}
export const newKey = (prefix) => prefix + '_' + randomUUID();
