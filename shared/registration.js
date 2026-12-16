import Decimal from 'decimal.js';

export const contractNumberSources = [
  ['a1-contract', 'A1.钣金外部订单'],
  ['a2-assembly', 'A2.成套订单'],
  ['a3-repair', 'A3.维修订单（售后）'],
  ['a4-parts', 'A4.配件订单（销售）'],
];

const digits = '零壹贰叁肆伍陆柒捌玖';
const smallUnits = ['', '拾', '佰', '仟'];
const largeUnits = ['', '万', '亿', '兆'];

export function upperRmb(value) {
  const amount = new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (!amount.isFinite() || amount.abs().gte('1e16')) throw Error('金额超出大写转换范围');
  const [whole, cents] = amount.abs().toFixed(2).split('.');
  const groups = whole.match(/\d{1,4}(?=(\d{4})*$)/g);
  let text = '', gap = false;
  for (const [i, group] of groups.entries()) {
    if (!Number(group)) {
      gap = true;
      continue;
    }
    if (text && (gap || Number(group) < 1000)) text += digits[0];
    gap = false;
    let part = '', zero = false;
    for (const [j, digit] of [...group].entries()) {
      if (digit === '0') {
        zero = Boolean(part);
        continue;
      }
      if (zero) part += digits[0];
      zero = false;
      part += digits[digit] + smallUnits[group.length - j - 1];
    }
    text += part + largeUnits[groups.length - i - 1];
  }
  const [jiao, fen] = [...cents].map(Number);
  const change = (jiao ? digits[jiao] + '角' : fen && Number(whole) ? digits[0] : '') +
    (fen ? digits[fen] + '分' : '整');
  return (amount.isNegative() && !amount.isZero() ? '负' : '') + (text || digits[0]) + '元' + change;
}

export function numberContext(rule, values) {
  const date = String(values[rule.dateField] || '').slice(0, 10);
  const stamp = new Date(date + 'T00:00:00Z');
  const period = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(+stamp) &&
    stamp.toISOString().slice(0, 10) === date ? date.slice(0, 7) : '';
  return { period, prefix: String(values[rule.prefixField] ?? '').trim() };
}

export function candidate(field, sourceRow) {
  return Boolean(sourceRow && Object.hasOwn(sourceRow.values, field.display) &&
    !sourceRow.unavailableFor?.includes(field.id) &&
    (!field.catalogFilter || sourceRow.values[field.catalogFilter.field] === field.catalogFilter.value));
}
