import {reworkOptions} from '../shared/workshop.js';
import { randomUUID } from 'node:crypto';
import { branchName } from '../shared/materials.js';
import { activeNode } from '../shared/model.js';
import { assignmentUsers } from '../shared/participants.js';
import { resolveDeadline } from './tasks.mjs';

export function installTaskTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS flow_tasks (
    id TEXT PRIMARY KEY, record TEXT NOT NULL, node TEXT NOT NULL, parent TEXT REFERENCES flow_tasks(id),
    assigned TEXT NOT NULL, status TEXT NOT NULL, rev INTEGER NOT NULL, arrived TEXT NOT NULL, returned INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS flow_tasks_record_status ON flow_tasks(record,status);
    CREATE INDEX IF NOT EXISTS flow_tasks_parent ON flow_tasks(parent);
    CREATE TABLE IF NOT EXISTS flow_field_revisions (record TEXT NOT NULL, field TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(record,field));`);
  if (!db.prepare('PRAGMA table_info(notices)').all().some((c) => c.name === 'task'))
    db.exec('ALTER TABLE notices ADD COLUMN task TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS notices_task ON notices(task)');
}

export const parallelFlow = (schema) => schema.flow.enabled && schema.flow.parallel === true;
export const openTasks = (db, record) =>
  db.prepare("SELECT * FROM flow_tasks WHERE record=? AND status='open' ORDER BY rowid").all(record);
export const getTask = (db, id) => db.prepare('SELECT * FROM flow_tasks WHERE id=?').get(id);
export const taskAssigned = (task, u) =>
  !!task && assignmentUsers(task.assigned, u.directory).includes(u.id);
export function addTask(db, record, node, parent, assigned, stamp, returned = false) {
  const id = 'task_' + randomUUID();
  db.prepare("INSERT INTO flow_tasks VALUES(?,?,?,?,?,'open',1,?,?)").run(id, record, node.id, parent, assigned, stamp, Number(returned));
  return getTask(db, id);
}

export function closeTask(db, task, status, stamp) {
  db.prepare("UPDATE flow_tasks SET status=?,rev=rev+1 WHERE id=? AND status='open'").run(status, task.id);
  clearTaskReminder(db, task.id, stamp);
}

export function clearTaskReminder(db, id, stamp) {
  db.prepare("DELETE FROM notices WHERE task=? AND kind='reminder' AND due>? AND seen=0").run(id, stamp);
}

export function ancestors(db, task) {
  const visited = [];
  let parent = task?.parent;
  while (parent) {
    const next = getTask(db, parent);
    if (!next || next.record !== task.record) break;
    visited.push(next);
    parent = next.parent;
  }
  return visited;
}

export function backTasks(db, task, schema) {
  if(schema.production?.workshop){
    if(!task||!['inspect','spray'].includes(task.node))return [];
    // A join has one physical parent. The other finished branch is an equally
    // valid repair target, but only from this same production record.
    const values=JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(task.record).body);
    const previous=db.prepare("SELECT * FROM flow_tasks WHERE record=? AND node=? AND status='done' ORDER BY rowid DESC LIMIT 1");
    return reworkOptions(schema,task.node,values).map(node=>previous.get(task.record,node)).filter(Boolean);
  }
  if(schema.kit&&task&&!['deliver','archive'].includes(task.node)&&
    db.prepare('SELECT 1 FROM kit_cabinets WHERE shipping=? AND (outbound IS NOT NULL OR posted IS NOT NULL) LIMIT 1').get(task.record))return [];
  if(schema.shipping&&task&&!['deliver','directDeliver','archive','directArchive'].includes(task.node)&&
    db.prepare('SELECT 1 FROM shipping_entries WHERE doc=? LIMIT 1').get(task.record))return [];
  const rule = activeNode(schema, task?.node)?.actions?.back;
  if (!rule) return [];
  const path = ancestors(db, task);
  if (rule === 'previous') return path.slice(0, 1);
  return path.filter((candidate, i) => rule.includes(candidate.node) &&
    path.findIndex((source) => source.node === candidate.node) === i);
}

export function openDescendants(db, record, ancestor) {
  return db.prepare(`WITH RECURSIVE downstream(id) AS (
    SELECT id FROM flow_tasks WHERE parent=? AND record=?
    UNION ALL SELECT t.id FROM flow_tasks t JOIN downstream d ON t.parent=d.id WHERE t.record=?
  ) SELECT t.* FROM flow_tasks t JOIN downstream d ON d.id=t.id WHERE status='open'`).all(ancestor, record, record);
}

export function taskSummary(task, schema, values, canAct) {
  const node = activeNode(schema, task.node);
  const lane=values._materialEdits?.[task.id]?.branch;
  return { id: task.id, node: task.node, label: lane?branchName(lane)+'补正':node.label, assigned: task.assigned, rev: task.rev,
    returned: Boolean(task.returned), deadline: resolveDeadline(node, values, task.arrived), canAct };
}
