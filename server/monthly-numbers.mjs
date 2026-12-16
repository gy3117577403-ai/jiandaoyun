import { randomUUID } from 'node:crypto';
import { numberContext } from '../shared/registration.js';

function reject(status, message) {
  throw Object.assign(Error(message), { status });
}

export function checkBinding({ prefix, period }) {
  if (!period) reject(422, '登记日期无效，无法确定取号月份');
  if (!prefix) reject(422, '请先选择已维护合同编号代码的供方');
  if (prefix.length > 40 || /[\x00-\x1f\x7f]/.test(prefix)) reject(422, '供方合同编号代码无效');
}

export function reserveMonthly(db, { form, ver, field, actor, request, record, binding }) {
  const rule = field.serial;
  const { prefix, period } = binding;
  checkBinding(binding);
  const old = db.prepare('SELECT * FROM monthly_serials WHERE actor=? AND request=?').get(actor, request);
  if (old) {
    if (old.form !== form || old.ver !== ver || old.field !== field.id || old.bound !== record ||
      old.group_id !== rule.group || old.period !== period || old.prefix !== prefix)
      reject(409, '取号条件已经变化，请重新生成编号');
    return old;
  }
  const max = db.prepare(`SELECT MAX(
    COALESCE((SELECT MAX(seq) FROM monthly_serials WHERE group_id=? AND period=?), 0),
    COALESCE((SELECT MAX(highest) FROM monthly_number_baselines WHERE group_id=? AND period=?), 0)
  ) AS current`).get(rule.group, period, rule.group, period).current;
  const limit = 10 ** rule.digits;
  const ym = period.slice(2).replace('-', '');
  const legacy = db.prepare('SELECT 1 FROM records WHERE form=? AND json_extract(body,?)=? LIMIT 1');
  const inUse = db.prepare('SELECT 1 FROM monthly_serials WHERE group_id=? AND value=?');
  for (let seq = max + 1; seq < limit; seq += 1) {
    const value = prefix + '-' + ym + String(seq).padStart(rule.digits, '0');
    if (legacy.get(form, '$.' + field.id, value) || inUse.get(rule.group, value)) continue;
    const ticket = randomUUID();
    db.prepare(`INSERT INTO monthly_serials
      (ticket,form,ver,field,group_id,period,prefix,seq,value,actor,request,bound)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      ticket, form, ver, field.id, rule.group, period, prefix, seq, value, actor, request, record,
    );
    return { ticket, seq, value, period, prefix };
  }
  reject(422, '该编号组当月序号已用尽，请检查月度基线或编号位数');
}

export function monthlyValues(field, issued) {
  const rule = field.serial;
  const ym = issued.period?.slice(2).replace('-', '') || '';
  const values = { [field.id]: issued.value };
  for (const [id, value] of [
    [rule.sequence, issued.seq == null ? '' : String(issued.seq)],
    [rule.date, ym],
    [rule.key, ym ? ym + String(issued.seq) : ''],
  ]) if (id) values[id] = value;
  return values;
}

export function applyMonthlyNumbers(db, data, args) {
  const { form, ver, schema, node, record, actor, request, provided, previous, patch, phase, submit } = args;
  if (phase === 'stored' || (node && node.kind !== 'start')) return data;
  for (const field of schema.fields.filter((f) => f.type === 'serial' && f.serial.period === 'month')) {
    const rule = field.serial;
    const binding = numberContext(rule, data);
    const before = numberContext(rule, previous);
    const same = before.prefix === binding.prefix && before.period === binding.period;
    const ticket = provided?.[field.id];
    const refresh = rule.trigger && patch[rule.trigger] === rule.refreshValue && previous[rule.trigger] !== rule.refreshValue;
    if (previous[field.id] && same && !ticket && !refresh) continue;
    if (!binding.prefix && !submit && !ticket && !refresh) {
      Object.assign(data, monthlyValues(field, { value: '' }));
      continue;
    }
    checkBinding(binding);
    let issued;
    if (ticket) {
      issued = db.prepare('SELECT * FROM monthly_serials WHERE ticket=?').get(ticket);
      if (!issued || issued.form !== form || issued.ver !== ver || issued.field !== field.id || issued.actor !== actor ||
        issued.group_id !== rule.group || (issued.bound && issued.bound !== record))
        reject(409, '编号已失效或属于其他单据，请重新生成');
      if (issued.prefix !== binding.prefix) reject(409, '供方合同编码已变化，请重新生成编号');
      const floor = db.prepare('SELECT MAX(highest) AS seq FROM monthly_number_baselines WHERE group_id=? AND period=?').get(rule.group, binding.period).seq;
      if (issued.period !== binding.period || (!issued.bound && issued.seq <= floor)) issued = null;
      if (issued && db.prepare('SELECT 1 FROM records WHERE form=? AND id<>? AND json_extract(body,?)=?').get(form, record, '$.' + field.id, issued.value))
        reject(409, '编号已被旧合同占用，请重新生成');
    }
    issued ||= reserveMonthly(db, { form, ver, field, actor, request: request + '-' + field.id, record, binding });
    db.prepare('UPDATE monthly_serials SET bound=? WHERE ticket=?').run(record, issued.ticket);
    Object.assign(data, monthlyValues(field, issued));
  }
  return data;
}

export function listBaselines(db, group) {
  return db.prepare('SELECT form,period,highest,stamp FROM monthly_number_baselines WHERE group_id=? ORDER BY period DESC,form').all(group);
}

export function setBaseline(db, group, { form, period, highest }, actor, stamp) {
  if (typeof form !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,99}$/.test(form) ||
    typeof period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ||
    !Number.isSafeInteger(highest) || highest < 0 || highest > 99999999)
    reject(422, '请填写有效的表单标识、月份和最大已用序号');
  const current = db.prepare('SELECT highest FROM monthly_number_baselines WHERE group_id=? AND period=? AND form=?').get(group, period, form);
  if (current && highest < current.highest) reject(409, '编号基线只能增加，避免历史号码被重新分配');
  db.prepare(`INSERT INTO monthly_number_baselines VALUES (?,?,?,?,?,?)
    ON CONFLICT(group_id,period,form) DO UPDATE SET highest=excluded.highest,actor=excluded.actor,stamp=excluded.stamp`)
    .run(group, form, period, highest, actor, stamp);
  return listBaselines(db, group);
}
