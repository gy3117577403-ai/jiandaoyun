import Decimal from 'decimal.js';
import {publicTerms,terms} from '../shared/quote-pilot.js';
import {paperProfile} from '../shared/quote-paper.js';
import { reviewId } from '../shared/quote-control.js';
import { access, empty } from '../shared/model.js';
import { businessTime, hasRole } from '../shared/participants.js';
import { grants, permitsField } from './policy.mjs';
import { fail } from './store.mjs';

export function installQuotations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quote_documents (
      record TEXT NOT NULL REFERENCES records(id),
      edition INTEGER NOT NULL, issued_rev INTEGER NOT NULL,
      snapshot TEXT NOT NULL, revoked_rev INTEGER,
      PRIMARY KEY(record,edition), UNIQUE(record,issued_rev)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS current_quotation ON quote_documents(record) WHERE revoked_rev IS NULL;
  `);
}

const headerFields = ['quoteNo', 'customer', 'issuer', 'project', 'offer'];
const lineFields = ['offerItem', 'offerSpec', 'offerUnit', 'offerQty', 'offerPrice', 'offerSubtotal'];
const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
function amount(value) {
  if (empty(value) || !new Decimal(value).isFinite()) fail(422, '报价金额不完整，请返回商务报价核对');
  return new Decimal(value).toFixed();
}

// This projection is the only data source for every customer-facing format.
// Never spread a form, row, label map, history entry or user into the document.
export function customerQuote(data, stamp, edition) {
  const lines = (data.offerLines || []).map((row) => ({
    name: clean(row.offerItem), spec: clean(row.offerSpec), unit: clean(row._labels?.offerUnit),
    qty: amount(row.offerQty), price: amount(row.offerPrice), subtotal: amount(row.offerSubtotal),
  }));
  const quote = {
    number: clean(data.quoteNo), edition, date: businessTime(stamp).slice(0, 10),
    issuer: clean(data._labels?.issuer), customer: clean(data._labels?.customer),
    project: clean(data.project), lines, total: amount(data.offer),
  };
  if (!quote.number || !quote.issuer || !quote.customer || !quote.project ||
      lines.some((r) => !r.name || !r.unit))
    fail(422, '客户版缺少报价编号、单位、客户、项目或明细名称和单位，请补齐后再批准');
  if (lines.length) {
    const sum = lines.reduce((acc, line) => acc.plus(line.subtotal), new Decimal(0));
    if (!sum.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).eq(quote.total))
      fail(422, '明细合计取整后与报价不符，请重新核价');
    quote.sum = sum.toFixed();
    quote.rounding = new Decimal(quote.total).minus(sum).toFixed();
  }
  return quote;
}

// Runs inside the same transaction and request-id guard as the workflow transition.
export function updateQuotation(db, { form, schema, record, action, node, to, phase, rev, data, stamp }) {
  if (form !== 'quote' || schema.source?.form !== '5c24dfbd5613f544d6f50737') return;
  if (action === 'submit' && node === 'approve' && to === 'track' &&
      data.opinion === 'ok' && data.approvalOpinion === 'ok') {
    const { edition } = db.prepare('SELECT COALESCE(MAX(edition),0)+1 AS edition FROM quote_documents WHERE record=?').get(record);
    const quote = customerQuote(data, stamp, edition);
    if(schema.fields.some(f=>f.id==='validDays')) {
      quote.terms=terms(data,quote.date);
      if(schema.fields.some(f=>f.id==='publicProject') && clean(data.publicProject)) quote.project=clean(data.publicProject);
    }
    const profile=paperProfile(schema.paperProfiles,quote.issuer);
    if(profile) quote.profile=profile;
    db.prepare('INSERT INTO quote_documents (record,edition,issued_rev,snapshot) VALUES(?,?,?,?)')
      .run(record, edition, rev, JSON.stringify(quote));
  } else if (action === 'back' || action === 'withdraw' ||
             (phase !== 'done' && to !== 'track' && to !== reviewId)) {
    db.prepare('UPDATE quote_documents SET revoked_rev=? WHERE record=? AND revoked_rev IS NULL').run(rev, record);
  }
}

export function currentQuotation(db, row, schema, user, ctx) {
  if (row.form !== 'quote' || !ctx || !(row.phase === 'done' || (row.phase === 'active' && ['track',reviewId].includes(row.node))))
    return null;
  const participant = ctx.relation.own || ctx.relation.assigned || hasRole(user, 'admin') ||
    JSON.parse(row.history).some((h) => h.actor === user.id &&
      ['business', 'review', 'approve', 'track'].includes(h.from) && h.action === '提交');
  if (!participant) return null;
  const exports = grants(user, row.form, schema, 'export', ctx.relation);
  const permitted = (field, parent) => field && access(schema, ctx.node, field, parent) !== 'hide' &&
    permitsField(exports, field.id, access(schema, ctx.node, field, parent) !== 'hide');
  if (!headerFields.every((id) => permitted(schema.fields.find((f) => f.id === id)))) return null;
  const entry = db.prepare('SELECT snapshot FROM quote_documents WHERE record=? AND revoked_rev IS NULL').get(row.id);
  if (!entry) return null;
  const quote = JSON.parse(entry.snapshot);
  if (quote.terms && schema.fields.some(f=>f.id==='publicProject' && !permitted(f))) return null;
  if (quote.terms && !publicTerms.every(id=>permitted(schema.fields.find(f=>f.id===id)))) return null;
  if (quote.lines.length) {
    const table = schema.fields.find((f) => f.id === 'offerLines');
    if (!permitted(table) || !lineFields.every((id) => permitted(table.columns.find((c) => c.id === id), table)))
      return null;
  }
  return quote;
}
