import { makeFlow } from '../shared/model.js';
import { directory } from './accounts.mjs';
import { publishDefinition } from './publishing.mjs';

const field = (id, type, label, tab, settings = {}) => ({
  id,
  type,
  label,
  tab,
  span: 1,
  required: false,
  ...settings,
});
const yesNo = [
  { id: 'yes', label: '是' },
  { id: 'no', label: '否' },
];
const company = (id, label, source) =>
  field(id, 'lookup', label, 'parties', {
    required: true,
    source,
    display: 'company',
    mappings: [],
  });
export function contractSample() {
  return {
    title: 'A1 钣金外部订单 · 合同登记',
    description: '登记合同，并按业务需要关联报价。',
    catalog: false,
    tabs: [
      { id: 'quoteLink', title: '相关报价' },
      { id: 'parties', title: '需方及供方信息' },
      { id: 'contract', title: '合同内容' },
    ],
    fields: [
      field('hasQuote', 'radio', '是否存在对应的报价单', 'quoteLink', {
        required: true,
        options: yesNo,
        help: '没有对应报价单时请选择“否”。',
      }),
      field('quoteRef', 'lookup', '报价编号', 'quoteLink', {
        source: 'quote',
        display: 'quoteNo',
        mappings: [],
        referenceFields: ['costFile', 'offerFile', 'total', 'offer', 'deal', 'dealRate'],
        enabledWhen: { field: 'hasQuote', value: 'yes' },
        span: 2,
      }),
      company('buyer', '需方', 'customers'),
      company('supplier', '供方', 'issuers'),
      field('salesManager', 'member', '业务经理', 'parties', { required: true }),
      field('contractNo', 'text', '合同编号', 'contract', {
        required: true,
        unique: true,
        help: '试用样表手工登记合同编号，同一编号只可登记一次。',
      }),
      field('signedAt', 'date', '签订时间', 'contract', { required: true }),
      field('signedPlace', 'text', '合同签订地', 'contract'),
      field('description', 'memo', '订单简要描述', 'contract', { required: true, span: 2 }),
      field('layout', 'radio', '是否需要成套布局', 'contract', {
        options: [{ id: 'yes', label: '是' }],
      }),
    ],
    flow: makeFlow(),
  };
}
export function installContract(db, stamp) {
  const id = 'a1-contract';
  if (db.prepare('SELECT id FROM forms WHERE id=?').get(id)) return;
  const schema = contractSample();
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(id, JSON.stringify(schema), stamp);
  try {
    const published = publishDefinition(db, id, schema, directory(db), stamp);
    db.prepare('UPDATE forms SET published=? WHERE id=?').run(published, id);
  } catch (error) {
    // A workspace may have published its own quotation fields. Keep the sample editable there.
    if (error.status !== 422) throw error;
  }
}
