import { people } from '../shared/model.js';
import { enableExamples } from './accounts.mjs';
import { publishDefinition } from './publishing.mjs';
import { referenceExamples } from './quote-definition.mjs';
import { customerRows } from './seed.mjs';
import { entryNode, fail, formRow, now, prepareValues, transaction, version } from './store.mjs';

// Only existing factory samples can be enriched. Never infer identities from a company name.
const samples = {
  client_a: { customerCode: 'DEMO-C01', customerClass: '设备厂商', businessType: '钣金', contact: '甲方工程部' },
  client_b: { customerCode: 'DEMO-C02', customerClass: '制造企业', businessType: '成套', contact: '乙方采购部' },
  client_c: { customerCode: 'DEMO-C03', customerClass: '工程服务商', businessType: '配件与服务', contact: '丙方项目部' },
  issuer_a: { issuerCode: 'DEMO-Q01', issuerShort: '云川电气', contact: '云川商务部' },
  issuer_b: { issuerCode: 'DEMO-Q02', issuerShort: '星桥设备', contact: '星桥商务部' },
};
const companies = new Map([
  ...customerRows,
  ...referenceExamples.filter(([, form]) => form === 'issuers').map(([id, , value]) => [id, value]),
]);
const field = (tab, id, label, more = {}) => ({
  id, label, tab, type: 'text', required: false, span: 1, ...more,
});
function extend(schema, buyer) {
  const { fields } = schema;
  const tab = fields[0].tab;
  const extra = buyer ? [
    field(tab, 'customerCode', '客户编码', { unique: true }),
    field(tab, 'customerClass', '客户分类'),
    field(tab, 'businessType', '客户业务类型'),
    field(tab, 'creditReview', '信用评估'),
  ] : [
    field(tab, 'issuerCode', '报价单位编码', { unique: true }),
    field(tab, 'issuerShort', '报价单位简称'),
  ];
  fields.splice(fields.findIndex((f) => f.id === 'contacts'), 0, ...extra);
  fields.find((f) => f.id === 'contacts').columns.push(field(tab, 'contacts_email', '联系邮箱'));
  schema.description = buyer
    ? '报价备案按客户全称选择，自动带出简称和所属业务员。DEMO 编码仅用于试用。'
    : '报价登记时选择公司名称。报价单位编码与合同编号代码分别维护，DEMO 编码仅用于试用。';
}
function sampleValues(id, old, buyer) {
  const { contact, ...fields } = samples[id];
  const code = fields.customerCode || fields.issuerCode;
  const index = Object.keys(samples).indexOf(id) + 1;
  const phone = '000-0000000' + index;
  return {
    ...old, ...fields,
    ...(buyer && { creditReview: '未评估（试用）' }),
    contacts: [{
      ...old.contacts[0], contacts_name: '示例 · ' + contact, contacts_phone: phone,
      contacts_email: code.toLowerCase() + '@example.invalid',
    }],
    billing: [{
      ...old.billing[0], billing_address: '示例园区 ' + index + ' 号楼（试用）', billing_phone: phone,
      billing_bank: '示例开户行 ' + index, billing_account: code + '-ACCOUNT', billing_tax: code + '-TAX',
    }],
  };
}
function isOriginal(row, value) {
  const base = companies.get(row.id);
  return base && row.owner === 'admin' && row.rev === 2 && row.history === '[]' &&
    JSON.stringify(value) === JSON.stringify({
      ...base,
      contacts: [{ _row: 'contact_example', contacts_name: '示例联系人', contacts_phone: '000-00000000', contacts_fax: '' }],
      billing: [{ _row: 'billing_example', billing_address: '示例地址（试用）', billing_phone: '000-00000000',
        billing_bank: '示例开户行', billing_account: '演示帐号', billing_tax: '演示税号' }],
      ...(row.form === 'issuers' && { contractCode: row.id === 'issuer_a' ? 'HT-A' : 'HT-B' }),
    });
}
function updateCatalog(db, form, user, stamp) {
  const entry = formRow(db, form);
  const key = 'quote-trial-v1-' + form;
  if (db.prepare('SELECT 1 FROM studio_updates WHERE id=?').get(key))
    return { form, updated: 0, status: '已配置' };
  const buyer = form === 'customers';
  const schema = version(db, form, entry.published);
  const expected = buyer ? 'company,short,rep,contacts,billing' : 'company,contractCode,contacts,billing';
  if (entry.published !== 2 || entry.rev !== 2 || JSON.stringify(schema) !== entry.draft ||
      !schema.catalog || schema.fields.map((f) => f.id).join(',') !== expected)
    return { form, updated: 0, status: '已保留自定义版本或草稿' };
  extend(schema, buyer);
  const ver = publishDefinition(db, form, schema, user.directory, stamp);
  const node = entryNode(schema, user, form);
  let updated = 0;
  for (const row of db.prepare("SELECT * FROM records WHERE form=? AND ver=? AND phase='stored'").all(form, entry.published)) {
    const previous = JSON.parse(row.body);
    if (!isOriginal(row, previous)) continue;
    const values = prepareValues(db, schema, node, {}, sampleValues(row.id, previous, buyer), {}, user, true, stamp);
    const history = [{ actor: user.id, at: stamp, action: '补充报价试用资料', fromLabel: schema.title }];
    updated += db.prepare('UPDATE records SET ver=?,body=?,history=?,rev=rev+1,updated=? WHERE form=? AND id=? AND rev=?')
      .run(ver, JSON.stringify(values), JSON.stringify(history), stamp, form, row.id, row.rev).changes;
  }
  db.prepare('UPDATE forms SET published=?,draft=?,rev=rev+1,updated=? WHERE id=?')
    .run(ver, JSON.stringify(schema), stamp, form);
  db.prepare('INSERT INTO studio_updates VALUES(?,?)').run(key, stamp);
  return { form, updated, status: '已配置' };
}

// Explicit administrator action only. No setup writes on application startup.
export function setupQuoteTrial(db, user) {
  if (!user.roles.includes('admin')) fail(403, '仅管理员可配置报价试用');
  return transaction(db, () => {
    const stamp = now();
    const catalogs = ['customers', 'issuers'].map((form) => updateCatalog(db, form, user, stamp));
    const accounts = enableExamples(db, people, { pristineOnly: true });
    return { catalogs, accounts };
  });
}
