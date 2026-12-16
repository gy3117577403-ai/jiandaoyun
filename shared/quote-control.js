import Decimal from 'decimal.js';

export const isQuote = (s) => s?.source?.form === '5c24dfbd5613f544d6f50737';
export const reviewId = 'quoteDealReview';
export const defaultReview = {
  enabled: false, direction: 'below', unit: 'percent', limit: '0', reviewer: 'original', inclusive: false,
};
export const reviewEligible = (p) => p.active !== false &&
  (p.roles || [p.role]).some((r) => ['approval', 'manager', 'review'].includes(r));

export function ruleError(s, rule, members) {
  if (rule == null) return '';
  if (!isQuote(s) || typeof rule.enabled !== 'boolean' ||
      (rule.inclusive !== undefined && typeof rule.inclusive !== 'boolean')) return '成交复批规则格式不正确';
  if (!rule.enabled) return '';
  if (!s.flow.enabled || s.flow.parallel || s.flow.nodes.some((n) => n.id === reviewId) ||
      !['business','review','approve','track','done'].every((id) => s.flow.nodes.some((n) => n.id === id)) ||
      !s.flow.edges.some((e) => !e.disabled && e.from === 'track' && e.to === 'done') ||
      !['offer','deal','result','closedAt'].every((id) => s.fields.some((f) => f.id === id)))
    return '启用成交复批需要保留报价审批、项目跟踪、结案字段和结束连线';
  if (!['below', 'either'].includes(rule.direction) || !['percent','amount'].includes(rule.unit) ||
      typeof rule.limit !== 'string' || !/^\d{1,12}(\.\d{1,8})?$/.test(rule.limit) ||
      (rule.direction === 'below' && rule.unit === 'percent' && new Decimal(rule.limit).gt(100)))
    return '请设置有效的非负偏差限额，降价比例不超过 100%';
  if (rule.reviewer !== 'original' && !members.some(p => p.id === rule.reviewer && reviewEligible(p)))
    return '请选择在用的审核人、批准人或总经理复批';
  return '';
}

// Keep all accepted integer and fractional digits through subtraction and
// multiplication. Only round the percentage shown to the operator.
const ReviewDecimal = Decimal.clone({precision:64});
export function variance(rule, approved, deal) {
  if (!rule?.enabled || [approved, deal].some(v => v == null || v === '')) return null;
  let base, delta, limit;
  try {
    base = new ReviewDecimal(approved);
    delta = new ReviewDecimal(deal).minus(base);
    limit = new ReviewDecimal(rule.limit);
  } catch { return null; }
  if (![base, delta, limit].every(n => n.isFinite())) return null;
  const amount = delta.abs();
  const comparison = rule.unit === 'amount' ? amount.cmp(limit)
    : amount.times(100).cmp(base.abs().times(limit));
  const beyond = !amount.isZero() && (comparison > 0 || (rule.inclusive === true && comparison === 0));
  const percent = base.isZero() ? null : delta.times(100).div(base.abs());
  return {
    delta: delta.toFixed(), percent: percent?.toFixed(Math.max(2, Math.min(12, percent.dp()))) ?? null,
    needsReview: beyond && (rule.direction === 'either' || delta.isNegative()),
  };
}

export function describeReview(rule) {
  return (rule.direction === 'either' ? '涨跌幅度' : '降价幅度') + (rule.inclusive ? '达到 ' : '超过 ') +
    rule.limit + (rule.unit === 'percent' ? '%' : ' 元');
}

// A conditional task owned by the tracking node, without changing the source approval edges.
export function dealTask(s) {
  if (!isQuote(s) || !s.flow.dealReview?.enabled) return undefined;
  const base = s.flow.nodes.find(n => n.id === 'track');
  const permissions = Object.fromEntries(s.fields.map(f => [f.id, 'hide']));
  for (const key of ['quoteNo','customer','project','issuer','offer','offerLines','followups','result','deal']) {
    if (base?.permissions?.[key] !== 'hide') permissions[key] = 'read';
  }
  for (const f of s.fields) for (const col of f.columns || []) {
    if (base?.permissions?.[col.id] === 'hide') permissions[col.id] = 'hide';
  }
  return { id: reviewId, kind: 'stage', label: '成交价复批', defaultPermission: 'hide',
    permissions, actions: { save: false, comment: true } };
}

export const lineLabels = {
  offerCode: '编码', offerItem: '名称', offerSpec: '规格型号', offerQty: '数量',
  offerUnit: '单位', offerPrice: '单价', offerSubtotal: '小计', offerLineNote: '备注',
};
export function diffLines(before, after) {
  const old = new Map(before.map(row => [row._row, row]));
  const pairs = after.map(row => {
    const from = old.get(row._row);
    old.delete(row._row);
    const changed = Object.keys(lineLabels).filter(k => {
      const a = String(from?.[k] ?? ''), b = String(row[k] ?? '');
      if (a && b && ['offerPrice','offerQty','offerSubtotal'].includes(k))
        return !new Decimal(a).eq(b);
      return a !== b;
    });
    return { before: from, after: row, changed, kind: !from ? '新增' : changed.length ? '修改' : '未变' };
  });
  for (const row of old.values()) pairs.push({ before: row, changed: [], kind: '删除' });
  return pairs;
}
