// Configuration used by the same versioned form designer and workflow runtime as user-built forms.
const field = (id, type, label, tab, options = {}) => ({
  id,
  type,
  label,
  tab,
  span: ['file', 'memo', 'table', 'heading'].includes(type) ? 2 : 1,
  required: false,
  ...options,
});
const names = (items) => items.map(([id, label]) => ({ id, label }));
const brief = (id, type, name, options) => field(id, type, name, 'brief', options);
const cost = (id, type, name, options) => field(id, type, name, 'costing', options);
const sale = (id, type, name, options) => field(id, type, name, 'commercial', options);
const check = (id, type, name, options) => field(id, type, name, 'audit', options);
const track = (id, type, name, options) => field(id, type, name, 'tracking', options);
const aux = (id, type, name, options) => field(id, type, name, 'auxiliary', options);
const required = { required: true };
const auto = { precision: 8, freePrecision: true, roundTo: 8 };
const attachment = { maxMB: 500, maxFiles: 10 };
const options = (...pairs) => ({ options: names(pairs) });
const file = (group, id, label) =>
  group(id, 'file', label, { ...attachment, span: group === brief ? 2 : 1 });
const projectTypes = options(
  ['sheet', '钣金'],
  ['assembly', '成套'],
  ['lifting', '起重'],
  ['service', '配件与服务'],
);
const mode = (mode, value) => (value ? { mode, value } : { mode });
const creator = mode('creator'),
  director = mode('role', 'review'),
  general = mode('user', 'manager'),
  appointed = mode('field', 'approver'),
  alternate = mode('field', 'secondApprover'),
  relay = mode('field', 'handover'),
  handlers = mode('handlers');
const anyOf = (...targets) => ({ mode: 'anyOf', targets });
const section = (group, id, label) => group(id, 'heading', label, { headingStyle: 'section' });
const fields = [
  section(brief, 'briefTitle', '报价备案'),
  brief('numberAction', 'radio', '单号生成及刷新', {
    ...options(['generate', '生成单号'], ['refresh', '刷新单号']),
    default: 'generate',
    help: '报价编号重复时可刷新单号。',
  }),
  brief('quoteNo', 'serial', '报价编号', {
    ...required,
    serial: {
      prefix: 'BJ',
      digits: 3,
      rightmost: true,
      trigger: 'numberAction',
      sequence: 'dailySeq',
      date: 'registeredDate',
      reset: 'dayReset',
      refreshValue: 'refresh',
    },
  }),
  brief('dayReset', 'text', '按日重置', { system: true }),
  brief('customer', 'lookup', '客户全称', {
    ...required,
    span: 2,
    source: 'customers',
    display: 'company',
    mappings: [
      { from: 'rep', to: 'owner', mode: 'replace' },
      { from: 'short', to: 'customerShort', mode: 'replace' },
    ],
  }),
  brief('owner', 'member', '所属业务员'),
  brief('customerShort', 'text', '客户简称'),
  brief('issuer', 'lookup', '报价单位', {
    ...required,
    source: 'issuers',
    display: 'company',
    mappings: [],
    span: 2,
  }),
  brief('project', 'text', '项目名称', { ...required, span: 2 }),
  brief('projectType', 'radio', '项目类型', { ...projectTypes, ...required, span: 1 }),
  brief('estimator', 'member', '成本核算人员指定', { ...required, memberRole: 'cost', span: 2 }),
  brief('approver', 'member', '报价批准人员指定', { ...required, memberRole: 'approval' }),
  brief('briefNote', 'memo', '报价要求'),
  brief('due', 'date', '最迟报价时间', { seconds: true }),
  ...['files', 'files2', 'files3', 'files4'].map((id, i) =>
    file(brief, id, '项目原始资料' + (i + 1)),
  ),
  section(cost, 'costTitle', '成本核算'),
  cost('lines', 'table', '成本明细', {
    columns: [
      ...[
        ['toolNo', '工装编号/项目号'],
        ['internalNo', '内部码'],
        ['purchaseNo', '采购编号/订单号码'],
        ['code', '编码'],
        ['item', '名称'],
        ['cabinetType', '柜型'],
        ['spec', '规格型号（W×D×H）'],
      ].map(([id, l]) => cost(id, 'text', l, required)),
      cost('qty', 'number', '数量', { ...auto, ...required }),
      cost('unit', 'text', '单位', required),
      cost('price', 'money', '单价（元）', auto),
      cost('subtotal', 'formula', '小计（元）', {
        ...auto,
        rule: { op: 'multiply', a: 'qty', b: 'price', emptyAsZero: true },
      }),
      cost('lineNote', 'text', '备注'),
    ],
  }),
  cost('total', 'formula', '成本（元）', {
    ...auto,
    ...required,
    allowOverride: true,
    rule: { op: 'sum', table: 'lines', column: 'subtotal' },
  }),
  cost('cabinetQty', 'number', '柜子数量', { ...auto, ...required }),
  file(cost, 'costFile', '成本文件'),
  cost('costNote', 'memo', '成本核算说明', { span: 1 }),
  cost('costDivider', 'heading', '辅助线'),
  cost('costActor', 'text', '成本核算人', {
    derive: { op: 'actorOn', field: 'total', node: 'cost' },
  }),
  cost('costAt', 'date', '成本核算时间', {
    seconds: true,
    derive: { op: 'timeOn', field: 'total', node: 'cost' },
  }),
  section(sale, 'commercialTitle', '商务报价'),
  sale('offer', 'money', '报价（元）', { precision: 0, roundTo: 0, ...required }),
  sale('recheck', 'money', '成本复核（元）', auto),
  sale('profit', 'formula', '毛利润（元）', {
    ...auto,
    allowOverride: true,
    rule: { op: 'subtract', a: 'offer', b: 'recheck', fallback: 'total', emptyAsZero: true },
  }),
  sale('quotedRate', 'formula', '报价毛利率%', {
    ...auto,
    allowOverride: true,
    rule: {
      op: 'percent',
      a: 'offer',
      b: 'recheck',
      fallback: 'total',
      zero: 'zero',
      emptyAsZero: true,
    },
  }),
  file(sale, 'offerFile', '报价文件'),
  file(sale, 'recheckFile', '成本复核文件'),
  sale('offerNote', 'memo', '报价说明', { span: 1 }),
  section(check, 'auditTitle', '报价审核'),
  check('opinion', 'radio', '报价审核意见', {
    ...options(
      ['ok', '同意'],
      ['offerIssue', '不同意－报价问题'],
      ['costIssue', '不同意－成本问题'],
    ),
    ...required,
    span: 1,
  }),
  check('approvalTitle', 'heading', '报价批准'),
  check('approvalOpinion', 'radio', '报价批准意见', {
    ...options(['ok', '同意'], ['no', '不同意']),
    ...required,
    span: 1,
  }),
  section(track, 'trackingTitle', '项目跟踪'),
  track('followups', 'table', '跟进记录', {
    columns: [
      track('followAt', 'date', '时间', { seconds: true }),
      track('followNote', 'memo', '情况说明'),
    ],
  }),
  track('result', 'radio', '报价结案', {
    ...options(['won', '结案－中标'], ['lost', '结案－丢标']),
    ...required,
    span: 1,
  }),
  track('closedAt', 'date', '结案确认时间', {
    seconds: true,
    derive: { op: 'timeOn', field: 'result', node: 'track' },
  }),
  track('deal', 'money', '成交价格（元）', { ...auto, ...required, span: 2 }),
  track('dealRate', 'formula', '成交毛利率%', {
    ...auto,
    span: 2,
    rule: { op: 'percent', a: 'deal', b: 'total', zero: 'zero', emptyAsZero: true },
  }),
  track('lossReason', 'memo', '丢标原因', { span: 1 }),
  section(aux, 'auxTitle', '辅助区域（YC添加）'),
  aux('dailySeq', 'number', '1.序号', {
    precision: 0,
    system: true,
    help: '同一业务日的报价序号。',
  }),
  aux('registeredDate', 'text', '2.报价登记yyMMdd', { system: true }),
  aux('orderStatus', 'text', '3.报价下单状态', {
    default: '未下单',
    help: '原配置说明由订单助手回写。当前报价流程不产生订单。',
  }),
  aux('projectGroup', 'text', '4.项目类型-辅助', {
    derive: {
      op: 'optionGroup',
      field: 'projectType',
      values: ['assembly', 'lifting'],
      label: '成套起重',
    },
  }),
  aux('handover', 'member', '离职人员后续单据负责'),
  aux('approverName', 'text', '报价批准人员指定', {
    derive: { op: 'memberName', field: 'approver' },
  }),
  aux('secondApprover', 'member', '报价批准人员指定——单据审批', {
    derive: {
      op: 'catalogMatch',
      field: 'approverName',
      catalog: 'salesRegistry',
      match: 'personName',
      result: 'delegate',
    },
  }),
];
const baseRead = [
  'quoteNo',
  'customer',
  'owner',
  'issuer',
  'project',
  'projectType',
  'estimator',
  'approver',
  'briefNote',
  'due',
  'files',
  'files2',
  'files3',
  'files4',
];
const briefEdit = baseRead
  .filter((id) => !['quoteNo', 'owner'].includes(id))
  .concat('numberAction');
const costs = ['total', 'costFile', 'costNote'],
  sales = ['offer', 'recheck', 'profit', 'quotedRate', 'offerFile', 'recheckFile', 'offerNote'];
const briefCC = baseRead.filter((id) => id !== 'issuer');
const reviewCC = [...briefCC, ...costs, ...sales, 'opinion', 'approvalOpinion'];
function perms(read, edit) {
  const visibleTabs = new Set(
    fields.filter((f) => read.includes(f.id) || edit.includes(f.id)).map((f) => f.tab),
  );
  const headings = fields
    .filter((f) => f.headingStyle === 'section' && visibleTabs.has(f.tab))
    .map((f) => f.id);
  return Object.fromEntries(
    [...headings, ...read].map((id) => [id, 'read']).concat(edit.map((id) => [id, 'edit'])),
  );
}
const node = (id, label, kind, x, y, assign, read = [], edit = [], extra = {}) => ({
  id,
  label,
  kind,
  x,
  y,
  assign,
  defaultPermission: 'hide',
  permissions: perms(read, edit),
  ...extra,
});
const remind = (minutes, targets, message) => ({ minutes, targets, message });
const byDue = (reminders) => ({ mode: 'field', field: 'due', reminders });
const oneDay = (message) => ({
  mode: 'after',
  hours: 24,
  reminders: [remind(0, [handlers], message)],
});
const edge = (id, from, to, field, value) => ({
  id,
  from,
  to,
  ...(field ? { when: { field, op: 'eq', value } } : {}),
});
export const fullQuote = {
  title: '报价管理',
  description: '工程项目从报价备案、成本核算、商务报价到审批、跟踪与结案。',
  catalog: false,
  source: {
    form: '5c24dfbd5613f544d6f50737',
    flowVersion: 'V3',
    verified: '2026-12-10',
    groups: [
      '发起流程',
      '管理全部流程',
      '查看全部流程',
      '销售服务组-结束和激活流程',
      '所有权限',
      '技术部',
      '销售服务组_管理员',
    ],
  },
  tabs: [
    ['brief', '报价备案'],
    ['costing', '成本核算'],
    ['commercial', '商务报价'],
    ['audit', '报价审核'],
    ['tracking', '项目跟踪'],
    ['auxiliary', '辅助'],
  ].map(([id, title]) => ({ id, title })),
  fields,
  flow: {
    enabled: true,
    management: { operators: ['admin', 'service'], readers: ['service'] },
    handoverField: 'handover',
    channels: { inbox: true, dingtalk: true, app: false },
    withdraw: 'start',
    nodes: [
      node('start', '报价备案', 'start', 40, 100, mode('role', 'sales'), baseRead, briefEdit, {
        actions: { terminate: true },
      }),
      node(
        'cost',
        '成本核算',
        'stage',
        300,
        100,
        mode('field', 'estimator'),
        baseRead,
        [...costs, 'cabinetQty'],
        {
          cc: [appointed],
          actions: { back: 'previous', transfer: true },
          deadline: byDue([
            remind(
              180,
              [director, creator, handlers],
              '成本核算还未完成，距最迟报价时间还有3小时。',
            ),
            remind(
              120,
              [director, creator, handlers],
              '成本核算还未完成，距最迟报价时间还有2小时。',
            ),
            remind(60, [handlers], '成本核算即将到期。'),
            remind(0, [handlers], '成本核算已到截止时间。'),
          ]),
        },
      ),
      node(
        'business',
        '商务报价',
        'stage',
        560,
        100,
        anyOf(creator, relay),
        [...baseRead, ...costs],
        sales,
        {
          cc: [appointed],
          actions: { back: 'previous' },
          deadline: byDue([
            remind(120, [handlers], '商务报价距截止还有2小时。'),
            remind(60, [handlers], '商务报价距截止还有1小时。'),
          ]),
        },
      ),
      node(
        'review',
        '报价审核',
        'stage',
        560,
        350,
        director,
        [...baseRead, ...costs, ...sales],
        ['opinion'],
        {
          reselectOnReturn: true,
          cc: [creator, relay],
          actions: { back: ['cost', 'business'], terminate: true, print: true, comment: true },
          deadline: oneDay('价格审核未完成，请及时处理'),
        },
      ),
      node(
        'approve',
        '报价批准',
        'stage',
        300,
        350,
        anyOf(appointed, alternate),
        [...baseRead, ...costs, ...sales, 'opinion'],
        ['approvalOpinion'],
        {
          reselectOnReturn: true,
          cc: [director, creator, relay],
          actions: { back: ['start', 'cost', 'business'], print: true, comment: true },
          deadline: oneDay('报价批准已到处理时限。'),
        },
      ),
      node(
        'track',
        '项目跟踪',
        'stage',
        40,
        350,
        anyOf(creator, relay),
        [
          ...baseRead,
          ...costs,
          ...sales,
          'opinion',
          'approvalTitle',
          'approvalOpinion',
          'dealRate',
        ],
        ['followups', 'followAt', 'followNote', 'result', 'deal', 'lossReason'],
        {
          cc: [general, director, appointed],
          actions: { back: ['start', 'cost', 'business'] },
          deadline: oneDay('项目跟踪已到处理时限。'),
        },
      ),
      node('done', '流程结束', 'end', 40, 570, mode('creator')),
      node(
        'ccStart',
        '抄送总经理、业务经理',
        'cc',
        40,
        -55,
        anyOf(general, director, appointed),
        briefCC,
      ),
      node('ccReview', '抄送总经理', 'cc', 815, 350, anyOf(general), reviewCC),
    ],
    edges: [
      edge('e1', 'start', 'cost'),
      edge('e2', 'cost', 'business'),
      edge('e3', 'business', 'review'),
      edge('e4', 'review', 'approve', 'opinion', 'ok'),
      edge('e5', 'review', 'cost', 'opinion', 'costIssue'),
      edge('e6', 'review', 'business', 'opinion', 'offerIssue'),
      edge('e7', 'approve', 'track', 'approvalOpinion', 'ok'),
      {
        id: 'e8',
        from: 'approve',
        to: 'review',
        disabled: true,
        when: { field: '', op: 'eq', value: '' },
        issue: '源 V3 连线条件引用已删除字段。按业务决定保留异常，本线停用。',
      },
      {
        id: 'e9',
        from: 'track',
        to: 'done',
        when: { field: 'result', op: 'in', value: ['won', 'lost'] },
      },
      edge('e10', 'start', 'ccStart'),
      edge('e11', 'review', 'ccReview'),
    ],
  },
};
export const catalogDefinitions = [
  ['issuers', '公司开票资料', [field('company', 'text', '公司名称', 'base', required)]],
  [
    'salesRegistry',
    '业务员登记',
    [
      field('personName', 'text', '姓名', 'base', required),
      field('delegate', 'member', '报价单据审批人', 'base', { memberRole: 'approval' }),
    ],
  ],
];
export const referenceExamples = [
  ['issuer_a', 'issuers', { company: '示例报价单位 · 云川电气' }],
  ['issuer_b', 'issuers', { company: '示例报价单位 · 星桥设备' }],
  ['registry_a', 'salesRegistry', { personName: '周霖', delegate: 'approval2' }],
  ['registry_b', 'salesRegistry', { personName: '唐悦', delegate: 'approval' }],
];
