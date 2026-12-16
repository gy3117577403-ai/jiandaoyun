import {publicLines} from '../shared/quote-paper.js';
import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { documentName, editionName, headers, money, palette as colors, uppercase } from './quotation-format.mjs';

const fonts = join(process.env.WINDIR || 'C:/Windows', 'Fonts');
const W = 595.28, H = 841.89, left = 36, right = W - left, width = right - left;
const widths = [32, 115, 104, 51, 39, 88, width - 429];
const alignments = ['center', 'left', 'left', 'right', 'center', 'right', 'right'];
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const fileFonts = [
  [[join(fonts, 'msyh.ttc'), 'MicrosoftYaHei'], [join(fonts, 'msyhbd.ttc'), 'MicrosoftYaHei-Bold']],
  [[join(fonts, 'simhei.ttf')], [join(fonts, 'simhei.ttf')]],
  [['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 'NotoSansCJKsc-Regular'],
    ['/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc', 'NotoSansCJKsc-Bold']],
];

// The browser and PDF use the same measured lines, page breaks and drawing coordinates.
function layout(doc, q) {
  const pages = [];
  let page, y;
  const rect = (x, y, w, h, color) => page.push({ x, y, w, h, color });
  const measure = (s, size, bold) => doc.font(bold ? 'bold' : 'regular').fontSize(size).widthOfString(s);
  function text(value, x, y, size, color = colors.ink, bold = false, align = 'left', max = width) {
    const s = String(value);
    const full = measure(s, size, bold);
    if (full > max) size *= max / full;
    const span = Math.min(full, max);
    page.push({ s, x: x - (align === 'right' ? span : align === 'center' ? span / 2 : 0), y, color, size, bold });
  }
  function wrap(s, limit, size) {
    const result = [];
    let line = '', used = 0;
    for (const ch of s) {
      const next = measure(ch, size, false);
      if (used + next > limit && line) {
        result.push(line);
        line = '';
        used = 0;
      }
      line += ch;
      used += next;
    }
    result.push(line);
    return result;
  }
  function cells(values, top, height, head = false) {
    let x = left;
    values.forEach((lines, i) => {
      const align = alignments[i];
      const at = x + (align === 'right' ? widths[i] - 6 : align === 'center' ? widths[i] / 2 : 6);
      lines.forEach((line, pos) => text(line, at, top + height / 2 + (pos - (lines.length - 1) / 2) * 14,
        head ? 9 : 9.5, head ? colors.paper : colors.ink, head, align, widths[i] - 12));
      x += widths[i];
    });
  }
  function begin(details) {
    page = [];
    pages.push(page);
    rect(left, 32, width, 3, colors.accent);
    const logo=q.profile?.logo;
    if(logo)page.push({logo,x:left,y:43,w:72,h:39});
    text(q.profile?.title||'报价单',left+(logo?84:0),66,24,colors.ink,true,'left',logo?224:302);
    text('报价编号', right - 193, 55, 9, colors.muted);
    text(q.number, right, 55, 11, colors.ink, true, 'right', 140);
    text('报价日期', right - 193, 74, 9, colors.muted);
    text(q.date, right, 74, 10, colors.ink, false, 'right');
    rect(left, 92, width, 0.65, colors.rule);
    y = 111;
    for (const [name, value] of [['报价单位', q.issuer], ['客户名称', q.customer], ['项目名称', q.project]]) {
      const parts = wrap(value, width - 72, 11);
      text(name, left, y, 9.5, colors.muted);
      if (parts.length > 5) throw Object.assign(Error('客户、单位或项目名称过长，无法排版'), { status: 422 });
      parts.forEach((line, i) => text(line, left + 72, y + 16 * i, 11, colors.ink, false, 'left', width - 72));
      y += 23 + (parts.length - 1) * 16;
    }
    y += 12;
    text(details ? '报价明细' : '项目报价', left, y, 12, colors.ink, true);
    text('币种　人民币', right, y, 9, colors.muted, false, 'right');
    y += 15;
    if (details) {
      rect(left, y, width, 28, colors.ink);
      cells(headers.map((label) => [label]), y, 28, true);
      y += 28;
    }
  }
  begin(q.lines.length > 0);
  const extra=publicLines(q).flatMap(s=>wrap(s,width-12,9.5));
  const summaryHeight = (q.lines.length ? 129 : 76) + (extra.length?extra.length*15+18:0);
  for (const [i, row] of q.lines.entries()) {
    const parts = [[String(i + 1)], wrap(row.name, widths[1] - 12, 9.5), wrap(row.spec || '—', widths[2] - 12, 9.5),
      [row.qty], wrap(row.unit, widths[4] - 12, 9.5), [money(row.price)], [money(row.subtotal)]];
    const count = Math.max(...parts.map((a) => a.length));
    for (let pos = 0; pos < count; pos += 12) {
      const height = Math.min(count - pos, 12) * 14 + 17;
      const reserve = i === q.lines.length - 1 && pos + 12 >= count ? summaryHeight : 0;
      if (y + height + reserve > 774) begin(true);
      if (i % 2) rect(left, y, width, height, colors.stripe);
      cells(parts.map((a, col) => pos && col === 0 ? [String(i + 1)] : a.slice(pos, pos + 12)), y, height);
      y += height;
      rect(left, y, width, 0.6, colors.rule);
    }
  }
  if (y + summaryHeight > 780) begin(false);
  if (q.lines.length) {
    y += 19;
    text('明细合计', right - 196, y, 10, colors.muted);
    text(money(q.sum), right - 7, y, 10, colors.ink, false, 'right', 132);
    y += 20;
    text('整元调整', right - 196, y, 10, colors.muted);
    text(money(q.rounding), right - 7, y, 10, colors.ink, false, 'right', 132);
    y += 16;
  }
  rect(left, y, width, 44, colors.highlight);
  rect(left, y, 3, 44, colors.accent);
  text(q.terms?'报价合计（'+q.terms.basis+'，元）':'报价合计（元）', left + 12, y + 22, 12, colors.accent, true);
  text('¥ ' + money(q.total), right - 10, y + 22, 18, colors.accent, true, 'right', 330);
  const upper = uppercase(q.total);
  if (upper) text('人民币大写　' + upper, left, y + 62, 10, colors.ink, false);
  y+=72;
  for(const line of extra){
    if(y+15>780)begin(false);
    text(line,left,y+=15,9.5,colors.ink);
  }
  for (const [i, entry] of pages.entries()) {
    page = entry;
    rect(left, 790, width, 0.7, colors.rule);
    text(q.number + '　' + editionName(q), left, 807, 9, colors.muted, false, 'left', 370);
    text('第 ' + (i + 1) + ' / ' + pages.length + ' 页', right, 807, 9, colors.muted, false, 'right');
  }
  return pages;
}

function html(pages, title) {
  const svg = pages.map((page) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '">' +
    page.map((p) => p.logo
      ? '<image x="'+p.x+'" y="'+p.y+'" width="'+p.w+'" height="'+p.h+'" preserveAspectRatio="xMinYMid meet" href="'+p.logo+'"/>'
      : p.s == null
      ? `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${p.color}"/>`
      : `<text x="${p.x}" y="${p.y}" dominant-baseline="central" fill="${p.color}" font-size="${p.size}" font-weight="${p.bold ? 700 : 400}">${escape(p.s)}</text>`
    ).join('') + '</svg>').join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(title)}</title>
    <style>@page{size:A4;margin:0}body{margin:0;background:#e9edf2;font-family:"Microsoft YaHei",SimHei,"Noto Sans CJK SC",sans-serif}
    svg{display:block;background:white;margin:12px auto;width:calc(100% - 24px);max-width:210mm;box-shadow:0 2px 8px #1a34451a}
    @media print{body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    svg{width:210mm;height:296.9mm;box-shadow:none;margin:0;break-inside:avoid}svg+svg{break-before:page}}</style>
    </head><body>${svg}</body></html>`;
}

export async function renderPaper(quote, pdf = false) {
  const selected = fileFonts.find((pair) => pair.every(([path]) => existsSync(path)));
  if (!selected) throw Object.assign(Error('缺少中文字体，请安装微软雅黑或思源黑体后重试'), { status: 503 });
  const title = documentName(quote);
  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: title, Author: quote.issuer } });
  doc.registerFont('regular', ...selected[0]).registerFont('bold', ...selected[1]);
  const pages = layout(doc, quote);
  if (!pdf) {
    doc.destroy();
    return html(pages, title);
  }
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.once('error', reject);
    doc.once('end', () => resolve(Buffer.concat(chunks)));
  });
  for (const page of pages) {
    doc.addPage();
    for (const p of page) {
      if(p.logo)doc.image(Buffer.from(p.logo.split(',')[1],'base64'),p.x,p.y,{fit:[p.w,p.h],valign:'center'});
      else if (p.s == null) doc.rect(p.x, p.y, p.w, p.h).fill(p.color);
      else doc.font(p.bold ? 'bold' : 'regular').fontSize(p.size).fillColor(p.color)
        .text(p.s, p.x, p.y, { lineBreak: false, baseline: 'middle' });
    }
  }
  doc.end();
  return done;
}
