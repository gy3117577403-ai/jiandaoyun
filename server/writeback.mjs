import { access, fieldShown } from '../shared/model.js';
import { a1PendingWriteback, canTakeWriteback, writebackField, writebackValue } from '../shared/writeback.js';
import { principal } from './accounts.mjs';
import { permitsField } from './policy.mjs';
import { ancestors, getTask, parallelFlow } from './parallel-tasks.mjs';
import { fail, recordContext, version } from './store.mjs';

export function installWritebackTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS writeback_links (
    source TEXT PRIMARY KEY REFERENCES records(id),
    target TEXT NOT NULL REFERENCES records(id), field TEXT NOT NULL,
    original TEXT NOT NULL, task TEXT, path_index INTEGER NOT NULL,
    UNIQUE(target,field)
  );
  CREATE TABLE IF NOT EXISTS writeback_events (
    id INTEGER PRIMARY KEY, form TEXT NOT NULL, version INTEGER NOT NULL,
    source TEXT NOT NULL, source_rev INTEGER NOT NULL,
    target TEXT NOT NULL, target_form TEXT NOT NULL, target_rev INTEGER NOT NULL,
    field TEXT NOT NULL, action TEXT NOT NULL, node TEXT NOT NULL, task TEXT,
    actor TEXT NOT NULL, at TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL,
    UNIQUE(source, source_rev, action)
  );
  CREATE INDEX IF NOT EXISTS writeback_events_form ON writeback_events(form,id);`);
}

export function installA1WritebackDraft(db, stamp) {
  const key = 'a1-pending-quote-writeback';
  if (db.prepare('SELECT 1 FROM studio_updates WHERE id=?').get(key)) return;
  const entry = db.prepare("SELECT * FROM forms WHERE id='a1-contract'").get();
  if (!entry || entry.published < 3) return;
  const draft = JSON.parse(entry.draft);
  if (Object.hasOwn(draft, 'writeback') || draft.source?.flowVersion !== 'V26' ||
    !draft.fields.some((f) => f.id === 'quoteRef' && f.type === 'lookup' && f.source === 'quote')) return;
  draft.writeback = { ...a1PendingWriteback };
  db.prepare("UPDATE forms SET draft=?,rev=rev+1,updated=? WHERE id='a1-contract'").run(JSON.stringify(draft), stamp);
  db.prepare('INSERT INTO studio_updates VALUES(?,?)').run(key, stamp);
}

function targetRecord(db, id, lookup, field) {
  const row = db.prepare('SELECT * FROM records WHERE id=? AND form=?').get(id, lookup.source);
  if (!row) fail(409, '关联回写目标记录不存在');
  const schema = version(db, row.form, row.ver);
  const status = schema.fields.find((f) => f.id === field);
  if (!schema.flow.enabled || !writebackField(status))
    fail(409, '关联记录的发布版本缺少有效的回写目标字段');
  return { row, schema, status, data: JSON.parse(row.body) };
}

function confirmReference(db, target, lookup, owner, members) {
  const { row, schema } = target;
  if (!members.some((member) => member.id === owner && member.active))
    fail(403, '合同发起人已停用，无法核验原引用权限');
  const reader = principal(db, owner);
  const ctx = recordContext(row, schema, reader, { db });
  const display = schema.fields.find((f) => f.id === lookup.display);
  if (!ctx || !display || access(schema, ctx.node, display) === 'hide' ||
    !permitsField(ctx.referenceGrants, display.id, true))
    fail(403, '合同发起人已没有引用这条报价的权限');
  if (!JSON.parse(row.history).some((h) => h.action === '提交'))
    fail(409, '关联记录尚未提交，无法回写');
}

function snapshot(data, field) {
  return JSON.stringify([Object.hasOwn(data, field), data[field] ?? null]);
}

function updateStatus(db, command, target, to, action) {
  const { schema, form, ver, record, rev, node, task, user, stamp } = command;
  const rule = schema.writeback;
  const { row, status, data } = target;
  const id = status.id;
  const before = snapshot(data, id);
  const [present, value] = JSON.parse(to);
  if (present) data[id] = value;
  else delete data[id];

  const targetRev = row.rev + 1;
  const changed = db.prepare('UPDATE records SET body=?,rev=?,updated=? WHERE id=? AND rev=?')
    .run(JSON.stringify(data), targetRev, rule.touchUpdated ? stamp : row.updated, row.id, row.rev);
  if (changed.changes !== 1) fail(409, '关联记录已变化，请重新打开后办理');
  if (parallelFlow(target.schema)) {
    db.prepare('INSERT INTO flow_field_revisions VALUES(?,?,?) ON CONFLICT(record,field) DO UPDATE SET rev=excluded.rev')
      .run(row.id, id, targetRev);
  }
  db.prepare(`INSERT INTO writeback_events
    (form,version,source,source_rev,target,target_form,target_rev,field,action,node,task,actor,at,before,after)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(form, ver, record, rev, row.id, row.form, targetRev, id, action, node || 'end', task || null,
      user.id, stamp, before, to);
}

function returnsAcrossTrigger(db, binding, command) {
  if (!command.returnTo) return false;
  if (binding.task && command.returnTo.task) {
    const trigger = getTask(db, binding.task);
    return binding.task === command.returnTo.task ||
      ancestors(db, trigger).some((task) => task.id === command.returnTo.task);
  }
  return binding.path_index > command.returnTo.pathIndex;
}

// The caller holds the same transaction that writes the contract, tasks and request receipt.
export function applyRelatedWriteback(db, command) {
  const { schema, action, node, finished, data, record } = command;
  const rule = schema.writeback;
  if (rule?.enabled !== true) return;
  const lookup = schema.fields.find((f) => f.id === rule.lookup && f.type === 'lookup');
  const linked = fieldShown(lookup, data) && data._refs?.[lookup.id];
  const selected = linked && linked.record === data[lookup.id] && linked.form === lookup.source ? linked.record : null;
  const binding = db.prepare('SELECT * FROM writeback_links WHERE source=?').get(record);
  if (binding) {
    if (rule.returnMode === 'restore' && returnsAcrossTrigger(db, binding, command)) {
      const target = targetRecord(db, binding.target, lookup, binding.field);
      if (target.data[binding.field] !== rule.value)
        fail(409, '关联报价状态已变化，无法自动恢复。请核对后重试');
      updateStatus(db, command, target, binding.original, 'restore');
      db.prepare('DELETE FROM writeback_links WHERE source=?').run(record);
      return;
    }
    if (selected !== binding.target) fail(409, '当前关联已回写并占用，请按配置回退释放后再更换');
    return;
  }
  if (!selected || action !== 'submit' ||
    !(rule.event === 'submit' ? node === rule.node : rule.event === 'finish' && finished)) return;

  const target = targetRecord(db, selected, lookup, rule.field);
  confirmReference(db, target, lookup, command.owner, command.user.directory);
  if (db.prepare('SELECT 1 FROM writeback_links WHERE target=? AND field=?').get(selected, rule.field))
    fail(409, '该报价已被其他合同占用，请重新选择');
  if (!canTakeWriteback(rule, target.data[rule.field]))
    fail(409, '关联报价状态已变化，请核对后再办理');
  if (!writebackValue(target.status, rule.value))
    fail(409, '关联记录的历史发布版不支持配置的写入值');
  db.prepare('INSERT INTO writeback_links VALUES(?,?,?,?,?,?)')
    .run(record, selected, rule.field, snapshot(target.data, rule.field), command.task || null, command.pathIndex);
  updateStatus(db, command, target, JSON.stringify([true, rule.value]), 'apply');
}

export function recentWritebackEvents(db, form) {
  return db.prepare('SELECT * FROM writeback_events WHERE form=? ORDER BY id DESC LIMIT 50').all(form)
    .map(({ before, after, ...event }) => ({ ...event, before: JSON.parse(before)[1], after: JSON.parse(after)[1] }));
}
