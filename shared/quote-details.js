// A designer preset, applied explicitly to a clean v2 draft. Existing records keep their schema.
const decimal = { precision: 8, freePrecision: true, roundTo: 8 };
const catalog = (value) => ({
  type: 'lookup', source: 'contractOptions', display: 'optionName',
  catalogFilter: { field: 'optionType', value }, mappings: [],
});
const column = (id, label, type, settings = {}) => ({
  id, label, type, tab: 'commercial', span: 1, required: false, ...settings,
});
const required = { required: true };
const editableColumns = (table) => table.columns.filter((f) => f.type !== 'formula').map((f) => f.id);

export function canAddQuoteDetails(schema) {
  if (schema?.source?.form !== '5c24dfbd5613f544d6f50737') return false;
  const fields = new Map(schema.fields.map((f) => [f.id, f]));
  return !fields.has('offerLines') && fields.get('offer')?.type === 'money' &&
    fields.get('total')?.rule?.table === 'lines' && fields.get('total').rule.column === 'subtotal' &&
    fields.get('lines')?.columns?.length === 12 &&
    ['profit', 'quotedRate'].every((id) => fields.get(id)?.rule?.a === 'offer') &&
    ['cost', 'business', 'review', 'approve', 'track'].every((id) =>
      schema.flow.nodes.some((n) => n.id === id && n.permissions));
}

export function addQuoteDetails(schema) {
  if (!canAddQuoteDetails(schema)) throw Error('当前报价设计与明细模板不匹配');
  const next = structuredClone(schema);
  const field = (id) => next.fields.find((f) => f.id === id);
  const lines = field('lines');
  for (const f of lines.columns) {
    if (['toolNo', 'internalNo', 'purchaseNo', 'code'].includes(f.id)) f.default = 'X';
    if (f.id === 'cabinetType') Object.assign(f, catalog('cabinet'));
    if (f.id === 'unit') Object.assign(f, catalog('unit'));
  }
  lines.copyColumns = editableColumns(lines);
  lines.help = '前四项默认 X，可按项目修改。数量乘单价得小计，成本单价留空按 0 计算。';
  field('total').rule.manualWhenEmpty = true;
  field('total').help = '有明细时自动汇总。空表可手填成本，柜子数量单独填写。';

  const offers = {
    id: 'offerLines', type: 'table', label: '商务报价明细', tab: 'commercial', span: 2,
    required: false, help: '按对客单价填写，先汇总各行小计，再将报价四舍五入到整元。',
    columns: [
      column('offerCode', '编码', 'text'),
      column('offerItem', '名称', 'text', required),
      column('offerSpec', '规格型号', 'text'),
      column('offerQty', '数量', 'number', { ...decimal, ...required }),
      column('offerUnit', '单位', 'lookup', { ...catalog('unit'), ...required }),
      column('offerPrice', '单价（元）', 'money', { ...decimal, ...required }),
      column('offerSubtotal', '小计（元）', 'formula', {
        ...decimal, rule: { op: 'multiply', a: 'offerQty', b: 'offerPrice' },
      }),
      column('offerLineNote', '备注', 'text'),
    ],
  };
  offers.copyColumns = editableColumns(offers);
  const offer = field('offer');
  next.fields.splice(next.fields.indexOf(offer), 0, offers);
  Object.assign(offer, {
    type: 'formula', allowOverride: true, help: '有明细时自动汇总。空表可手填报价。',
    rule: { op: 'sum', table: offers.id, column: 'offerSubtotal', manualWhenEmpty: true },
  });
  field('recheck').help = '正数优先于成本。成本退回后请重新核实，清空则按成本计算。';
  field('profit').help = '报价减计价成本。金额变化后原手填值自动清除。';
  field('quotedRate').help = '沿用原表，报价 ÷ 计价成本 × 100。分母为 0 时显示 0。';
  for (const id of ['profit', 'quotedRate']) field(id).rule.resetOnChange = true;
  for (const n of next.flow.nodes) {
    if (n.id === 'cost') n.permissions.lines = 'edit';
    if (n.id === 'business') n.permissions.offerLines = 'edit';
    if (['review', 'approve', 'track'].includes(n.id)) n.permissions.offerLines = 'read';
  }
  return next;
}
