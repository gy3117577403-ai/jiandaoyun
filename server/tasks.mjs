import { people, access, activeNode, conditionMatches } from '../shared/model.js';
import { assignmentUsers, recipients } from '../shared/participants.js';
export function copyRecipients(s, depart, to, owner, values, members = people) {
  const copies = [];
  for (const e of s.flow.edges.filter(
    (e) => depart && !e.disabled && e.from === depart.id && activeNode(s, e.to)?.kind === 'cc',
  )) {
    if (!conditionMatches(s, e.when, values, owner)) continue;
    const n = activeNode(s, e.to);
    copies.push({
      node: n.id,
      users: recipients(n.assign.targets, owner, values, members),
      label: n.label,
    });
  }
  if (to?.cc?.length)
    copies.push({
      node: to.id,
      users: recipients(to.cc, owner, values, members),
      label: to.label + '抄送',
    });
  return copies.filter((c) => c.users.length);
}
export function canWithdraw(row, s, u) {
  if (!row || s.flow.withdraw !== 'start' || row.owner !== u.id || row.phase !== 'active')
    return false;
  const start = s.flow.nodes.find((n) => n.kind === 'start'),
    history = JSON.parse(row.history);
  const lastStart = history.findLastIndex((e) => e.from === start.id && e.action === '提交');
  return (
    lastStart >= 0 &&
    !history.slice(lastStart + 1).some((e) => e.action !== '通知' && e.from !== start.id)
  );
}
export function backOptions(n, s, history) {
  const available = n?.actions?.back;
  if (!available) return [];
  if (Array.isArray(available)) return available;
  const arrival = history.findLast(
    (e) => e.to === n.id && e.from !== e.to && ['提交', '手动回退'].includes(e.action),
  );
  if (arrival?.from) return [arrival.from];
  return [];
}
export function resolveDeadline(n, values, stamp) {
  const d = n?.deadline;
  if (!d) return null;
  const v =
    d.mode === 'after'
      ? new Date(new Date(stamp).getTime() + d.hours * 3600000)
      : values[d.field]
        ? new Date(values[d.field] + (values[d.field].length === 10 ? 'T00:00:00' : '') + '+08:00')
        : null;
  return v && Number.isFinite(v.getTime()) ? v.toISOString() : null;
}
export function scheduleTask(
  db,
  { record, rev, schema, node, assignment, owner, values, stamp, arrivedAt = stamp, copies, entered, departed, task = null, members = people },
) {
  if (departed)
    db.prepare("DELETE FROM notices WHERE record=? AND kind='reminder' AND due>? AND seen=0").run(
      record,
      stamp,
    );
  const insert = db.prepare(
    'INSERT OR IGNORE INTO notices(record,rev,node,actor,kind,label,due,channel,seen,task) VALUES(?,?,?,?,?,?,?,?,0,?)',
  );
  for (const c of copies)
    for (const id of c.users) insert.run(record, rev, c.node, id, 'cc', c.label, stamp, '站内', null);
  if (!entered || !node || node.kind === 'end') return;
  const staff = assignmentUsers(assignment, members),
    due = resolveDeadline(node, values, arrivedAt);
  for (const id of staff)
    insert.run(record, rev, node.id, id, 'task', node.label + '待办理', stamp, '站内', task);
  if (!due) return;
  for (const r of node.deadline.reminders) {
    const time = new Date(new Date(due).getTime() - r.minutes * 60000).toISOString();
    // Old advance warnings should not flood a newly arrived, already overdue task.
    if (time < stamp && (r.minutes > 0 || arrivedAt !== stamp)) continue;
    for (const id of recipients(r.targets, owner, values, members, staff))
      insert.run(
        record,
        rev,
        node.id,
        id,
        'reminder',
        r.message || node.label + '处理提醒',
        time,
        schema.flow.channels?.dingtalk ? '站内 · 钉钉待接入' : '站内',
        task,
      );
  }
}
export function unionReadNode(s, nodes) {
  const permissions = {};
  for (const f of s.fields) {
    permissions[f.id] = nodes.some((n) => access(s, n, f) !== 'hide') ? 'read' : 'hide';
    for (const c of f.columns || [])
      permissions[c.id] = nodes.some((n) => access(s, n, c, f) !== 'hide') ? 'read' : 'hide';
  }
  return { kind: 'stage', defaultPermission: 'hide', permissions };
}
