import {publicLines} from '../shared/quote-paper.js';
import ExcelJS from 'exceljs';
import Decimal from 'decimal.js';
import { editionName, headers, palette, uppercase } from './quotation-format.mjs';

const ink = Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, 'FF' + v.slice(1)]));
const number = (v) => new Decimal(v).sd() <= 15 && new Decimal(Number(v)).eq(v) ? Number(v) : v;
const currency = '#,##0.00######;-#,##0.00######;0.00';
const length = (s) => [...s].reduce((n, ch) => n + (ch.codePointAt(0) > 255 ? 2 : 1), 0);

// Values are frozen at issue time. User text stays literal, even when it begins with "=".
export async function renderWorkbook(q) {
  const book = new ExcelJS.Workbook();
  book.creator = q.issuer;
  book.title = '报价单 ' + q.number;
  const sheet = book.addWorksheet('报价单', {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: 'portrait', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      horizontalCentered: true, margins: { left: 0.34, right: 0.34, top: 0.45, bottom: 0.55, header: 0.2, footer: 0.25 },
    },
    headerFooter: { oddFooter: '&L' + editionName(q) + '&R第 &P / &N 页' },
  });
  const widths = [8, 23, 22, 13, 9, 17, 18];
  widths.forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
  function put(row, first, last, value, opts = {}) {
    if (last !== first) sheet.mergeCells(row, first, row, last);
    const cell = sheet.getCell(row, first);
    cell.value = value === '' ? null : value;
    cell.font = { name: '微软雅黑', size: opts.size || 10, bold: !!opts.bold, color: { argb: opts.color || ink.ink } };
    cell.alignment = { vertical: 'middle', horizontal: opts.align || 'left',
      wrapText: !!opts.wrap, shrinkToFit: !opts.wrap, indent: opts.align === 'center' ? 0 : 1 };
    if (opts.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
    if (opts.format) cell.numFmt = opts.format;
    return cell;
  }
  const height = (n, h) => { sheet.getRow(n).height = h; };
  height(1, 6);
  put(1, 1, 7, '', { fill: ink.accent });
  height(2, 37);
  if(q.profile?.logo){
    const id=book.addImage({base64:q.profile.logo,extension:'png'});
    sheet.addImage(id,{tl:{col:0.05,row:1.06},ext:{width:46,height:43}});
  }
  put(2, q.profile?.logo?2:1, 3, q.profile?.title||'报价单', { size: 18, bold: true });
  put(2, 4, 7, '报价编号　' + q.number, { bold: true, align: 'right' });
  height(3, 22);
  put(3, 1, 3, editionName(q), { color: ink.muted });
  put(3, 4, 7, '报价日期　' + q.date, { color: ink.muted, align: 'right' });
  let r = 4;
  for (const [label, value] of [['报价单位', q.issuer], ['客户名称', q.customer], ['项目名称', q.project]]) {
    height(r, Math.max(24, 18 * Math.ceil(length(value) / 60) + 4));
    put(r, 1, 2, label, { color: ink.muted, fill: ink.stripe });
    put(r++, 3, 7, value, { wrap: true });
  }
  height(r, 30);
  put(r, 1, 3, q.lines.length ? '报价明细' : '项目报价', { bold: true, size: 11 });
  put(r++, 4, 7, '币种　人民币', { align: 'right', color: ink.muted });
  if (q.lines.length) {
    height(r, 25);
    headers.forEach((title, index) => put(r, index + 1, index + 1, title,
      { bold: true, color: ink.paper, fill: ink.ink, align: 'center' }));
    sheet.pageSetup.printTitlesRow = '1:' + r;
    r++;
    for (const [index, line] of q.lines.entries()) {
      const cells = [index + 1, line.name, line.spec, number(line.qty), line.unit, number(line.price), number(line.subtotal)];
      const lines = Math.max(...[1, 2, 4].map((i) => Math.ceil(length(cells[i]) / (widths[i] - 4))));
      height(r, Math.min(405, Math.max(26, 18 * lines + 6)));
      cells.forEach((v, i) => put(r, i + 1, i + 1, v, {
        align: ['center', 'left', 'left', 'right', 'center', 'right', 'right'][i],
        fill: index % 2 ? ink.stripe : ink.paper, format: i >= 5 ? currency : undefined,
        wrap: [1, 2, 4].includes(i) && lines <= 22,
      }));
      r++;
    }
    for (const [label, value] of [['明细合计', q.sum], ['整元调整', q.rounding]]) {
      height(r, 24);
      put(r, 4, 5, label, { color: ink.muted });
      put(r++, 6, 7, number(value), { align: 'right', format: currency });
    }
  }
  height(r, 34);
  const band = { bold: true, fill: ink.highlight, color: ink.accent };
  put(r, 1, 4, q.terms?'报价合计（'+q.terms.basis+'，元）':'报价合计（元）', { ...band, size: 12 });
  put(r++, 5, 7, number(q.total), { ...band, align: 'right', size: 14, format: currency });
  const upper = uppercase(q.total);
  if (upper) {
    height(r, 28);
    put(r++, 1, 7, '人民币大写　' + upper);
  }
  for(const text of publicLines(q)){
    height(r,Math.max(24,18*Math.ceil(length(text)/80)+5));
    put(r++,1,7,text,{wrap:true});
  }
  sheet.pageSetup.printArea = 'A1:G' + (r - 1);
  return Buffer.from(await book.xlsx.writeBuffer());
}
