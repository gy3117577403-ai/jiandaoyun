import Decimal from 'decimal.js';
import { dealTask, reviewId } from './quote-control.js';
import { businessTime } from './participants.js';

export const fieldTypes = {
  text: '单行文本',
  memo: '多行文本',
  number: '数字',
  money: '金额',
  select: '下拉选择',
  radio: '单选',
  date: '日期时间',
  member: '成员',
  file: '附件',
  lookup: '关联记录',
  table: '子表',
  formula: '计算字段',
  serial: '业务编号',
  heading: '分组标题',
};
export const roles = {
  admin: '管理员',
  sales: '业务员',
  cost: '成本核算员',
  review: '报价审核人',
  approval: '批准人',
  manager: '总经理',
  service: '销售服务管理员',
  tech: '技术部',
  observer: '流程观察员',
  a1Review: '销售服务中心总监',
  a1DesignLead: '钣金技术主管',
  a1LayoutLead: '成套技术组组长',
  a1Procurement: '钣金采购负责人',
  a1Powder: '钣金半成品检验',
  a1Finance: '合同管理（财务）',
  a1Pmc: 'PMC专员',
  a1PmcSheet: 'PMC专员_钣金',
  a1Plan: '钣金生产计划',
  a1ShopLead: '钣金车间主管',
  a1SheetDirector: '钣金事业部总监',
  a1SheetClerk: '生产部钣金文员',
  a1SheetCut: '钣金下料班组长',
  a1SheetInstall: '钣金安装班组长',
  a1SheetBend: '钣金折弯班组长',
  a1SheetWeld: '钣金焊接班组长',
  a1SheetInspect: '钣金成品检验',
  a1SheetStock: '钣金成品入库确认',
  a1ShipKit: '成套安装班组长',
  kitManager: '成套技术经理',
  kitBuyer: '成套采购负责人',
  kitCourier: '钣金柜体内部交货人',
  kitEngineer: '成套技术负责人',
  kitClerk: '生产部成套文员',
  kitLead: '成套生产负责人',
  kitWire: '成套接线班组长',
  kitQuality: '成套质量主管',
  kitInspect: '成套质量人员',
  kitStock: '成套仓管',
  a1ShipPlanner: '物流安排负责人',
  a1ShipLoad: '成品装车确认',
  a1ShipDriver: '驾驶员',
  a1ShipFinance: '财务签收单管理',
  a1ShipWarehouse: '仓库主管',
  a1ShipManager: '生产部经理',
  a1ShipClerk: '生产部文员',
  a1LegacyStarter: 'A1 历史提交人试用',
};
export const people = [
  { id: 'admin', role: 'admin', name: '管理员' },
  { id: 'sales', role: 'sales', name: '林晓' },
  { id: 'cost', role: 'cost', name: '陈宁' },
  { id: 'review', role: 'review', name: '顾青' },
  { id: 'approval', role: 'approval', name: '周霖' },
  { id: 'sales2', role: 'sales', name: '苏禾' },
  { id: 'cost2', role: 'cost', name: '沈言' },
  { id: 'approval2', role: 'approval', name: '唐悦' },
  { id: 'manager', role: 'manager', name: '许川' },
  { id: 'service', role: 'service', name: '叶岚' },
  { id: 'tech', role: 'tech', name: '赵思' },
  { id: 'observer', role: 'observer', name: '试用观察员' },
];
export const numeric = (f) => f && ['number', 'money', 'formula'].includes(f.type);
export const choice = (f) => f && ['select', 'radio'].includes(f.type);
export const empty = (v) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
export const uid = (prefix) => prefix + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 14);
export const clone = (value) => structuredClone(value);
export const allFields = (schema) => schema.fields.flatMap((f) => [f, ...(f.columns || [])]);
export function makeField(type, tab, label) {
  const f = {
    id: uid('f'),
    label: label || fieldTypes[type],
    type,
    tab,
    span: ['table', 'memo', 'file'].includes(type) ? 2 : 1,
    required: false,
  };
  if (numeric(f)) f.precision = type === 'number' ? 0 : 2;
  if (choice(f))
    f.options = [
      { id: uid('o'), label: '选项一' },
      { id: uid('o'), label: '选项二' },
    ];
  if (type === 'table') f.columns = [makeField('text', tab, '名称')];
  if (type === 'lookup') Object.assign(f, { source: '', display: '', mappings: [] });
  if (type === 'serial') f.serial = { prefix: 'NO', digits: 3 };
  if (type === 'heading') f.span = 2;
  if (type === 'formula') f.rule = { op: 'multiply', a: '', b: '' };
  return f;
}
export function makeFlow() {
  return {
    enabled: false,
    nodes: [
      {
        id: 'start',
        label: '发起填报',
        kind: 'start',
        x: 50,
        y: 125,
        assign: { mode: 'any' },
        permissions: {},
      },
      {
        id: 'done',
        label: '流程结束',
        kind: 'end',
        x: 390,
        y: 125,
        assign: { mode: 'creator' },
        permissions: {},
      },
    ],
    edges: [{ id: uid('edge'), from: 'start', to: 'done' }],
  };
}
export function blankSchema(title) {
  const id = uid('tab');
  return {
    title,
    description: '',
    catalog: false,
    tabs: [{ id, title: '基本信息' }],
    fields: [],
    flow: makeFlow(),
  };
}
export function defaultValues(fields, { actor, stamp } = {}) {
  const data = {};
  for (const f of fields) {
    if (f.type === 'table') data[f.id] = [];
    else if (f.initial === 'now' && stamp) data[f.id] = businessTime(stamp);
    else if (f.initial === 'actor' && actor) data[f.id] = actor;
    else if (f.default !== undefined && f.default !== '') data[f.id] = f.default;
  }
  return data;
}
export function cycleOrder(fields) {
  const map = new Map(fields.filter((f) => f.type === 'formula').map((f) => [f.id, f]));
  const open = new Set(),
    done = new Set(),
    order = [];
  function visit(id) {
    if (!map.has(id) || done.has(id)) return;
    if (open.has(id)) throw Error('公式循环引用「' + map.get(id).label + '」');
    open.add(id);
    const r = map.get(id).rule || {};
    visit(r.a);
    visit(r.b);
    visit(r.fallback);
    open.delete(id);
    done.add(id);
    order.push(map.get(id));
  }
  for (const id of map.keys()) visit(id);
  return order;
}
export function roundInput(field, value) {
  if (empty(value) || !Number.isInteger(field?.roundTo)) return value;
  try {
    const d = new Decimal(value);
    return d.isFinite() && Math.abs(d.e) <= 30
      ? d.toDecimalPlaces(field.roundTo, Decimal.ROUND_HALF_UP).toFixed()
      : value;
  } catch {
    return value;
  }
}
export function sumColumn(rows, column) {
  let result = new Decimal(0);
  for (const row of rows) if (!empty(row[column])) result = result.plus(row[column]);
  return result;
}
export function calculate(fields, input, visibility, previous) {
  const problems = [];
  const visible = (field, parent) =>
    !visibility || (field && access(visibility.schema, visibility.node, field, parent) !== 'hide');
  function compute(scope, source, path, parent, before) {
    const out = { ...source };
    for (const f of scope.filter((f) => f.type === 'table')) {
      if (!visible(f, parent)) continue;
      const rows = Array.isArray(out[f.id]) ? out[f.id] : [];
      const oldRows = before?.[f.id] && new Map(before[f.id].map((row) => [row._row, row]));
      out[f.id] = rows.map((row, index) =>
        compute(f.columns || [], row, path + f.label + ' 第 ' + (index + 1) + ' 行 / ', f, oldRows?.get(row._row)),
      );
    }
    let order;
    try {
      order = cycleOrder(scope);
    } catch (e) {
      problems.push(path + e.message);
      return out;
    }
    for (const f of order) {
      if (!visible(f, parent)) continue;
      const r = f.rule || {};
      const operand = (id) => {
        const v = roundInput(
          scope.find((x) => x.id === id),
          out[id],
        );
        return r.emptyAsZero && empty(v) ? '0' : v;
      };
      try {
        let v;
        const hasRows = r.op === 'sum' && r.manualWhenEmpty && out[r.table]?.length > 0;
        // Invalidate inherited overrides, never mutate the previous revision or a React prop.
        if (f.allowOverride && !empty(out._manual?.[f.id]) && (hasRows ||
          (r.resetOnChange && before && before._manual?.[f.id] === out._manual[f.id] &&
            [r.a, r.b, r.fallback].filter(Boolean).some((key) => {
              const field = scope.find((x) => x.id === key);
              return String(roundInput(field, before[key]) ?? '') !== String(roundInput(field, out[key]) ?? '');
            })))) {
          out._manual = { ...out._manual };
          delete out._manual[f.id];
        }
        if (f.allowOverride && !empty(out._manual?.[f.id])) v = new Decimal(out._manual[f.id]);
        else if (r.op === 'sum') {
          if (visibility) {
            const table = scope.find((field) => field.id === r.table);
            if (
              !visible(table, parent) ||
              !visible(
                table?.columns?.find((col) => col.id === r.column),
                table,
              )
            )
              continue;
          }
          if (f.allowOverride && r.manualWhenEmpty && !hasRows) {
            out[f.id] = '';
            continue;
          }
          v = sumColumn(out[r.table] || [], r.column);
        } else {
          if (
            visibility &&
            [r.a, r.b, r.fallback].filter(Boolean).some(
              (id) =>
                !visible(
                  scope.find((field) => field.id === id),
                  parent,
                ),
            )
          )
            continue;
          const left = operand(r.a),
            right = operand(r.b),
            base =
              r.fallback && (empty(right) || !new Decimal(right).gt(0))
                ? operand(r.fallback)
                : right;
          if (empty(left) || empty(base)) {
            out[f.id] = '';
            continue;
          }
          const a = new Decimal(left),
            b = new Decimal(base);
          if (r.op === 'multiply') v = a.times(b);
          else if (r.op === 'add') v = a.plus(b);
          else if (r.op === 'subtract') v = a.minus(b);
          else if (r.op === 'divide' || r.op === 'percent') {
            if (b.isZero() && ['blank', 'zero'].includes(r.zero)) {
              out[f.id] = r.zero === 'zero' ? '0' : '';
              continue;
            }
            if (b.isZero()) throw Error('除数为零');
            v = r.op === 'percent' ? a.times(100).div(b) : a.div(b);
          } else throw Error('请选择计算方式');
        }
        if (!v.isFinite() || Math.abs(v.e) > 30) throw Error('数值超出支持范围');
        out[f.id] = Number.isInteger(f.roundTo)
          ? v.toDecimalPlaces(f.roundTo, Decimal.ROUND_HALF_UP).toFixed()
          : f.freePrecision
            ? v.toFixed()
            : v.toFixed(f.precision ?? 2, Decimal.ROUND_HALF_UP);
      } catch (e) {
        out[f.id] = '';
        problems.push(
          path +
            f.label +
            '：' +
            (String(e.message).includes('除数') ? '除数为零' : '请检查数值和计算规则'),
        );
      }
    }
    return out;
  }
  return { values: compute(fields, input || {}, '', null, previous), errors: problems };
}
export function access(schema, node, field, parent) {
  const basic = !schema.flow.enabled || node?.kind === 'start' ? 'edit' : 'read';
  const explicit = node?.permissions?.[field.id];
  const setting = field.visibility;
  const local = explicit || setting || node?.defaultPermission || basic;
  if (!parent) return local;
  const inherited = access(schema, node, parent);
  if (inherited === 'hide' || (explicit || setting) === 'hide') return 'hide';
  if (inherited === 'read') return 'read';
  return explicit || setting || inherited;
}
export function fieldShown(field, values) {
  if (field.enabledWhen && values[field.enabledWhen.field] !== field.enabledWhen.value)
    return false;
  const rule = field.visibleWhen;
  if (!rule) return true;
  const matches = ({ field: id, value }) => values[id] === value;
  return rule.mode === 'any' ? rule.conditions.some(matches) : rule.conditions.every(matches);
}
export function numberTargets(schema) {
  return new Set(
    schema.fields.flatMap((f) =>
      f.type === 'serial'
        ? [f.serial?.sequence, f.serial?.date, f.serial?.reset, f.serial?.key].filter(Boolean)
        : [],
    ),
  );
}
export function activeNode(schema, id) {
  return schema.flow.nodes.find((n) => n.id === id) || (id === reviewId ? dealTask(schema) : undefined);
}
export function evalCondition(condition, values, field) {
  if (!condition) return true;
  const a = values[condition.field],
    b = condition.value;
  if (condition.op === 'empty') return empty(a);
  if (condition.op === 'filled') return !empty(a);
  if (condition.op === 'in') return Array.isArray(b) && b.includes(a);
  if (condition.op === 'eq' || condition.op === 'ne') {
    let equal = String(a ?? '') === String(b ?? '');
    if (numeric(field) && !empty(a) && !empty(b)) {
      try {
        equal = new Decimal(a).eq(b);
      } catch {
        return false;
      }
    }
    return condition.op === 'eq' ? equal : !equal;
  }
  if (empty(a) || empty(b)) return false;
  try {
    const x = new Decimal(a),
      y = new Decimal(b);
    return (
      { gt: () => x.gt(y), gte: () => x.gte(y), lt: () => x.lt(y), lte: () => x.lte(y) }[
        condition.op
      ]?.() || false
    );
  } catch {
    return false;
  }
}
export const conditionFields = (schema) => [
  ...schema.fields.filter((f) => !['table', 'file', 'heading'].includes(f.type)),
  { id: 'sysCreator', label: '提交人', type: 'member' },
];

export function conditionMatches(schema, rule, values, owner) {
  if (!rule) return true;
  const test = (c) => c.field === 'sysCreator'
    ? evalCondition(c, { sysCreator: owner }, { type: 'member' })
    : evalCondition(c, values, schema.fields.find((f) => f.id === c.field));
  if (!Array.isArray(rule.conditions)) return test(rule);
  return rule.mode === 'any' ? rule.conditions.some(test) : rule.conditions.every(test);
}

export function parallelTransitions(schema, from, values, owner) {
  const edges = schema.flow.edges.filter((e) => e.from === from);
  const matches = new Map();
  for (const e of edges) {
    const node = activeNode(schema, e.to);
    if (!e.disabled && node && node.kind !== 'cc' && conditionMatches(schema, e.when, values, owner))
      matches.set(node.id, node);
  }
  if (!matches.size)
    throw Error(edges.find((e) => e.disabled && e.issue)?.issue || '当前数据未匹配任何流转条件');
  return [...matches.values()];
}
export function nextTransition(schema, from, values) {
  const outbound = schema.flow.edges.filter((e) => e.from === from);
  const edges = outbound.filter((e) => !e.disabled && activeNode(schema, e.to)?.kind !== 'cc');
  const matches = edges.filter(
    (e) =>
      e.when &&
      evalCondition(
        e.when,
        values,
        schema.fields.find((f) => f.id === e.when.field),
      ),
  );
  if (matches.length > 1) throw Error('多条条件同时匹配，请检查流程配置');
  const edge = matches[0] || edges.find((e) => !e.when);
  if (!edge)
    throw Error(outbound.find((e) => e.disabled && e.issue)?.issue || '当前数据未匹配任何流转条件');
  return { edge, node: activeNode(schema, edge.to) };
}
export function lookupChange(field, key, current, sources) {
  const out = { ...current, [field.id]: key };
  const row = sources[field.source]?.rows.find((r) => r.id === key);
  for (const m of field.mappings || []) {
    if (m.mode === 'empty' && !empty(out[m.to])) continue;
    out[m.to] = row?.values[m.from] ?? '';
  }
  for (const mapping of field.tableMappings || []) {
    out[mapping.to] = (row?.values[mapping.from] || []).map((sourceRow, index) => {
      const values = { _row: sourceRow._row || 'linked_' + index };
      for (const column of mapping.columns) values[column.to] = sourceRow[column.from] ?? '';
      return values;
    });
  }
  return out;
}
export function displayValue(f, value, sources = {}) {
  if (empty(value)) return '—';
  if (choice(f)) return f.options?.find((o) => o.id === value)?.label || String(value);
  if (f.type === 'member') return people.find((p) => p.id === value)?.name || String(value);
  if (f.type === 'lookup')
    return sources[f.source]?.rows.find((r) => r.id === value)?.values[f.display] || String(value);
  if (f.type === 'file') return (Array.isArray(value) ? value : []).map((x) => x.name).join('、');
  if (f.type === 'table') return (Array.isArray(value) ? value.length : 0) + ' 行';
  return String(value);
}
