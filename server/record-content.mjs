import { applyNumbers } from './serials.mjs';
import { applyMonthlyNumbers } from './monthly-numbers.mjs';
import { fail, prepareValues, sourcesFor } from './store.mjs';
import { quoteSchema } from '../shared/quote-directory.js';
import { amountIssues } from '../shared/quote-amounts.js';
import { access, empty, fieldShown } from '../shared/model.js';
import { hasRole } from '../shared/participants.js';

export function recordContent(db, { form, ver, schema, node, permissionNode, record, user, body, previous, stamp, phase, submitted }) {
  const numbering = {
    form, ver, schema, node, record, actor: user.id, request: body.requestId,
    provided: body.tickets, previous, patch: body.values || {}, stamp,
  };
  const submit = body.action === 'submit';
  const sources = sourcesFor(db, user, schema, permissionNode, true, record);
  const data = prepareValues(db, schema, permissionNode,
    applyNumbers(db, numbering), numbering.patch,
    sources, user, submit, stamp,
    (raw) => applyMonthlyNumbers(db, raw, { ...numbering, phase, submit }));
  if (form === 'quote' && node?.id==='track' && data.result!=='lost') delete data.competitorPrice;
  if (form === 'quote' && quoteSchema(schema) && submit) {
    // A restricted field must not become a way to skip a required node decision.
    const missing = (f, values, parent) => f.required && access(schema,node,f,parent) === 'edit' &&
      fieldShown(f,values) && empty(values[f.id]);
    const required = schema.fields.some(f => missing(f,data) || (f.type === 'table' &&
      (data[f.id] || []).some(r => f.columns.some(c => missing(c,r,f)))));
    if (required) fail(422,'该节点有未填写的必填项，请核对字段授权');
    const amounts = amountIssues(schema, node?.id, data);
    if (amounts.length) fail(422, '报价金额校验未通过', amounts);
    if (node?.kind === 'start') {
      if (!submitted && phase === 'draft') {
        for (const field of schema.fields.filter(f => ['customer','issuer'].includes(f.id) && f.type === 'lookup')) {
          if (data[field.id] && !sources[field.source]?.rows.some(r => r.id === data[field.id]))
            fail(422,field.label + '已停用或不可引用，请重新选择后提交');
        }
      }
      const people = user.directory;
      const person = (id, role, title) => people.find(p => p.active && p.id === id && hasRole(p,role)) ||
        fail(422,title + '未绑定、已停用或岗位不符，请核对人员资料');
      person(data.owner,'sales','客户所属业务员');
      person(data.estimator,'cost','成本核算人');
      const approver = person(data.approver,'approval','报价批准人');
      if (people.filter(p => p.active && hasRole(p,'approval') && p.name === approver.name).length > 1)
        fail(422,'批准人同名，无法按业务员登记匹配，请先区分姓名');
      const aux = schema.fields.find(f => f.id === 'secondApprover')?.derive;
      if (aux?.op === 'catalogMatch' && aux.catalog === 'salesRegistry') {
        const registered = sources.salesRegistry?.rows.filter(r => r.values[aux.match] === data[aux.field]) || [];
        if (registered.length > 1) fail(422,'批准人匹配多条登记，请核对业务员登记');
        data.secondApprover = registered[0]?.values[aux.result] || '';
        if (registered.length && (!data.secondApprover || data.secondApprover === approver.id))
          fail(422,'备用批准人缺失或与指定人重复，请核对业务员登记');
        if (data.secondApprover) person(data.secondApprover,'approval','备用批准人');
      }
    }
  }
  for (const f of schema.fields.filter((f) => f.unique && f.type === 'text' && data[f.id])) {
    const duplicate = db.prepare('SELECT 1 FROM records WHERE form=? AND id<>? AND json_extract(body,?)=? LIMIT 1')
      .get(form, record, '$.' + f.id, data[f.id]);
    if (duplicate) fail(422, f.label + '已使用，请核对编号');
  }
  return data;
}

export function recordedChanges(schema, previous, data) {
  return schema.fields.flatMap((field) => {
    if (field.rule?.op === 'sum' && field.rule.manualWhenEmpty) {
      const from = previous[field.id] || null;
      const to = data[field.id] || null;
      if (from === to && previous._manual?.[field.id] === data._manual?.[field.id]) return [];
      return [{ field: field.id, label: field.label, from, to,
        amount: data._manual?.[field.id] != null ? '手填' : to == null ? '清空' : '汇总' }];
    }
    const manual = field.allowOverride;
    if (!manual && field.serial?.period !== 'month') return [];
    const from = manual ? previous._manual?.[field.id] : previous[field.id];
    const to = manual ? data._manual?.[field.id] : data[field.id];
    if (String(from ?? '') === String(to ?? '')) return [];
    return [{ field: field.id, label: field.label, from: from ?? null, to: to ?? null,
      ...(manual ? {} : { number: true }) }];
  });
}
