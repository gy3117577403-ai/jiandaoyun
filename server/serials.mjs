import { randomUUID } from 'node:crypto';
import { dateCode } from '../shared/participants.js';
export function reserve(
  db,
  form,
  version,
  field,
  actor,
  request,
  record = null,
  stamp = new Date(),
) {
  const day = dateCode(stamp),
    r = field.serial;
  const old = db.prepare('SELECT * FROM serials WHERE actor=? AND request=?').get(actor, request);
  if (old) {
    if (old.form !== form || old.ver !== version || old.field !== field.id || old.bound !== record)
      throw Object.assign(Error('同一取号请求已用于其他单据'), { status: 409 });
    return old;
  }
  const seq = db
    .prepare(
      'SELECT COALESCE(MAX(seq),0)+1 AS next FROM serials WHERE form=? AND field=? AND day=?',
    )
    .get(form, field.id, day).next;
  const capacity = 10 ** r.digits;
  if (seq > capacity || (seq === capacity && !r.rightmost))
    throw Object.assign(Error('当日编号位数已用尽，禁止产生重复编号'), { status: 422 });
  const ticket = randomUUID(),
    value = r.prefix + day + String(seq).padStart(r.digits, '0').slice(-r.digits);
  db.prepare('INSERT INTO serials VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    ticket,
    form,
    version,
    field.id,
    day,
    seq,
    value,
    actor,
    request,
    record,
  );
  return db.prepare('SELECT * FROM serials WHERE ticket=?').get(ticket);
}
export function serialValues(f, ticket) {
  const r = f.serial,
    values = { [f.id]: ticket.value };
  for (const [id, v] of [
    [r.sequence, String(ticket.seq)],
    [r.date, ticket.day],
    [r.reset, ticket.day],
  ])
    if (id) values[id] = v;
  return values;
}
export function applyNumbers(
  db,
  { form, ver, schema, node, record, actor, request, provided, previous, patch, stamp },
) {
  let values = { ...previous };
  for (const f of schema.fields.filter((x) => x.type === 'serial' && x.serial.period !== 'month')) {
    const ticketId = provided?.[f.id],
      r = f.serial;
    const existing = values[f.id];
    if (
      (node && node.kind !== 'start') ||
      (existing &&
        !ticketId &&
        !(
          r.trigger &&
          patch[r.trigger] === r.refreshValue &&
          previous[r.trigger] !== r.refreshValue
        ))
    )
      continue;
    let row;
    if (ticketId) {
      row = db.prepare('SELECT * FROM serials WHERE ticket=?').get(ticketId);
      if (
        !row ||
        row.actor !== actor ||
        row.form !== form ||
        row.ver !== ver ||
        row.field !== f.id ||
        (row.bound && row.bound !== record)
      )
        throw Object.assign(Error('编号已失效或属于其他单据'), { status: 409 });
      // A reserved number crosses midnight only if it was already saved on this record.
      if (row.day !== dateCode(stamp) && row.value !== existing) row = null;
    }
    row ||= reserve(db, form, ver, f, actor, request + '-' + f.id, record, stamp);
    db.prepare('UPDATE serials SET bound=? WHERE ticket=?').run(record, row.ticket);
    Object.assign(values, serialValues(f, row));
  }
  return values;
}
