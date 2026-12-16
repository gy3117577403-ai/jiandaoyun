import { hasRole } from './participants.js';
import Decimal from 'decimal.js';
import {paperIssues} from './quote-paper.js';
import {
  fieldTypes,
  roles,
  people,
  empty,
  numeric,
  choice,
  cycleOrder,
  access,
  allFields,
  fieldShown,
  conditionFields,
} from './model.js';
import { candidate } from './registration.js';
import {checkKit} from './kit.js';
import {checkShipping} from './shipping.js';
import {checkStock} from './stock.js';
import {checkProduction} from './production.js';
import { checkMaterials } from './materials.js';
import { checkDesignRule } from './design-confirm.js';
import { checkOrderRule } from './order-rule.js';
import { checkWriteback } from './writeback.js';
import { ruleError } from './quote-control.js';
import { amountConfigError } from './quote-amounts.js';

const safe = (id) =>
  typeof id === 'string' && /^[A-Za-z][\w-]{0,99}$/.test(id) && !(id in Object.prototype);
const compatible = (a, b) =>
  a &&
  b &&
  (a.type === b.type ||
    (['text', 'memo'].includes(b.type) && a.type !== 'table' && a.type !== 'file') ||
    (numeric(a) && ['number', 'money'].includes(b.type)));
export function checkSchema(s, catalogs = {}, members = people, formId) {
  const errors = [];
  if (
    !s ||
    !Array.isArray(s.fields) ||
    !Array.isArray(s.tabs) ||
    !s.flow ||
    !Array.isArray(s.flow.nodes) ||
    !Array.isArray(s.flow.edges)
  )
    return ['表单配置不完整'];
  errors.push(...paperIssues(s));
  if (!s.title?.trim()) errors.push('请填写表单名称');
  if (!s.fields.length) errors.push('请至少添加一个字段');
  if (!s.tabs.length) errors.push('请至少添加一个页签');
  errors.push(...checkWriteback(s, catalogs, formId));
  errors.push(...checkOrderRule(s, formId));
  errors.push(...checkDesignRule(s,formId));
  errors.push(...checkMaterials(s,formId));
  errors.push(...checkProduction(s,formId),...checkStock(s,formId),...checkShipping(s,formId),...checkKit(s,formId));
  const seen = new Set();
  function idCheck(item, name) {
    if (!safe(item.id) || seen.has(item.id)) errors.push(name + ' 的标识重复或无效');
    seen.add(item.id);
  }
  for (const t of s.tabs) {
    idCheck(t, '页签');
    if (!t.title?.trim()) errors.push('页签名称为空');
  }
  const tabIds = new Set(s.tabs.map((t) => t.id));
  const map = new Map(s.fields.map((f) => [f.id, f]));
  function checkFields(fields, parent) {
    try {
      cycleOrder(fields);
    } catch (e) {
      errors.push(e.message);
    }
    const local = new Map(fields.map((f) => [f.id, f]));
    for (const f of fields) {
      const name = (parent ? parent.label + ' / ' : '') + (f.label || '未命名字段');
      idCheck(f, name);
      if (!f.label?.trim()) errors.push(name + '：请填写名称');
      if (f.visibility && !['edit', 'read', 'hide'].includes(f.visibility)) errors.push(name + '：默认字段权限无效');
      if (f.initial && !(f.initial === 'now' && f.type === 'date' || f.initial === 'actor' && f.type === 'member'))
        errors.push(name + '：系统默认值无效');
      if (f.visibleWhen && (!['all', 'any'].includes(f.visibleWhen.mode) ||
        !Array.isArray(f.visibleWhen.conditions) || !f.visibleWhen.conditions.length ||
        f.visibleWhen.conditions.some((c) => c.field === f.id || !local.get(c.field)?.options?.some((o) => o.id === c.value))))
        errors.push(name + '：显隐条件或选项无效');
      if (f.unique && (parent || f.type !== 'text'))
        errors.push(name + '：唯一值仅可设置在主表单行文本字段');
      if (!Object.hasOwn(fieldTypes, f.type)) errors.push(name + '：未知字段类型');
      if (!parent && !tabIds.has(f.tab)) errors.push(name + ' 的页签已删除');
      if (
        f.type === 'file' &&
        f.maxFiles != null &&
        (!Number.isInteger(f.maxFiles) || f.maxFiles < 1 || f.maxFiles > 50)
      )
        errors.push(name + '：附件数量上限须为 1–50 的整数');
      if (
        f.type === 'file' &&
        f.maxMB != null &&
        (!Number.isInteger(f.maxMB) || f.maxMB < 1 || f.maxMB > 500)
      )
        errors.push(name + '：附件上限须为 1–500 MB 的整数');
      if (parent && f.type === 'serial') errors.push(name + '：每日编号须放在主表');
      if (numeric(f)) {
        if (!Number.isInteger(f.precision) || f.precision < 0 || f.precision > 8)
          errors.push(name + '：小数位应为 0–8');
        if (f.roundTo != null && (!Number.isInteger(f.roundTo) || f.roundTo < 0 || f.roundTo > 8))
          errors.push(name + '：实际舍入位数应为 0–8');
        for (const k of ['min', 'max', 'default'])
          if (!empty(f[k]))
            try {
              if (!new Decimal(f[k]).isFinite()) throw Error();
            } catch {
              errors.push(name + '：数值属性无效');
            }
        try {
          if (!empty(f.min) && !empty(f.max) && new Decimal(f.min).gt(f.max))
            errors.push(name + '：最小值超过最大值');
        } catch {}
      }
      if (choice(f)) {
        const opts = f.options || [];
        if (
          !opts.length ||
          opts.some((o) => !safe(o.id) || !o.label?.trim()) ||
          new Set(opts.map((o) => o.id)).size !== opts.length
        )
          errors.push(name + '：选项不完整或标识重复');
        if (!empty(f.default) && !opts.some((o) => o.id === f.default))
          errors.push(name + '：默认选项已删除');
      }
      if (f.type === 'member' && f.memberRole && !Object.hasOwn(roles, f.memberRole))
        errors.push(name + '：成员范围无效');
      if (f.type === 'table') {
        if (parent || !Array.isArray(f.columns) || !f.columns.length)
          errors.push(name + '：子表至少需要一列，且仅支持一层明细');
        else checkFields(f.columns, f);
        if (f.batchFrom && local.get(f.batchFrom)?.type !== 'number')
          errors.push(name + '：批量行数来源无效');
        if (f.copyColumns && (!Array.isArray(f.copyColumns) || f.copyColumns.some((id) =>
          !f.columns?.some((c) => c.id === id && c.type !== 'file'))))
          errors.push(name + '：复制明细的列无效');
      }
      if (f.type === 'formula') {
        const r = f.rule || {};
        if (r.op === 'sum') {
          const t = local.get(r.table);
          if (parent || t?.type !== 'table' || !numeric(t.columns?.find((c) => c.id === r.column)))
            errors.push(name + '：汇总来源子表或数值列已失效');
        } else if (
          !['multiply', 'add', 'subtract', 'divide', 'percent'].includes(r.op) ||
          !numeric(local.get(r.a)) ||
          !numeric(local.get(r.b)) ||
          (r.fallback && !numeric(local.get(r.fallback)))
        )
          errors.push(name + '：计算公式引用的数值字段不存在');
      }
      if (f.type === 'lookup') {
        const source = catalogs[f.source]?.schema;
        if (
          f.referenceFields &&
          (!Array.isArray(f.referenceFields) ||
            f.referenceFields.some(
              (id) =>
                !source?.fields.some(
                  (c) => c.id === id && !['heading', 'lookup', 'table'].includes(c.type),
                ),
            ))
        )
          errors.push(name + '：关联展示字段已删除或类型无效');
        if (
          f.enabledWhen &&
          !local.get(f.enabledWhen.field)?.options?.some((o) => o.id === f.enabledWhen.value)
        )
          errors.push(name + '：关联启用条件或选项已删除');
        if ((parent && !source?.catalog) || (!source?.catalog && !source?.flow?.enabled))
          errors.push(name + '：请选择已发布的关联资料表或流程表');
        if (
          !source?.fields.some(
            (c) => c.id === f.display && !['table', 'file', 'heading', 'lookup'].includes(c.type),
          )
        )
          errors.push(name + '：显示字段不存在');
        const targets = new Set();
        for (const m of f.mappings || []) {
          const target = local.get(m.to);
          if (
            !target ||
            !compatible(
              source?.fields.find((c) => c.id === m.from),
              target,
            ) ||
            ['table', 'file', 'formula', 'lookup', 'serial', 'heading'].includes(target.type) ||
            !['replace', 'empty'].includes(m.mode || 'replace') ||
            targets.has(m.to)
          )
            errors.push(name + '：带出字段或目标字段无效');
          targets.add(m.to);
        }
        if (f.catalogFilter && (!source?.catalog || !source.fields.some((c) =>
          c.id === f.catalogFilter.field && c.options?.some((o) => o.id === f.catalogFilter.value))))
          errors.push(name + '：关联资料表的候选过滤条件无效');
        for (const m of f.tableMappings || []) {
          const sourceTable = source?.fields.find((c) => c.id === m.from && c.type === 'table');
          const target = local.get(m.to);
          const columns = Array.isArray(m.columns) ? m.columns : [];
          if (parent || !source?.catalog || !sourceTable || target?.type !== 'table' || targets.has(m.to) ||
            !columns.length || new Set(columns.map((c) => c.to)).size !== columns.length ||
            columns.some((c) => {
              const from = sourceTable.columns?.find((x) => x.id === c.from);
              const to = target.columns?.find((x) => x.id === c.to);
              return !from || !to || !['text', 'memo', 'number', 'money', 'date', 'member'].includes(from.type) ||
                !['text', 'memo', 'number', 'money', 'date', 'member'].includes(to.type) || !compatible(from, to);
            })) errors.push(name + '：明细带出字段或目标列无效');
          targets.add(m.to);
        }
      }
      if (parent && f.derive) {
        const d = f.derive;
        if (d.op === 'catalogText') {
          const catalog = catalogs[d.catalog]?.schema;
          if (f.type !== 'text' || !local.get(d.field) || !catalog?.catalog ||
            !catalog.fields.some((c) => c.id === d.match && c.type === 'text') ||
            !catalog.fields.some((c) => c.id === d.result && c.type === 'text') ||
            (d.trigger && !local.get(d.trigger)?.options?.some((o) => o.id === d.value)))
            errors.push(name + '：联动资料匹配字段或带出字段无效');
        } else if (d.op === 'lineCode') {
          if (f.type !== 'text' || !['serial', 'text'].includes(map.get(d.field)?.type) || map.get(d.start)?.type !== 'number')
            errors.push(name + '：行号编码引用无效');
        } else if (d.op === 'optionNumber') {
          if (f.type !== 'number' || !local.get(d.field)?.options?.some((o) => o.id === d.value) ||
            [d.yes, d.no].some((v) => empty(v) || !Number.isFinite(Number(v))))
            errors.push(name + '：选项数值规则无效');
        } else if (d.op === 'datePart') {
          if (f.type !== 'text' || local.get(d.field)?.type !== 'date') errors.push(name + '：取日期来源无效');
        } else if (d.op === 'rowText') {
          if (f.type !== 'text' || !Array.isArray(d.parts) || !d.parts.length ||
            d.parts.some((id) => !local.has(id) || local.get(id)?.derive?.op === 'rowText') ||
            (d.prefixField && !['serial', 'text'].includes(map.get(d.prefixField)?.type)) ||
            (d.trigger && !local.get(d.trigger)?.options?.some((o) => o.id === d.value)))
            errors.push(name + '：明细组合文本来源无效');
        } else if (!(d.op === 'rowPosition' && f.type === 'number' || d.op === 'rowIdentity' && f.type === 'text'))
          errors.push(name + '：明细联动规则无效');
      }
    }
  }
  checkFields(s.fields, null);
  for (const f of s.fields) {
    if (f.type === 'serial') {
      const r = f.serial || {};
      if (
        typeof r.prefix !== 'string' ||
        r.prefix.length > 12 ||
        !Number.isInteger(r.digits) ||
        r.digits < 1 ||
        r.digits > 8
      )
        errors.push(f.label + '：编号前缀或位数无效');
      for (const [id, type] of [
        [r.sequence, 'number'],
        [r.date, 'text'],
        [r.reset, 'text'],
        [r.key, 'text'],
      ])
        if (id && map.get(id)?.type !== type) errors.push(f.label + '：编号辅助字段失效');
      if (r.period && !['day', 'month'].includes(r.period)) errors.push(f.label + '：编号周期无效');
      if (r.period === 'month') {
        const lookup = map.get(r.prefixLookup);
        const prefix = map.get(r.prefixField);
        if (typeof r.group !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(r.group) ||
          map.get(r.dateField)?.type !== 'date' || prefix?.type !== 'text' || !prefix.system ||
          lookup?.type !== 'lookup' || !catalogs[lookup.source]?.schema.catalog ||
          !lookup.mappings?.some((m) => m.to === prefix.id && m.mode !== 'empty'))
          errors.push(f.label + '：月编号需配置编号组、日期和供方资料带出的系统前缀');
        if (r.rightmost) errors.push(f.label + '：月序号不可截断');
      }
      if (
        r.trigger &&
        (!choice(map.get(r.trigger)) ||
          !map.get(r.trigger).options.some((o) => o.id === r.refreshValue))
      )
        errors.push(f.label + '：刷新选项已失效');
    }
    const d = f.derive;
    if (!d) continue;
    const src = map.get(d.field);
    if (d.op === 'upperRmb') {
      if (f.type !== 'text' || !numeric(src)) errors.push(f.label + '：请选择数值金额来源');
      continue;
    }
    if (['columnList', 'firstCell'].includes(d.op)) {
      const col = map.get(d.table)?.columns?.find((c) => c.id === d.column);
      if (!['text', 'memo', 'date'].includes(f.type) || !col || col.type === 'file')
        errors.push(f.label + '：明细列联动来源无效');
      continue;
    }
    if (!src || !['memberName', 'optionGroup', 'catalogMatch', 'actorOn', 'timeOn'].includes(d.op))
      errors.push(f.label + '：联动字段或规则无效');
    if (d.op === 'memberName' && src?.type !== 'member') errors.push(f.label + '：请选择成员来源');
    if (
      d.op === 'optionGroup' &&
      (!choice(src) ||
        !Array.isArray(d.values) ||
        d.values.some((v) => !src.options.some((o) => o.id === v)))
    )
      errors.push(f.label + '：项目归类选项失效');
    if (d.node && !s.flow.nodes.some((n) => n.id === d.node))
      errors.push(f.label + '：触发节点失效');
    if (d.op === 'catalogMatch') {
      const catalog = catalogs[d.catalog]?.schema;
      if (
        !catalog?.catalog ||
        !catalog.fields.some((c) => c.id === d.match) ||
        !compatible(
          catalog.fields.find((c) => c.id === d.result),
          f,
        )
      )
        errors.push(f.label + '：关联资料表匹配字段或带出字段无效');
    }
    const chain = new Set([f.id]);
    let next = src;
    while (next?.derive) {
      if (chain.has(next.id)) {
        errors.push(f.label + '：联动字段循环引用');
        break;
      }
      chain.add(next.id);
      next = map.get(next.derive.field);
    }
  }
  const issue = ruleError(s, s.flow.dealReview, members);
  if (issue) errors.push(issue);
  const amountError = amountConfigError(s, s.flow.amountRules, formId);
  if (amountError) errors.push(amountError);
  if (s.catalog && s.flow.enabled) errors.push('关联资料表请使用普通表单模式');
  if (!s.flow.enabled) return [...new Set(errors)];
  const nodes = s.flow.nodes,
    edges = s.flow.edges,
    nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const byField = new Map(allFields(s).map((f) => [f.id, f]));
  const conditionById = new Map((s.flow.parallel ? conditionFields(s) : s.fields).map((f) => [f.id, f]));
  const starts = nodes.filter((n) => n.kind === 'start'),
    ends = nodes.filter((n) => n.kind === 'end');
  if (
    s.flow.management &&
    ['operators', 'readers'].some(
      (k) =>
        s.flow.management[k] != null &&
        (!Array.isArray(s.flow.management[k]) ||
          s.flow.management[k].some((r) => !Object.hasOwn(roles, r))),
    )
  )
    errors.push('流程管理角色无效');
  if (s.flow.dynamics !== undefined && typeof s.flow.dynamics !== 'boolean')
    errors.push('请检查流程动态显示开关');
  if (s.flow.handoverField && map.get(s.flow.handoverField)?.type !== 'member')
    errors.push('交接人字段不存在或不是成员字段');
  if (starts.length !== 1 || !ends.length) errors.push('流程需要一个发起节点和至少一个结束节点');
  for (const n of nodes) {
    idCheck(n, '节点 ' + n.label);
    if (!n.label?.trim() || !['start', 'stage', 'end', 'cc'].includes(n.kind))
      errors.push('流程节点类型或名称无效');
    for (const [id, p] of Object.entries(n.permissions || {}))
      if (!byField.has(id) || !['read', 'edit', 'hide'].includes(p))
        errors.push('节点「' + n.label + '」的字段权限引用了已删除字段或无效权限：' + id);
    if (n.defaultPermission && !['read', 'edit', 'hide'].includes(n.defaultPermission))
      errors.push(n.label + '：默认字段权限无效');
    if (n.fixedRows && (!Array.isArray(n.fixedRows) || n.fixedRows.some((id) => map.get(id)?.type !== 'table')))
      errors.push(n.label + '：限制行结构的子表不存在');
    if (n.kind === 'end') continue;
    if (
      n.kind !== 'cc' &&
      !edges.some((e) => e.from === n.id && !e.disabled && nodeMap.get(e.to)?.kind !== 'cc')
    )
      errors.push('节点「' + n.label + '」没有出口');
    const a = n.assign || {};
    if (a.mode === 'field' && map.get(a.value)?.type !== 'member')
      errors.push('节点「' + n.label + '」缺少有效的办理人成员字段');
    if (a.mode === 'role' && !Object.hasOwn(roles, a.value))
      errors.push('节点「' + n.label + '」缺少办理角色');
    const targetsValid = (targets, allowHandlers = false) =>
      Array.isArray(targets) &&
      targets.every(
        (r) =>
          r?.mode === 'creator' ||
          (allowHandlers && r?.mode === 'handlers') ||
          (r?.mode === 'user' && members.some((p) => p.id === r.value)) ||
          (r?.mode === 'role' && Object.hasOwn(roles, r.value)) ||
          (r?.mode === 'field' && map.get(r.value)?.type === 'member'),
      );
    if (n.kind === 'cc' && a.mode !== 'anyOf') errors.push(n.label + '：请配置抄送对象');
    if (a.mode === 'anyOf' && (!targetsValid(a.targets) || !a.targets.length))
      errors.push('节点「' + n.label + '」缺少有效候选人');
    if (n.cc && !targetsValid(n.cc)) errors.push(n.label + '：抄送范围或来源无效');
    if (
      Array.isArray(n.actions?.back) &&
      n.actions.back.some((id) => !nodeMap.has(id) || ['end', 'cc'].includes(nodeMap.get(id).kind))
    )
      errors.push(n.label + '：手动回退目标无效');
    if (n.deadline) {
      const d = n.deadline;
      if (
        !(
          (d.mode === 'field' && map.get(d.field)?.type === 'date') ||
          (d.mode === 'after' && Number(d.hours) > 0)
        )
      )
        errors.push(n.label + '：截止时间设置无效');
      if (
        !Array.isArray(d.reminders) ||
        d.reminders.some(
          (r) =>
            !Number.isFinite(r.minutes) ||
            r.minutes < 0 ||
            !r.targets?.length ||
            !targetsValid(r.targets, true),
        )
      )
        errors.push(n.label + '：提醒时间或接收人无效');
    }
    if (
      !(n.kind === 'start' ? ['role', 'any'] : ['field', 'role', 'creator', 'anyOf']).includes(
        a.mode,
      )
    )
      errors.push('节点「' + n.label + '」缺少办理人来源');
  }
  const conditions = new Set();
  for (const e of edges) {
    idCheck(e, '流程连线');
    const a = nodeMap.get(e.from),
      b = nodeMap.get(e.to),
      label = '连线「' + (a?.label || '缺少起点') + ' → ' + (b?.label || '缺少目标') + '」';
    if (!a || !b || ['end', 'cc'].includes(a.kind) || b.kind === 'start')
      errors.push(label + ' 的起点或目标无效');
    if (e.disabled) {
      if (!e.issue?.trim()) errors.push(label + '：停用连线需要说明');
      continue;
    }
    const group = e.when?.conditions;
    if (group !== undefined && (!s.flow.parallel || !Array.isArray(group) || !group.length ||
      !['any', 'all'].includes(e.when.mode))) errors.push(label + ' 的组合条件无效');
    const rules = Array.isArray(group) ? group : e.when ? [e.when] : [];
    for (const c of rules) {
      const f = conditionById.get(c?.field);
      if (!f) errors.push(label + ' 引用已删除字段：' + (c?.field || '未选择'));
      else {
        if (!['empty', 'filled', 'eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in'].includes(c.op))
          errors.push(label + ' 条件运算符无效');
        if (c.op === 'in' && !choice(f)) errors.push(label + '：等于任意选项需要单选字段');
        if (!['empty', 'filled'].includes(c.op) && empty(c.value))
          errors.push(label + ' 缺少条件值');
        if (
          !['empty', 'filled'].includes(c.op) &&
          choice(f) &&
          !(c.op === 'in'
            ? Array.isArray(c.value) &&
              c.value.length &&
              c.value.every((v) => f.options.some((o) => o.id === v))
            : f.options.some((o) => o.id === c.value))
        )
          errors.push(label + ' 引用了已删除选项');
        if (
          ['gt', 'gte', 'lt', 'lte'].includes(c.op) &&
          (!numeric(f) || !Number.isFinite(Number(c.value)))
        )
          errors.push(label + ' 应选择数值字段与数值条件');
        if (c.field === 'sysCreator' && (!['eq', 'ne'].includes(c.op) || !members.some((p) => p.id === c.value)))
          errors.push(label + '：请选择有效提交人');
      }
    }
    if (b?.kind === 'cc') continue;
    const c = e.when;
    const key = JSON.stringify(s.flow.parallel ? [e.from, e.to, c] : [e.from, c?.field, c?.op, c?.value]);
    if (conditions.has(key)) errors.push(label + ' 有重复条件或多条默认出口');
    conditions.add(key);
  }
  function walk(ids, reverse) {
    const visited = new Set(ids),
      todo = [...ids];
    while (todo.length) {
      const id = todo.pop();
      for (const e of edges) {
        if (e.disabled) continue;
        const next = reverse ? e.from : e.to;
        if ((reverse ? e.to : e.from) === id && !visited.has(next)) {
          visited.add(next);
          todo.push(next);
        }
      }
    }
    return visited;
  }
  const reachable = walk(
      starts.map((n) => n.id),
      false,
    ),
    canEnd = walk(
      ends.map((n) => n.id),
      true,
    );
  for (const n of nodes)
    if (!reachable.has(n.id) || (n.kind !== 'cc' && !canEnd.has(n.id)))
      errors.push('节点「' + n.label + '」无法从发起到达或无法到达结束');
  return [...new Set(errors)];
}
export function validateValues(
  s,
  node,
  values,
  sources,
  required,
  members = people,
  previous = {},
) {
  const errors = [];
  function validate(fields, data, old, path, parent) {
    for (const f of fields) {
      const perm = access(s, node, f, parent);
      const v = data[f.id],
        name = path + f.label;
      if (empty(v)) {
        if (
          required &&
          perm === 'edit' &&
          f.required &&
          fieldShown(f, data)
        )
          errors.push(name + '：必填');
        continue;
      }
      if (f.type === 'table') {
        if (!Array.isArray(v)) {
          errors.push(name + '：明细格式无效');
          continue;
        }
        const oldRows = new Map((old[f.id] || []).map((r) => [r._row, r]));
        for (const [i, row] of v.entries())
          validate(f.columns, row, oldRows.get(row._row) || {}, name + ' 第 ' + (i + 1) + ' 行 / ', f);
      } else if (numeric(f)) {
        try {
          const d = new Decimal(v);
          if (!d.isFinite() || Math.abs(d.e) > 30) throw Error();
          if (
            f.type !== 'formula' &&
            !f.freePrecision &&
            !f.displayPrecisionOnly &&
            d.decimalPlaces() > (f.precision ?? 0)
          )
            errors.push(name + '：最多 ' + f.precision + ' 位小数');
          if (!empty(f.min) && d.lt(f.min)) errors.push(name + '：不能小于 ' + f.min);
          if (!empty(f.max) && d.gt(f.max)) errors.push(name + '：不能大于 ' + f.max);
        } catch {
          errors.push(name + '：数值无效');
        }
      } else if (choice(f) && !f.options.some((o) => o.id === v)) errors.push(name + '：选项无效');
      else if (
        f.type === 'member' &&
        !members.some(
          (p) =>
            p.id === v &&
            (old[f.id] === v ||
              (p.active !== false && (!f.memberRole || hasRole(p, f.memberRole)))),
        )
      )
        errors.push(name + '：成员不在可选范围');
      else if (
        f.type === 'lookup' &&
        (perm === 'edit' || old[f.id] !== v) &&
        !(sources[f.source]?.schema.catalog && old[f.id] === v) &&
        !sources[f.source]?.rows.some((r) => r.id === v && candidate(f, r))
      )
        errors.push(name + '：关联记录不存在');
      else if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(v))
        errors.push(name + '：日期格式无效');
      else if (['text', 'memo'].includes(f.type) && (typeof v !== 'string' || v.length > 24000))
        errors.push(name + '：文本格式或长度无效');
    }
  }
  validate(s.fields, values, previous, '', null);
  return errors;
}
