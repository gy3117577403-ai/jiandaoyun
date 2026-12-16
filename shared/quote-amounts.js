import Decimal from 'decimal.js';
import {pilotIssues} from './quote-pilot.js';
import { access, empty, roundInput } from './model.js';
import { quoteSchema } from './quote-directory.js';

// These are compatibility defaults, not an instruction to edit an existing publication.
export const defaultAmounts = {
  missingCost: 'warn', zeroCost: 'allow', costNonnegative: false, offerRange: 'legacy',
  wonRange: 'legacy', lostDeal: 'warn', requireLossReason: false,
};

const ranges = ['legacy', 'nonnegative', 'positive'];
const choices = {
  missingCost: ['warn', 'reason', 'block'], zeroCost: ['allow', 'reason', 'block'],
  offerRange: ranges, wonRange: ranges, lostDeal: ['warn', 'reason', 'zero'],
};
export function amountConfigError(schema, config, formId) {
  if (config === undefined) return '';
  if (!quoteSchema(schema) || (formId && formId !== 'quote') || !config || typeof config !== 'object' ||
      Array.isArray(config) || Object.keys(config).some(key => !Object.hasOwn(defaultAmounts, key) ||
        (choices[key] ? !choices[key].includes(config[key]) : typeof config[key] !== 'boolean')))
    return '报价金额规则格式或选项无效';
  const r = { ...defaultAmounts, ...config };
  if (!Object.keys(defaultAmounts).some(key => r[key] !== defaultAmounts[key])) return '';
  if (!schema.flow.enabled || schema.flow.parallel) return '金额规则需要启用报价管理的顺序流程';

  const find = id => schema.fields.find(f => f.id === id);
  const canEdit = (nodeId, key, types, tableId) => {
    const node = schema.flow.nodes.find(n => n.id === nodeId);
    const table = tableId && find(tableId);
    const f = tableId ? table?.columns?.find(c => c.id === key) : find(key);
    return node && f && types.includes(f.type) && (!tableId || table?.type === 'table') &&
      access(schema, node, f, table) === 'edit' && !f.system && !f.derive;
  };
  const money = ['money','number'], text = ['text','memo'];
  const total = [...money, 'formula'];
  const cost = r.missingCost !== 'warn' || r.zeroCost !== 'allow' || r.costNonnegative;
  if (cost && (!canEdit('cost','price',money,'lines') || !canEdit('cost','total',total)))
    return '成本规则需要在成本核算节点开放成本明细、单价和成本总额';
  if (cost && (r.missingCost === 'reason' || r.zeroCost === 'reason') &&
      !canEdit('cost','lineNote',text,'lines'))
    return '成本说明规则需要在成本核算节点开放明细备注';
  if (r.zeroCost === 'reason' && !canEdit('cost','costNote',text))
    return '零成本说明规则需要开放成本核算说明';
  if (r.costNonnegative && !canEdit('cost','qty',money,'lines'))
    return '成本数量校验需要开放成本明细的数量';
  if (r.offerRange !== 'legacy' && (!canEdit('business','offer',total) ||
      (find('offerLines') && (!canEdit('business','offerPrice',money,'offerLines') ||
        !canEdit('business','offerQty',money,'offerLines')))))
    return '商务金额校验需要开放报价总额以及已有报价明细的数量、单价';
  if ((r.wonRange !== 'legacy' || r.lostDeal !== 'warn' || r.requireLossReason) &&
      (!canEdit('track','deal',money) || !canEdit('track','result',['radio','select']) ||
       !['won','lost'].every(id => find('result')?.options?.some(o=>o.id === id))))
    return '成交规则需要开放项目跟踪的成交价格和中标、丢标选项';
  if ((r.requireLossReason || r.lostDeal === 'reason') && !canEdit('track','lossReason',text))
    return '丢标说明规则需要开放丢标原因';
  return '';
}

// Old editions keep their original board semantics. A controlled closing is
// provisional until the final transition, including when sent for review.
export function holdSettlement(flow) {
  if (!flow.amountRules) return false;
  const r = { ...defaultAmounts, ...flow.amountRules };
  return !!(flow.dealReview?.enabled || r.wonRange !== 'legacy' || r.lostDeal !== 'warn' || r.requireLossReason);
}

const explained = value => typeof value === 'string' && !!value.trim();
function number(v, f) {
  if (empty(v)) return null;
  try {
    const n = new Decimal(f ? roundInput(f, v) : v);
    return n.isFinite() ? n : null;
  } catch { return null; }
}
function checkRange(value, mode, label) {
  if (mode === 'legacy') return '';
  const positive = mode === 'positive';
  if (value && (positive ? value.gt(0) : value.gte(0))) return '';
  return label + (positive ? '必须大于 0' : '必须填写且不能小于 0');
}

// The server receives calculated values, never a client-supplied subtotal.
// A blank price and an explicit zero are separate cases even though both sum to zero.
export function amountIssues(schema, node, data) {
  const config = schema.flow.amountRules;
  if (!quoteSchema(schema)) return [];
  const issues = pilotIssues(schema,node,data);
  if (!config) return issues;
  const r = { ...defaultAmounts, ...config };
  const problems = issues, field = id => schema.fields.find(f => f.id === id);
  const check = message => { if (message) problems.push(message); };
  const priceRule = (mode, label, note, where) => {
    if (mode === 'block') check(label + '，请核实后修改');
    if (mode === 'reason' && !explained(note)) check(label + '，请填写' + where);
  };
  if (node === 'cost') {
    const cols = field('lines')?.columns || [];
    const price = cols.find(f => f.id === 'price'), qty = cols.find(f => f.id === 'qty');
    for (const [i, row] of (data.lines || []).entries()) {
      const label = '成本明细第 ' + (i+1) + ' 行';
      const v = number(row.price, price);
      if (empty(row.price)) priceRule(r.missingCost, label + '缺少单价', row.lineNote, '该行备注');
      else if (v?.isZero()) priceRule(r.zeroCost, label + '单价为 0', row.lineNote, '该行备注');
      else if (r.costNonnegative) check(checkRange(v, 'nonnegative', label + '单价'));
      if (r.costNonnegative) check(checkRange(number(row.qty, qty), 'positive', label + '数量'));
    }
    const total = number(data.total, field('total'));
    if (!data.lines?.length && total?.isZero())
      priceRule(r.zeroCost, '手填成本为 0', data.costNote, '成本核算说明');
    if (r.costNonnegative) {
      check(checkRange(total, 'nonnegative', '成本总额'));
      if (!empty(data.cabinetQty)) check(checkRange(number(data.cabinetQty), 'nonnegative', '柜子数量'));
    }
  } else if (node === 'business') {
    if (r.costNonnegative && !empty(data.recheck))
      check(checkRange(number(data.recheck, field('recheck')), 'nonnegative', '成本复核'));
    if (r.offerRange !== 'legacy') {
      const cols = field('offerLines')?.columns || [];
      const price = cols.find(f => f.id === 'offerPrice'), qty = cols.find(f => f.id === 'offerQty');
      for (const [i, row] of (data.offerLines || []).entries()) {
        const label = '报价明细第 ' + (i+1) + ' 行';
        check(checkRange(number(row.offerQty, qty), 'positive', label + '数量'));
        check(checkRange(number(row.offerPrice, price), r.offerRange, label + '单价'));
      }
      check(checkRange(number(data.offer, field('offer')), r.offerRange, '报价取整后的总额'));
    }
  } else if (node === 'track') {
    const deal = number(data.deal, field('deal'));
    if (data.result === 'won') {
      const range = r.wonRange === 'legacy' && schema.flow.dealReview?.enabled ? 'nonnegative' : r.wonRange;
      check(checkRange(deal, range, '中标成交价格'));
    } else if (data.result === 'lost') {
      if (r.lostDeal === 'zero' && !deal?.isZero()) check('丢标成交价格必须填写 0');
      if (r.lostDeal === 'reason') check(checkRange(deal, 'nonnegative', '丢标成交价格'));
      if ((r.requireLossReason || (r.lostDeal === 'reason' && deal && !deal.isZero())) && !explained(data.lossReason))
        check('请填写丢标原因' + (r.lostDeal === 'reason' && deal?.gt(0) ? '，说明非零成交价格' : ''));
    }
  }
  return problems.length > 8 ? [...problems.slice(0, 8), '共 ' + problems.length + ' 项金额问题，请逐项核对'] : problems;
}
