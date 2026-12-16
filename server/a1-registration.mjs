import { contractSample } from './a1-definition.mjs';
import { directory } from './accounts.mjs';
import { publishDefinition } from './publishing.mjs';
import { makeFlow } from '../shared/model.js';
import { customerRows } from './seed.mjs';
import { referenceExamples } from './quote-definition.mjs';

const options = (...pairs) => pairs.map(([id, label]) => ({ id, label }));
const yes = options(['yes', '是']);
const yesNo = [...yes, { id: 'no', label: '否' }];
const confirmed = options(['confirmed', '确认']);
const f = (id, type, label, tab, more = {}) => ({
  id, type, label, tab, span: 1, required: false, ...more,
});
const hidden = { visibility: 'hide' };
const readOnly = { visibility: 'read' };
const required = { required: true };
const full = { span: 2 };
const date = { seconds: true };
const autoTime = { ...readOnly, ...date, initial: 'now', system: true };
const filing = 'contract';
const p = 'parties';

const contacts = [ ['name', '姓名'], ['phone', '电话'], ['fax', '传真'] ];
const invoices = [ ['address', '地址'], ['phone', '电话'], ['bank', '开户行'], ['account', '帐号'], ['tax', '税号'] ];
function columns(config, prefix, tab) {
  return config.map(([id, label]) => f(prefix + id, 'text', label, tab));
}
function companyTable(id, title, config, prefix, tab, more) {
  return f(id, 'table', title, tab, { ...full, columns: columns(config, prefix, tab), ...more });
}
function partyFields(lookup, prefix, representativeLabel, invoiceLabel) {
  const contact = companyTable(prefix + 'Contacts', representativeLabel, contacts, prefix + 'Contact_', p);
  const invoice = companyTable(prefix + 'Billing', invoiceLabel, invoices, prefix + 'Bill_', p, readOnly);
  const tableMappings = [ [contact, 'contacts'], [invoice, 'billing'] ].map(([to, from]) => ({
    from, to: to.id,
    columns: to.columns.map((c) => ({ from: from + '_' + c.id.split('_').at(-1), to: c.id })),
  }));
  return [ { ...lookup, tableMappings }, contact, invoice ];
}

const item = (id, type, label, more) => f(id, type, label, filing, more);
const text = (id, label, more) => item(id, 'text', label, more);
const option = (id, label, category) => item(id, 'lookup', label, {
  required: ['cabinet', 'qtyUnit'].includes(id),
  source: 'contractOptions', display: 'optionName', catalogFilter: { field: 'optionType', value: category },
  mappings: [{ from: 'optionName', to: id + 'Resolved', mode: 'replace' }],
});
const numeric = (id, label, more) => item(id, 'number', label, { precision: 4, min: 0, ...more });
const quantity = { precision: 4, min: 0, freePrecision: true };
const productSearch = { op: 'catalogText', field: 'itemCode', trigger: 'refreshName', value: 'refresh', catalog: 'contractProducts', match: 'itemKey', result: 'productText' };
const lineMappings = [
  ['job', '工装编号/项目号'], ['internalCode', '内部码'], ['purchaseNo', '采购编号/订单号码'],
  ['itemCode', '编码'], ['itemName', '名称'], ['cabinet', '柜型'], ['spec', '规格型号（W×D×H）'],
  ['color', '柜体颜色'], ['packing', '包装方式'], ['qty', '数量'], ['qtyUnit', '单位'],
  ['price', '含税单价（元）'], ['itemNotes', '备注'], ['deliveryAt', '合同交货时间'], ['needsDrawing', '是否需要图纸设计'],
];
const orderColumns = [
  numeric('lineIndex', '序号', { ...hidden, precision: 0, derive: { op: 'rowPosition' } }),
  text('job', '工装编号/项目号', required),
  text('internalCode', '内部码', required),
  text('purchaseNo', '采购编号/订单号码', required),
  text('itemCode', '编码', required),
  text('productCode', '产品编码', { required: true, derive: { op: 'lineCode', field: 'contractNo', start: 'lineStart', defaultPrefix: 'ST.' } }),
  text('codeDetails', '编码明细-前端返回', { ...required, derive: { ...productSearch, fallbackToInput: true } }),
  item('refreshName', 'select', '刷新产品名称', { options: options(['refresh', '查询样例资料']) }),
  text('itemName', '名称', required),
  option('cabinet', '柜型', 'cabinet'),
  text('spec', '规格型号（W×D×H）', required),
  text('materialProperty', '物料属性', hidden),
  option('color', '柜体颜色', 'color'),
  option('packing', '包装方式', 'packing'),
  numeric('qty', '数量', { ...quantity, ...required }),
  numeric('canceledQty', '取消数量', quantity),
  item('netQty', 'formula', '订单数量', { ...quantity, ...required, rule: { op: 'subtract', a: 'qty', b: 'canceledQty', emptyAsZero: true } }),
  option('qtyUnit', '单位', 'unit'),
  item('price', 'money', '含税单价（元）', { ...required, precision: 2, min: 0 }),
  item('subtotal', 'formula', '小计（元）', { precision: 2, rule: { op: 'multiply', a: 'price', b: 'netQty' } }),
  text('itemNotes', '备注'),
  item('deliveryAt', 'date', '合同交货时间', required),
  item('needsDrawing', 'select', '是否需要图纸设计', { ...required, default: 'yes', options: options(['yes', '需要'], ['no', '不需要']) }),
  text('cabinetResolved', '柜型-查询', { ...hidden, system: true }),
  text('colorResolved', '柜体颜色-查询', { ...hidden, system: true }),
  text('packingResolved', '包装方式-查询', { ...hidden, system: true }),
  text('qtyUnitResolved', '单位-查询', { ...hidden, system: true }),
  text('drawingResolved', '图纸是否设计-查询', hidden),
  text('lineJoinKey', '钣金外部订单编号+名称+柜型+规格型号-J1', {
    ...hidden, derive: { op: 'rowText', prefixField: 'contractNo', parts: ['itemName', 'cabinet', 'spec'] },
  }),
  numeric('drawingState', '设计状态（0/-1）-J1', {
    ...hidden, min: -1, derive: { op: 'optionNumber', field: 'needsDrawing', value: 'yes', yes: '0', no: '-1' },
  }),
  numeric('needsDrawingMarker', '是否需要设计数字标记', {
    ...hidden, derive: { op: 'optionNumber', field: 'needsDrawing', value: 'yes', yes: '1', no: '0' },
  }),
  text('deliveryJ1', '合同交货时间-J1', { ...hidden, derive: { op: 'datePart', field: 'deliveryAt' } }),
  numeric('itemCountMarker', '计数', { ...hidden, precision: 0, default: '1' }),
  text('noDrawingText', '不需要设计的产品信息', {
    ...hidden, derive: { op: 'rowText', parts: ['job', 'purchaseNo', 'itemName', 'cabinet', 'spec', 'qty', 'qtyUnit', 'deliveryJ1'],
      separator: '♀', suffix: '♂', trigger: 'needsDrawing', value: 'no' },
  }),
  text('lineIdentity', '随机码', { ...hidden, derive: { op: 'rowIdentity' } }),
  numeric('parsedProductCount', '前端返回编码明细数量', hidden),
  text('productResponse', '前端返回文本', {
    ...hidden,
    derive: productSearch,
  }),
  item('erpChoice', 'lookup', 'ERP编码选择', {
    source: 'contractProducts', display: 'erpKey', mappings: [{ from: 'erpKey', to: 'erpCode', mode: 'replace' }],
  }),
  text('erpCode', 'ERP编码', { ...readOnly, system: true }),
  item('designPlannedAt', 'date', '设计计划完成时间', hidden),
];

function stageFields() {
  const stage = (tab) => (id, type, label, more) => f(id, type, label, tab, { ...hidden, ...more });
  const proofreading = stage('proofreading'), notify = stage('contractNotice');
  const design = stage('designAssignment'), layout = stage('layoutAssignment');
  const material = stage('procurement'), finance = stage('finance'), review = stage('contractReview');
  const nonstandard = { field: 'nonstandard', value: 'yes' };
  const early = { field: 'earlyPurchase', value: 'yes' };
  const when = (mode, ...conditions) => ({ visibleWhen: { mode, conditions } });
  return [
    proofreading('proofed', 'radio', '合同校对', { ...required, options: options(['checked', '合同已打印校对，所有信息无误']) }),
    proofreading('proofedAt', 'date', '提交时间', { ...date, derive: { op: 'timeOn', field: 'proofed' } }),
    notify('orderDrawings', 'file', '订货图纸上传', { ...full, visibility: 'edit', maxMB: 500 }),
    notify('contractScan', 'file', '合同扫描件上传', { ...full, visibility: 'edit', maxMB: 500 }),
    notify('noticeMemo', 'memo', '合同执行注意事项', { ...full, visibility: 'edit' }),
    notify('noticeConfirmed', 'radio', '通知确认', { options: confirmed }),
    notify('noticeAt', 'date', '合同通知时间', { ...date, derive: { op: 'timeOn', field: 'noticeConfirmed' } }),
    design('designNeeded', 'radio', '是否需要图纸设计', { ...required, options: yesNo }),
    design('technicalOwner', 'member', '指定技术负责人', required),
    design('drawingDue', 'date', '图纸要求完成日期'),
    design('drawingNotes', 'memo', '图纸设计注意事项', full),
    design('designAssignedAt', 'date', '任务分配日期时间', { ...date, derive: { op: 'timeOn', field: 'technicalOwner' } }),
    layout('layoutOwner', 'member', '指定成套布局人员', required),
    layout('layoutDivider', 'heading', '布局完成', full),
    layout('layoutDone', 'radio', '成套布局任务完成', { ...required, options: options(['done', '完成']) }),
    layout('layoutDoneBy', 'text', '任务完成人员', { derive: { op: 'actorOn', field: 'layoutDone' } }),
    layout('layoutFile', 'file', '附件', { ...full, maxMB: 500 }),
    layout('layoutDoneAt', 'date', '任务完成时间', { ...date, derive: { op: 'timeOn', field: 'layoutDone' } }),
    material('nonstandard', 'radio', '是否非标喷塑', { ...required, options: yesNo }),
    material('powderDetails', 'memo', '色卡号与喷塑面积估算', { ...full, ...when('all', nonstandard) }),
    material('earlyPurchase', 'radio', '是否有物料需提前采购', { ...required, options: yesNo }),
    material('earlyMaterials', 'table', '需提前采购的物料', {
      ...full, ...when('all', early), columns: [
        material('materialName', 'text', '名称', { ...required, visibility: 'edit' }),
        material('materialSpec', 'text', '规格型号', { ...required, visibility: 'edit' }),
        material('materialQty', 'number', '数量', { ...required, ...quantity, visibility: 'edit' }),
        material('materialUnit', 'text', '单位', { ...required, visibility: 'edit' }),
        material('materialNotes', 'memo', '备注', { visibility: 'edit' }),
        material('materialFiles', 'file', '附件', { maxMB: 500, visibility: 'edit' }),
      ],
    }),
    material('materialsDue', 'date', '需求时间', when('any', nonstandard, early)),
    material('purchaseRequestedAt', 'date', '申购时间', when('any', nonstandard, early)),
    material('powderArrived', 'radio', '非标塑粉到货确认', { options: options(['factory', '塑粉厂采购，已确认到货'], ['self', '自购，已确认到货']) }),
    material('materialInStock', 'radio', '提前采购物料入库确定', { ...required, options: options(['stored', '检验合格，已入库'], ['skip', '不采购']) }),
    material('notPurchasedReason', 'memo', '不采购原因反馈', full),
    finance('erpRegistered', 'radio', '财务合同登记', { options: options(['done', 'ERP已登记']) }),
    review('contractAgreed', 'radio', '是否同意', { ...required, options: yes }),
  ];
}

function supportFields() {
  const a = (id, type, label, more) => f(id, type, label, 'auxiliary', { ...hidden, ...more });
  const system = { system: true };
  const fieldList = [
    a('jingneng', 'text', '1.京能-J1'),
    a('contractMonth', 'text', '2.合同登记yyMM', system),
    a('supplierCode', 'text', '3.供方公司合同编码代码', system),
    a('contractSequence', 'number', '4.序号', { ...system, precision: 0, min: 1 }),
    a('assemblyOrder', 'text', '5.成套订单编号-J1'),
    a('sheetOrderType', 'text', '6.钣金订单类-J1'),
    a('technicalOwnerName', 'text', '7.技术负责人（单行文本）-J1', { derive: { op: 'memberName', field: 'technicalOwner' } }),
    a('assistantTrigger', 'text', '8.触发智能助手Y/N'),
    a('monthlyKey', 'text', '9.yyMM+序号（四个表单预防重复）', system),
    a('one', 'number', '10.固定数字1', { precision: 0, default: '1' }),
    a('intermediateTrigger', 'number', '11.触发中间表', { precision: 0, help: '联验合同通知和生产中间表时配置。' }),
    a('noDesignDetails', 'table', '12.不需设计产品详情', { ...full, columns: columns([
      ['key', '钣金订单编号+名称+柜型+规格型号'], ['job', '工装编号'], ['purchase', '采购编号'],
      ['name', '名称'], ['cabinet', '柜型'], ['size', '规格型号（H×W×D）'], ['qty', '数量'],
      ['unit', '单位'], ['delivery', '交货日期'], ['assembly', '成套订单编号'], ['order', '钣金订单编号'],
      ['kind', '钣金订单类型'], ['buyer', '需方'], ['tech', '技术负责人'], ['jing', '京能'],
      ['combined', '1.单条产品所有信息组合'], ['index', '2.序号'],
    ], 'noDesign_', 'auxiliary') }),
    a('hasNoDesign', 'text', '13.是否存在不需要设计的产品（yes/no）'),
    a('noDesignList', 'memo', '14.所有不需要设计产品详情-集合'),
    a('noDesignCount', 'number', '15.不需要设计的产品行数', { precision: 0 }),
    a('lineIds', 'memo', '自动编号-子表单随机码集合', { derive: { op: 'columnList', table: 'orderItems', column: 'lineIdentity' } }),
    a('qtyCollection', 'memo', '数量核对-子表单数量集合', { derive: { op: 'columnList', table: 'orderItems', column: 'qty' } }),
    a('parsedCollection', 'memo', '数量核对-子表单前端返回数量集合', { derive: { op: 'columnList', table: 'orderItems', column: 'parsedProductCount' } }),
    a('drawingCompletion', 'text', '16.钣金设计状态'),
    a('canceledAt', 'date', '数量取消日期时间'),
    a('canceledBy', 'member', '数量取消人员'),
    a('canceledTotal', 'formula', '数量取消合计', { precision: 4, freePrecision: true, rule: { op: 'sum', table: 'orderItems', column: 'canceledQty' } }),
    a('salesHandover', 'member', '商务离职后续负责人'),
    a('technicalHandover', 'member', '技术离职后续负责人'),
    a('firstDelivery', 'date', '13.合同交货时间', { derive: { op: 'firstCell', table: 'orderItems', column: 'deliveryAt' } }),
  ];
  return [...fieldList, ...lineMappings.map(([col, label], i) =>
    f('copy_' + col, 'memo', (i + 1) + '-' + label + '复制集合', 'lineCopy', {
      ...hidden, derive: { op: 'columnList', table: 'orderItems', column: col },
    }))];
}

export function contractRegistration(legacy = contractSample()) {
  const fields = Object.fromEntries(legacy.fields.map((field) => [field.id, field]));
  const buyer = partyFields(fields.buyer, 'buyer', '需方代表', '需方开票资料');
  const supplier = partyFields({ ...fields.supplier, mappings: [{ from: 'contractCode', to: 'supplierCode', mode: 'replace' }] }, 'supplier', '供方代表', '供方开票资料');
  return {
    ...legacy,
    description: '登记供需资料和订货明细，按登记年月生成合同编号。可选关联报价。',
    tabs: [...legacy.tabs, ...[
      ['proofreading', '合同校对'], ['contractNotice', '1.合同通知'],
      ['designAssignment', '2.设计任务分配'], ['layoutAssignment', '2.1成套布局任务'],
      ['procurement', '3.物料申购管理'], ['finance', '4.合同登记'], ['contractReview', '合同评审审批'],
      ['auxiliary', '辅助区域'], ['lineCopy', '辅助区域2-合同内容复制'],
    ].map(([id, title]) => ({ id, title }))],
    fields: [
      fields.hasQuote, fields.quoteRef,
      ...buyer, supplier[0], fields.salesManager, ...supplier.slice(1),
      item('registrar', 'member', '登记人', { ...readOnly, initial: 'actor', system: true }),
      item('registeredAt', 'date', '登记日期', autoTime),
      item('contractNumberAction', 'radio', '合同编号生成及刷新', {
        options: options(['generate', '生成编号'], ['refresh', '刷新编号']), default: 'generate',
      }),
      item('contractNo', 'serial', '合同编号', {
        ...required,
        help: '首次保存或提交时自动生成。草稿按原登记月份取号，已登记合同保留原号。',
        serial: {
          prefix: '', period: 'month', group: 'contracts', digits: 3,
          dateField: 'registeredAt', prefixLookup: 'supplier', prefixField: 'supplierCode',
          trigger: 'contractNumberAction', refreshValue: 'refresh',
          sequence: 'contractSequence', date: 'contractMonth', key: 'monthlyKey',
        },
      }),
      fields.signedAt, fields.signedPlace, fields.description, fields.layout,
      numeric('lineCount', '行数', { precision: 0, min: 1, max: 500 }),
      numeric('lineStart', '起始编号(默认起始1)', { precision: 0, min: 1, max: 99999999 }),
      item('lineDivider', 'heading', '1) 订货明细、价格及付款方式', { ...full, headingStyle: 'section' }),
      item('orderItems', 'table', '订货明细', { ...required, ...full, columns: orderColumns, batchFrom: 'lineCount', copyColumns: lineMappings.map(([id]) => id) }),
      item('contractTotal', 'formula', '合计（元）', { precision: 2, rule: { op: 'sum', table: 'orderItems', column: 'subtotal' } }),
      text('amountWords', '总金额（大写）', { derive: { op: 'upperRmb', field: 'contractTotal' } }),
      item('paymentTerms', 'memo', '付款方式', { ...required, ...full }),
      item('urgency', 'radio', '常规/加急', { ...required, options: options(['regular', '常规'], ['rush', '加急']) }),
      item('termsDivider', 'heading', '2) 合同条款', { ...full, headingStyle: 'section' }),
      ...[
        ['qualityTerms', '质量要求、技术标准、供方对质量负责的条件和期限'],
        ['deliveryTerms', '交货时间、地点及联系人'], ['transportTerms', '运输方式和费用承担'],
        ['packingTerms', '包装'], ['breachTerms', '违约责任'], ['disputeTerms', '解决合同纠纷的方式'], ['otherTerms', '其他'],
      ].map(([id, label]) => item(id, 'memo', label, { ...full, required: id === 'deliveryTerms' })),
      ...stageFields(), ...supportFields(),
    ],
  };
}

function addExample(db, id, form, ver, value, stamp) {
  db.prepare('INSERT OR IGNORE INTO records VALUES(?,?,?,\'admin\',NULL,NULL,\'stored\',?,\'[]\',1,?)')
    .run(id, form, ver, JSON.stringify(value), stamp);
}

function addCatalog(db, id, title, fields, rows, members, stamp) {
  if (db.prepare('SELECT id FROM forms WHERE id=?').get(id)) return;
  const schema = { title, description: 'A1 合同登记使用的可维护资料。初始记录为示例。', catalog: true, tabs: [{ id: 'base', title: '资料' }], fields, flow: makeFlow() };
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(id, JSON.stringify(schema), stamp);
  const ver = publishDefinition(db, id, schema, members, stamp);
  db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver, id);
  for (const [key, value] of rows) addExample(db, key, id, ver, value, stamp);
}

function extendCompanyCatalog(db, id, members, stamp) {
  const entry = db.prepare('SELECT * FROM forms WHERE id=?').get(id);
  if (!entry?.published) return;
  const json = db.prepare('SELECT schema FROM versions WHERE form=? AND ver=?').get(id, entry.published).schema;
  const schema = JSON.parse(json);
  const tab = schema.tabs[0].id;
  const added = [companyTable('contacts', '公司代表', contacts, 'contacts_', tab), companyTable('billing', '开票资料', invoices, 'billing_', tab)];
  if (id === 'issuers') added.unshift(f('contractCode', 'text', '合同编号代码', tab, { help: '用于生成合同号。示例公司请使用试用代码。' }));
  const fields = added.filter((field) => !schema.fields.some((old) => old.id === field.id));
  if (!fields.length) return;
  schema.fields.push(...fields);
  const ver = publishDefinition(db, id, schema, members, stamp);
  db.prepare('UPDATE forms SET published=?,draft=?,rev=rev+1,updated=? WHERE id=?')
    .run(ver, entry.draft === json ? JSON.stringify(schema) : entry.draft, stamp, id);
  const examples = id === 'customers' ? customerRows : referenceExamples.filter(([, form]) => form === id)
    .map(([key, , value]) => [key, value]);
  const builtin = new Map(examples);
  for (const row of db.prepare('SELECT id,body FROM records WHERE form=? AND ver=?').all(id, entry.published)) {
    let value = JSON.parse(row.body);
    if (JSON.stringify(builtin.get(row.id)) === JSON.stringify(value)) {
      value = { ...value,
        contacts: [{ _row: 'contact_example', contacts_name: '示例联系人', contacts_phone: '000-00000000', contacts_fax: '' }],
        billing: [{ _row: 'billing_example', billing_address: '示例地址（试用）', billing_phone: '000-00000000', billing_bank: '示例开户行', billing_account: '演示帐号', billing_tax: '演示税号' }],
        ...(id === 'issuers' && { contractCode: row.id === 'issuer_a' ? 'HT-A' : 'HT-B' }),
      };
    }
    db.prepare('UPDATE records SET ver=?,body=?,rev=rev+1 WHERE id=?').run(ver, JSON.stringify(value), row.id);
  }
}

export function installRegistration(db, stamp,blank=false) {
  const key = 'a1-registration-v2';
  if (db.prepare('SELECT 1 FROM studio_updates WHERE id=?').get(key)) return;
  const entry = db.prepare("SELECT * FROM forms WHERE id='a1-contract'").get();
  if (entry?.published !== 1) return;
  const installed = db.prepare("SELECT schema FROM versions WHERE form='a1-contract' AND ver=1").get().schema;
  const fingerprint = (schema) => JSON.stringify({ ...schema, flow: { ...schema.flow, edges: schema.flow.edges.map(({ id, ...edge }) => edge) } });
  if (entry.draft !== installed || fingerprint(JSON.parse(installed)) !== fingerprint(contractSample())) return;

  const members = directory(db);
  extendCompanyCatalog(db, 'customers', members, stamp);
  extendCompanyCatalog(db, 'issuers', members, stamp);
  addCatalog(db, 'contractOptions', 'A1 订货选项资料', [
    f('optionName', 'text', '选项名称', 'base', required),
    f('optionType', 'select', '类别', 'base', { ...required, options: options(['cabinet', '柜型'], ['color', '颜色'], ['packing', '包装'], ['unit', '单位']) }),
  ], [
    ['cabinet', '工控柜'], ['cabinet', '机柜'], ['cabinet', '箱体'], ['color', '灰白色'], ['color', '黑色'],
    ['packing', '木箱'], ['packing', '纸箱'], ['unit', '台'], ['unit', '个'], ['unit', '套'],
  ].map(([optionType, optionName], i) => ['contract_option_' + i, { optionType, optionName }]), members, stamp);
  addCatalog(db, 'contractProducts', 'A1 产品与 ERP 编码资料', [
    f('itemKey', 'text', '产品编码', 'base', { ...required, unique: true }),
    f('productText', 'text', '名称明细', 'base', required),
    f('erpKey', 'text', 'ERP 编码', 'base'),
  ], blank?[]:['01', '02'].map((key) => ['contract_product_' + key, {
    itemKey: 'SAMPLE-' + key, productText: '试用产品名称明细 ' + key, erpKey: 'ERP-DEMO-' + key,
  }]), members, stamp);
  const schema = contractRegistration(JSON.parse(installed));
  const ver = publishDefinition(db, entry.id, schema, members, stamp);
  db.prepare('UPDATE forms SET published=?,draft=?,rev=rev+1,updated=? WHERE id=?')
    .run(ver, JSON.stringify(schema), stamp, entry.id);
  db.prepare('INSERT INTO studio_updates VALUES(?,?)').run(key, stamp);
}
