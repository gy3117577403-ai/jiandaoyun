import { makeFlow } from '../shared/model.js';
const f = (id, type, label, tab, extra = {}) => ({
  id,
  type,
  label,
  tab,
  span: 1,
  required: false,
  ...extra,
});
const opts = (items) => items.map(([id, label]) => ({ id, label }));
const base = (title, description, tabs, fields) => ({
  title,
  description,
  tabs,
  fields,
  catalog: false,
  flow: makeFlow(),
});
const customer = base(
  '客户档案',
  '供报价表引用的本地示例客户。',
  [{ id: 'base', title: '客户资料' }],
  [
    f('company', 'text', '公司全称', 'base', { required: true, span: 2 }),
    f('short', 'text', '公司简称', 'base', { required: true }),
    f('rep', 'member', '所属业务员', 'base', { memberRole: 'sales' }),
  ],
);
customer.catalog = true;
const docs = base(
  '文件备案',
  '登记业务文件、版本与有效状态。',
  [{ id: 'base', title: '备案信息' }],
  [
    f('docName', 'text', '文件名称', 'base', { required: true, span: 2 }),
    f('docNo', 'text', '文件编号', 'base', { required: true }),
    f('category', 'select', '文件类型', 'base', {
      options: opts([
        ['spec', '技术资料'],
        ['contract', '合同文件'],
        ['general', '其他文件'],
      ]),
    }),
    f('versionText', 'text', '版本号', 'base', { default: '1.0' }),
    f('status', 'radio', '有效性', 'base', {
      options: opts([
        ['valid', '有效'],
        ['expired', '失效'],
      ]),
      default: 'valid',
    }),
    f('docs', 'file', '文件附件', 'base', { span: 2 }),
  ],
);
const qa = 'brief',
  qb = 'costing';
const quote = base(
  '报价管理',
  '维护报价备案信息、关联客户与项目成本。',
  [
    { id: qa, title: '报价备案' },
    { id: qb, title: '成本核算' },
  ],
  [
    f('project', 'text', '项目名称', qa, {
      span: 2,
      required: true,
      placeholder: '请输入项目名称',
    }),
    f('customer', 'lookup', '客户全称', qa, {
      span: 2,
      required: true,
      source: 'customers',
      display: 'company',
      mappings: [
        { from: 'short', to: 'customerShort', mode: 'replace' },
        { from: 'rep', to: 'owner', mode: 'replace' },
      ],
      placeholder: '选择客户档案',
    }),
    f('customerShort', 'text', '客户简称', qa, { placeholder: '选择客户后自动带出' }),
    f('owner', 'member', '所属业务员', qa, { placeholder: '选择客户后自动带出' }),
    f('projectType', 'radio', '项目类型', qa, {
      span: 2,
      options: opts([
        ['sheet', '钣金'],
        ['assembly', '成套'],
        ['lifting', '起重'],
        ['service', '配件与服务'],
      ]),
      default: 'sheet',
    }),
    f('estimator', 'member', '指定成本核算人', qa, { required: true, memberRole: 'cost' }),
    f('due', 'date', '最迟报价时间', qa),
    f('briefNote', 'memo', '报价要求', qa, { span: 2, placeholder: '填写项目的报价要求' }),
    f('files', 'file', '项目原始资料', qa, { span: 2 }),
    f('lines', 'table', '成本明细', qb, {
      span: 2,
      required: true,
      columns: [
        f('item', 'text', '名称', qb),
        f('qty', 'number', '数量', qb, { required: true, precision: 0, min: 0 }),
        f('price', 'money', '单价', qb, { required: true, precision: 2, min: 0, unit: '元' }),
        f('subtotal', 'formula', '行小计', qb, {
          precision: 2,
          unit: '元',
          rule: { op: 'multiply', a: 'qty', b: 'price' },
        }),
      ],
    }),
    f('total', 'formula', '总成本', qb, {
      precision: 2,
      unit: '元',
      rule: { op: 'sum', table: 'lines', column: 'subtotal' },
    }),
    f('offer', 'money', '商务报价', qb, { required: true, min: 0, precision: 2, unit: '元' }),
    f('opinion', 'radio', '报价审核意见', qb, {
      required: true,
      span: 2,
      options: opts([
        ['ok', '同意'],
        ['costIssue', '不同意－成本问题'],
        ['offerIssue', '不同意－报价问题'],
      ]),
    }),
    f('approvalMemo', 'memo', '批准备注', qb, { span: 2 }),
  ],
);
const n = (id, kind, label, x, y, assign, permissions = {}) => ({
  id,
  kind,
  label,
  x,
  y,
  assign,
  permissions,
  ...(kind === 'stage' ? { reselectOnReturn: id === 'review' } : {}),
});
const edge = (id, from, to, value) => ({
  id,
  from,
  to,
  ...(value ? { when: { field: 'opinion', op: 'eq', value } } : {}),
});
quote.flow = {
  enabled: true,
  nodes: [
    n(
      'start',
      'start',
      '报价备案',
      40,
      118,
      { mode: 'role', value: 'sales' },
      {
        lines: 'hide',
        total: 'hide',
        offer: 'hide',
        opinion: 'hide',
        approvalMemo: 'hide',
        customerShort: 'read',
        owner: 'read',
      },
    ),
    n(
      'cost',
      'stage',
      '成本核算',
      295,
      118,
      { mode: 'field', value: 'estimator' },
      { lines: 'edit', offer: 'hide', opinion: 'hide', approvalMemo: 'hide' },
    ),
    n(
      'business',
      'stage',
      '商务报价',
      550,
      118,
      { mode: 'creator' },
      { offer: 'edit', approvalMemo: 'hide' },
    ),
    n(
      'review',
      'stage',
      '报价审核',
      550,
      340,
      { mode: 'role', value: 'review' },
      { opinion: 'edit' },
    ),
    n(
      'approve',
      'stage',
      '报价批准',
      295,
      340,
      { mode: 'role', value: 'approval' },
      { approvalMemo: 'edit' },
    ),
    n('done', 'end', '流程结束', 40, 340, { mode: 'creator' }),
  ],
  edges: [
    edge('e1', 'start', 'cost'),
    edge('e2', 'cost', 'business'),
    edge('e3', 'business', 'review'),
    edge('e4', 'review', 'approve', 'ok'),
    edge('e5', 'review', 'cost', 'costIssue'),
    edge('e6', 'review', 'business', 'offerIssue'),
    edge('e7', 'approve', 'done'),
  ],
};
export const initialForms = [
  ['customers', customer],
  ['archive', docs],
  ['quote', quote],
];
export const customerRows = [
  ['client_a', { company: '示例客户甲 · 云川装备', short: '云川装备', rep: 'sales' }],
  ['client_b', { company: '示例客户乙 · 星桥制造', short: '星桥制造', rep: 'sales2' }],
  ['client_c', { company: '示例客户丙 · 衡远设备', short: '衡远设备', rep: 'sales' }],
];
