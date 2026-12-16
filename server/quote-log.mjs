import { randomUUID } from 'node:crypto';
import { access } from '../shared/model.js';
import { businessTime, hasRole } from '../shared/participants.js';
import { isQuote, lineLabels, reviewId } from '../shared/quote-control.js';
import { fail, getRecord, version, recordContext, transaction } from './store.mjs';
import { permitsField } from './policy.mjs';
import { currentQuotation } from './quotation.mjs';

export function installQuoteLog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quote_revisions(
      record TEXT NOT NULL REFERENCES records(id), seq INTEGER NOT NULL, rev INTEGER NOT NULL,
      actor TEXT NOT NULL, stamp TEXT NOT NULL, snapshot TEXT NOT NULL,
      PRIMARY KEY(record,seq), UNIQUE(record,rev)
    );
    CREATE TABLE IF NOT EXISTS quote_contacts(
      id TEXT PRIMARY KEY, record TEXT NOT NULL, edition INTEGER NOT NULL,
      kind TEXT NOT NULL, parent TEXT REFERENCES quote_contacts(id),
      happened TEXT NOT NULL, actor TEXT NOT NULL, stamp TEXT NOT NULL,
      payload TEXT NOT NULL, token TEXT NOT NULL, UNIQUE(record,actor,token),
      FOREIGN KEY(record,edition) REFERENCES quote_documents(record,edition)
    );
    CREATE INDEX IF NOT EXISTS contact_record ON quote_contacts(record,edition);
  `);
}

// Keep the validated commercial values at submission, not a copy of the internal approval form.
export function archiveOffer(db, { form, schema, record, action, node, rev, data, stamp, user }) {
  if (form !== 'quote' || !isQuote(schema) || action !== 'submit' || node !== 'business') return;
  const { seq } = db.prepare('SELECT coalesce(max(seq),0)+1 seq FROM quote_revisions WHERE record=?').get(record);
  const snapshot = {
    quoteNo:data.quoteNo, customer:data._labels?.customer, issuer:data._labels?.issuer, project:data.project,
    offer:data.offer, offerNote:data.offerNote, offerFile:data.offerFile || [],
    offerLines:(data.offerLines || []).map(r => ({
      _row:r._row, offerItem:r.offerItem, offerCode:r.offerCode, offerSpec:r.offerSpec,
      offerQty:r.offerQty, offerUnit:r._labels?.offerUnit, offerPrice:r.offerPrice,
      offerSubtotal:r.offerSubtotal, offerLineNote:r.offerLineNote,
    })),
  };
  db.prepare('INSERT INTO quote_revisions VALUES(?,?,?,?,?,?)')
    .run(record,seq,rev,user.id,stamp,JSON.stringify(snapshot));
}

function readable(schema, ctx, id, parent) {
  const field = (parent?.columns || schema.fields).find(f => f.id === id);
  return !!field && access(schema, ctx.node, field, parent) !== 'hide';
}
function logAccess(row, schema, user, ctx) {
  if (row.form !== 'quote' || !isQuote(schema) || !ctx?.metadata('sysHistory') ||
      !readable(schema, ctx, 'offer')) return false;
  return hasRole(user,'admin') || ctx.relation.own || (ctx.relation.assigned &&
    ['business','review','approve','track',reviewId].includes(row.node)) ||
    JSON.parse(row.history).some(h => h.actor === user.id &&
      ['business','review','approve','track',reviewId].includes(h.from));
}
function readAttachments(schema, ctx) {
  return readable(schema,ctx,'offerFile') && permitsField(ctx.fileGrants,'offerFile',true);
}
export function archivedFileAllowed(db, id, user) {
  const revisions = db.prepare(`SELECT DISTINCT record FROM quote_revisions q, json_each(q.snapshot,'$.offerFile') f
    WHERE json_extract(f.value,'$.id')=?`).all(id);
  if (!revisions.length) return undefined;
  return revisions.some(({ record }) => {
    const row = getRecord(db,record), schema = version(db,row.form,row.ver);
    const ctx = recordContext(row,schema,user,{ db });
    return logAccess(row,schema,user,ctx) && readAttachments(schema,ctx);
  });
}
function visibleRevision(snapshot, schema, ctx) {
  const result = {};
  for (const key of ['quoteNo','customer','issuer','project','offer','offerNote']) {
    if (readable(schema,ctx,key)) result[key] = snapshot[key];
  }
  if (readAttachments(schema,ctx)) result.offerFile = snapshot.offerFile;
  const table = schema.fields.find(f => f.id === 'offerLines');
  if (table && readable(schema,ctx,'offerLines')) {
    const keys = Object.keys(lineLabels).filter(k => readable(schema,ctx,k,table));
    result.offerLines = snapshot.offerLines.map(r => Object.fromEntries(['_row',...keys].map(k => [k,r[k]])));
  }
  return result;
}

export function logSummary(db, row, schema, user, ctx, quotation) {
  if (!logAccess(row,schema,user,ctx)) return;
  const versions = db.prepare('SELECT count(*) n FROM quote_revisions WHERE record=?').get(row.id).n;
  const contacts = readable(schema,ctx,'customer') && readable(schema,ctx,'project');
  const editions = db.prepare('SELECT count(*) n FROM quote_documents WHERE record=?').get(row.id).n;
  if (!versions && !editions) return;
  const canRecord = contacts && row.phase === 'active' && row.node === 'track' && !!ctx.canAct && !!quotation;
  const tally = contacts ? db.prepare(`SELECT count(*) total, count(parent) feedback FROM quote_contacts
    WHERE record=?`).get(row.id) : null;
  return { versions, editions, canRecord, contacts, ...(tally && {
    sends:tally.total - tally.feedback, feedback:tally.feedback,
  }) };
}

function scope(db, req) {
  const row = getRecord(db,req.params.id), s = version(db,row.form,row.ver);
  const ctx = recordContext(row,s,req.user,{ db });
  const q = currentQuotation(db,row,s,req.user,ctx);
  const summary = logSummary(db,row,s,req.user,ctx,q);
  if (!summary) fail(403,'没有查看此报价历史的权限');
  return {row,s,ctx,summary,q};
}
const text = (v, max, label, optional = false) => {
  if (optional && v == null) return '';
  if (typeof v !== 'string' || v.length > max || (!optional && !v.trim()))
    fail(422,'请检查' + label + '，最多 ' + max + ' 字');
  return v.trim();
};
const options = (v, list) => {
  if (!list.includes(v)) fail(422,'登记选项不正确');
  return v;
};
function recordContact(db, req, stamp) {
  const {row,summary,q} = scope(db,req);
  const b = req.body || {};
  if (!summary.canRecord || !q) fail(403,'仅当前跟踪人可登记有效报价的发送或客户反馈');
  const actor = req.user.id;
  const token = text(b.requestId,100,'提交标识');
  if (token.length < 8) fail(400,'提交标识无效');
  const kind = options(b.kind,['send','feedback']);
  const happened = text(b.happened,16,'发生时间');
  const time = new Date(happened + ':00+08:00');
  if (!Number.isFinite(+time) || businessTime(time).slice(0,16) !== happened ||
      happened > businessTime(stamp).slice(0,16)) fail(422,'请填写有效的北京时间，不能晚于当前时间');
  const send = kind === 'send';
  const payload = JSON.stringify(send ? {
    recipient:text(b.recipient,120,'收件人'), channel:text(b.channel,40,'发送渠道'),
    format:options(b.format,['PDF','Excel','纸质','其他']), note:text(b.note,1000,'说明',true),
  } : { outcome:options(b.outcome,['已收到','议价','认可','拒绝','其他']), note:text(b.note,2000,'客户反馈') });
  const parent = send ? null : text(b.sendId,80,'发送记录');
  const prior = db.prepare('SELECT * FROM quote_contacts WHERE record=? AND actor=? AND token=?')
    .get(row.id,actor,token);
  if (prior) {
    if (prior.payload !== payload || prior.kind !== kind || prior.parent !== parent ||
        prior.happened !== happened || prior.edition !== b.edition) fail(409,'提交标识已用于另一条登记');
    return {id:prior.id};
  }
  if (b.rev !== row.rev) fail(409,'单据已变化，请刷新后重新登记');
  if (send) {
    if (b.edition !== q.edition) fail(409,'该批准版已失效，请刷新记录');
    const issued = db.prepare('SELECT issued_rev FROM quote_documents WHERE record=? AND edition=?')
      .get(row.id,q.edition);
    const at = JSON.parse(row.history)[issued.issued_rev-1]?.at;
    if (!at || happened < businessTime(at).slice(0,16)) fail(422,'发送时间不能早于该版批准时间');
  } else {
    const entry = db.prepare("SELECT * FROM quote_contacts WHERE id=? AND record=? AND kind='send'").get(parent,row.id);
    if (!entry || entry.edition !== b.edition) fail(422,'请选择本单对应版本的发送记录');
    if (happened < entry.happened) fail(422,'反馈时间不能早于发送时间');
  }
  const id = randomUUID();
  db.prepare(`INSERT INTO quote_contacts(id,record,edition,kind,parent,happened,actor,stamp,payload,token)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,row.id,b.edition,kind,parent,happened,actor,stamp,payload,token);
  return {id};
}

export function registerQuoteLog(app, db, clock) {
  const route = '/api/records/:id/quote-log';
  app.get(route, (req,res) => {
    const {row,s,ctx,summary,q} = scope(db,req);
    const history = JSON.parse(row.history);
    const revisions = db.prepare('SELECT seq,rev,actor,stamp,snapshot FROM quote_revisions WHERE record=? ORDER BY seq')
      .all(row.id).map(({snapshot,...r}) => ({...r, ...visibleRevision(JSON.parse(snapshot),s,ctx)}));
    const editions = db.prepare('SELECT * FROM quote_documents WHERE record=? ORDER BY edition').all(row.id)
      .map(({snapshot,edition,issued_rev,revoked_rev}) => {
        const event = history[issued_rev-1];
        const source = revisions.findLast(r=>r.rev < issued_rev);
        return {edition, ...(readable(s,ctx,'publicProject') && readable(s,ctx,'project') && {publicProject:JSON.parse(snapshot).project}), issued:issued_rev, revoked:revoked_rev, total:JSON.parse(snapshot).total,
          actor:event?.actor, stamp:event?.at, seq:source?.seq};
      });
    const contacts = summary.contacts ? db.prepare(`SELECT id,edition,kind,parent,happened,actor,stamp,payload
      FROM quote_contacts WHERE record=? ORDER BY happened DESC,rowid DESC`).all(row.id)
      .map(({payload,...r})=>({...r,...JSON.parse(payload)})) : [];
    res.json({...summary, rev:row.rev, current:q?.edition, revisions, editions, events:contacts});
  });
  app.post(route, (req,res) => res.status(201).json(transaction(db,()=>recordContact(db,req,clock().toISOString()))));
}
