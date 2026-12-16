import Decimal from 'decimal.js';
import { upperRmb } from '../shared/registration.js';

export const headers = ['序号', '名称', '规格型号', '数量', '单位', '单价（元）', '小计（元）'];
export const palette = {
  ink: '#193349', accent: '#08766E', muted: '#52697B', rule: '#D6E0E6',
  paper: '#FFFFFF', stripe: '#F4F7F9', highlight: '#E4F4F0',
};
export function money(value) {
  const n = new Decimal(value);
  const [whole, fraction] = n.toFixed(Math.max(2, n.decimalPlaces())).split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + fraction;
}
export function uppercase(value) {
  return new Decimal(value).abs().lt('1e16') ? upperRmb(value) : '';
}
export const editionName = (q) => '第 ' + q.edition + ' 版';
export const documentName = (q) => '报价单-' + q.number.replace(/[^A-Za-z0-9_-]/g, '_') + '-V' + q.edition;
