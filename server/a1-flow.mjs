import { allFields } from '../shared/model.js';
import { directory } from './accounts.mjs';
import { contractRegistration } from './a1-registration.mjs';
import { installContractMembers } from './a1-roles.mjs';
import { publishDefinition } from './publishing.mjs';

// Field keys in the order of the V26 permission matrix. Empty slots are source-only
// layout, descriptions, or controls represented by another field in this designer.
const fieldsBySourceOrder = [
  '', '', '', 'hasQuote', 'quoteRef', 'quoteRef', '',
  'buyer', 'buyerContacts', 'buyerContact_name', 'buyerContact_phone', 'buyerContact_fax',
  'buyerBilling', 'buyerBill_address', 'buyerBill_phone', 'buyerBill_bank', 'buyerBill_account', 'buyerBill_tax',
  'supplier', 'salesManager', 'supplierContacts', 'supplierContact_name', 'supplierContact_phone', 'supplierContact_fax',
  'supplierBilling', 'supplierBill_address', 'supplierBill_phone', 'supplierBill_bank', 'supplierBill_account', 'supplierBill_tax',
  '', 'registrar', 'registeredAt', 'contractNumberAction', 'contractNo', 'signedAt', 'signedPlace', 'description',
  '', 'layout', 'lineCount', 'lineStart', 'lineDivider', 'orderItems',
  'lineIndex', 'job', 'internalCode', 'purchaseNo', 'itemCode', 'productCode', 'codeDetails', 'refreshName', 'itemName',
  'cabinet', 'spec', 'materialProperty', 'color', 'packing', 'qty', 'canceledQty', 'netQty', 'qtyUnit', 'price',
  'subtotal', 'itemNotes', 'deliveryAt', 'needsDrawing', 'cabinetResolved', 'colorResolved', 'packingResolved', 'qtyUnitResolved',
  'drawingResolved', 'lineJoinKey', 'drawingState', 'needsDrawingMarker', 'deliveryJ1', 'itemCountMarker', 'noDrawingText',
  'lineIdentity', 'parsedProductCount', 'productResponse', 'erpChoice', 'erpCode', 'designPlannedAt',
  'contractTotal', 'amountWords', 'paymentTerms', 'urgency', 'termsDivider', 'qualityTerms', 'deliveryTerms', 'transportTerms',
  'packingTerms', 'breachTerms', 'disputeTerms', 'otherTerms', '', 'proofed', 'proofedAt', '', 'orderDrawings', 'contractScan',
  'noticeMemo', 'noticeConfirmed', 'noticeAt', '', 'designNeeded', 'technicalOwner', 'drawingDue', 'drawingNotes',
  'designAssignedAt', '', 'layoutOwner', 'layoutDivider', 'layoutDone', 'layoutDoneBy', 'layoutFile', 'layoutDoneAt', '',
  'nonstandard', 'powderDetails', 'earlyPurchase', 'earlyMaterials', 'materialName', 'materialSpec', 'materialQty', 'materialUnit',
  'materialNotes', 'materialFiles', 'materialsDue', 'purchaseRequestedAt', '', 'powderArrived', '', 'materialInStock',
  'notPurchasedReason', '', 'erpRegistered', 'contractAgreed',
];

const filingRead = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,33,34,35,36,37,38,39,40,41,42,43,45,46,47,48,49,50,51,52,53,54,56,57,58,60,61,62,63,64,65,66,67,68,69,70,71,84,85,86,87,88,89,90,91,92,93,94,95,99,100,101,102];
const filingEdit = [3,4,7,8,9,10,11,18,19,20,21,22,23,33,34,35,36,37,38,39,40,41,43,45,46,47,48,51,52,53,54,56,57,58,61,62,64,65,66,86,87,89,90,91,92,93,94,95,100,101,102];
const layoutRead = [6,7,18,19,20,21,30,31,32,34,35,37,43,45,46,47,48,49,52,53,54,56,57,60,61,64,65,66,88,89,90,91,92,93,94,95,99,100,102,103,104,111,112];
const permissions = {
  start: [filingRead, filingEdit],
  proof: [[...filingRead, 96, 97], [...filingEdit, 97]],
  review: [[1,2,3,4,5,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,34,35,36,37,39,41,42,43,45,46,47,48,49,50,52,53,54,56,57,60,61,62,63,64,65,66,84,85,86,87,88,89,90,91,92,93,94,95,100,101,102,138], [41,87,138]],
  generalManager: [[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,31,32,34,35,36,37,42,43,45,46,47,48,49,50,52,53,54,56,57,60,61,62,63,64,65,66,84,85,86,88,89,90,91,92,93,94,95,99,100,101,102,138], [138]],
  notice: [[6,7,8,9,10,11,18,19,20,21,22,23,30,34,35,36,37,43,45,46,47,48,49,50,52,53,54,56,57,60,61,62,63,64,65,66,84,85,86,88,89,90,91,92,93,94,95,99,100,101,102,103], [100,101,102,103]],
  design: [[6,7,18,19,20,21,30,31,32,34,35,37,43,45,46,47,48,49,52,53,54,56,57,60,61,64,65,66,88,89,90,91,92,93,94,95,99,100,102,103,104,105,106,107,108,109,115,116,117], [43,66,106,107,108,109]],
  materials: [[6,7,18,19,20,21,22,23,31,32,34,35,36,37,43,45,46,47,48,49,52,53,54,56,57,60,61,64,65,88,89,90,91,92,93,94,95,99,100,102,105,106,107,108,109,115,116,117,118,119,120,121,122,123,124,125,126,127,128,129], [119,120,121,122,123,124,125,126,127,128,129]],
  purchase: [[6,7,18,30,34,105,107,118,121,122,123,124,125,126,127,128,129,133,134,135], [134,135]],
  powder: [[6,7,18,34,37,105,107,118,119,120,129,131,132], [132]],
  financeRegister: [[6,7,18,19,31,32,34,35,37,42,43,49,52,53,54,56,57,60,61,62,63,84,85,86,88,89,90,91,92,93,94,95,136,137], [137]],
  purchasePrint: [[6,7,18,19,20,21,22,23,105,107,118,121,122,123,124,125,126,127,128,129,130], []],
  ccPmc: [[7,34,35,37,43,45,46,47,48,49,52,53,54,56,57,60,61,64,65,66,88,89,90,91,92,93,94,100], []],
  ccManager: [[3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,34,35,36,37,43,45,46,47,48,49,50,52,53,54,56,57,60,61,62,63,64,65,66,84,85,86,88,89,90,91,92,93,94,99,100,101,102], []],
  ccFinance: [[7,12,13,14,15,16,17,18,19,31,32,34,35,36,37,43,52,53,54,56,57,60,61,62,63,64,65,84,85,86,88,89,90,91,92,93,94,100,101], []],
  layoutAssign: [layoutRead, [112]],
  layoutComplete: [[...layoutRead,114,115,116,117], [114,116]],
};

const role = (value) => ({ mode: 'role', value });
const member = (value) => ({ mode: 'user', value });
const field = (value) => ({ mode: 'field', value });
const creator = { mode: 'creator' };
const candidates = (...targets) => ({ mode: 'anyOf', targets });
const deadline = { mode: 'after', hours: 1, reminders: [
  { minutes: 0, message: '有待办未完成，请及时处理', targets: [{ mode: 'handlers' }] },
] };
const eq = (field, value) => ({ field, op: 'eq', value });
const inYesNo = (field) => ({ field, op: 'in', value: ['yes', 'no'] });

export function a1Workflow(schema) {
  const known = new Set(allFields(schema).map((f) => f.id));
  const nodes = [];
  function node(id, label, kind, x, y, assign, extra = {}) {
    const [read, edit] = permissions[id] || [[], []];
    const mask = Object.fromEntries([...known].map((key) => [key, 'hide']));
    for (const [list, mode] of [[read, 'read'], [edit, kind === 'cc' ? 'read' : 'edit']])
      for (const index of list) {
        const key = fieldsBySourceOrder[index];
        if (known.has(key)) mask[key] = mode;
      }
    nodes.push({ id, label, kind, x, y, assign, defaultPermission: 'hide', permissions: mask, ...extra });
  }
  const stage = (id, label, x, y, assign, { actions, ...extra } = {}) =>
    node(id, label, 'stage', x, y, assign, { actions: { save: true, print: true, ...actions }, ...extra });
  node('start', '合同登记', 'start', 600, 32, { mode: 'any' }, { actions: { save: true, print: true, terminate: true } });
  stage('proof', '合同校对修改', 600, 154, candidates(creator, field('salesHandover')), { actions: { back: 'previous' } });
  stage('review', '合同评审', 600, 277, role('a1Review'), { deadline, actions: { back: 'previous', comment: true, terminate: true } });
  stage('generalManager', '总经理审批', 68, 420, candidates(member('manager')), { deadline, cc: [field('salesManager')], actions: { comment: true } });
  stage('notice', '合同通知', 68, 550, creator, { deadline, cc: [field('salesManager')] });
  stage('financeRegister', '合同登记（财务）', 68, 680, role('a1Finance'));
  stage('design', '设计任务分配', 600, 420, role('a1DesignLead'), { fixedRows: ['orderItems'] });
  stage('materials', '物料计划申报', 600, 550, candidates(field('technicalOwner'), field('technicalHandover')));
  stage('powder', '非标塑粉预订确认', 345, 690, role('a1Powder'), { cc: [field('technicalOwner')], actions: { print: false } });
  stage('purchasePrint', '采购单打印', 650, 690, role('a1Procurement'), { actions: { save: false, printLabel: '采购申请单打印' } });
  stage('purchase', '采购确认', 650, 810, role('a1Procurement'), { cc: [field('technicalOwner')] });
  stage('layoutAssign', '成套布局任务分配', 982, 420, role('a1LayoutLead'));
  stage('layoutComplete', '成套布局任务完成', 982, 550, { mode: 'field', value: 'layoutOwner' }, { actions: { transfer: true } });
  node('ccPmc', '抄送-PMC', 'cc', 965, 126, candidates(role('a1Pmc'), role('a1PmcSheet')));
  node('ccManager', '抄送-总经理', 'cc', 965, 215, candidates(role('manager')));
  node('ccFinance', '抄送-财务', 'cc', 965, 305, candidates(role('a1Finance')));
  node('end', '流程结束', 'end', 600, 966, creator);
  const edges = [
    ['start', 'proof'], ['proof', 'review', eq('proofed', 'checked')],
    ['review', 'design'], ['review', 'layoutAssign', eq('layout', 'yes')],
    ['review', 'generalManager', eq('sysCreator', 'a1Legacy'), '原配置比较一名已离职提交人。本站用历史提交人条件试用账号演练。'],
    ['review', 'ccPmc'], ['review', 'ccManager'], ['review', 'ccFinance'],
    ['generalManager', 'notice'], ['notice', 'financeRegister'], ['financeRegister', 'end'],
    ['layoutAssign', 'layoutComplete'], ['layoutComplete', 'end'], ['design', 'materials'],
    ['materials', 'powder', eq('nonstandard', 'yes')],
    ['materials', 'purchasePrint', { field: 'earlyPurchase', op: 'empty' }, '保留 V26 空值条件。物料节点的提前采购字段为必填。'],
    ['materials', 'end', { mode: 'all', conditions: [inYesNo('nonstandard'), inYesNo('earlyPurchase')] }],
    ['powder', 'end'], ['purchasePrint', 'purchase'], ['purchase', 'end'],
  ].map(([from, to, when, note], i) => ({ id: 'route' + (i + 1), from, to, ...(when && { when }), ...(note && { note }) }));
  return {
    ...schema,
    description: '按四表共享月号登记合同，按 A1 V26 流转审批与并行办理。',
    source: { form: 'A1.钣金外部订单', flowVersion: 'V26' },
    flow: { enabled: true, parallel: true, nodes, edges, withdraw: 'start',
      channels: { dingtalk: true, app: false }, management: { operators: ['service'] } },
  };
}

export function installContractFlow(db, stamp) {
  const key = 'a1-parallel-v26';
  if (db.prepare('SELECT 1 FROM studio_updates WHERE id=?').get(key)) return;
  const entry = db.prepare("SELECT * FROM forms WHERE id='a1-contract'").get();
  if (entry?.published !== 2) return;
  const values = db.prepare('SELECT ver,schema FROM versions WHERE form=? AND ver IN (1,2) ORDER BY ver').all(entry.id);
  if (values.length !== 2 || entry.draft !== values[1].schema ||
    JSON.stringify(contractRegistration(JSON.parse(values[0].schema))) !== values[1].schema) return;
  installContractMembers(db);
  const schema = a1Workflow(JSON.parse(entry.draft));
  const published = publishDefinition(db, entry.id, schema, directory(db), stamp);
  db.prepare('UPDATE forms SET draft=?,rev=rev+1,published=?,updated=? WHERE id=?')
    .run(JSON.stringify(schema), published, stamp, entry.id);
  db.prepare('INSERT INTO studio_updates VALUES(?,?)').run(key, stamp);
}
