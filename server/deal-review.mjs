import { isQuote, reviewId, variance, reviewEligible } from '../shared/quote-control.js';
import { activeNode, access, empty } from '../shared/model.js';
import { businessTime } from '../shared/participants.js';
import { principal } from './accounts.mjs';
import { fail, recordContext } from './store.mjs';

export function installReviews(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quote_deal_reviews (
      record TEXT NOT NULL, rev INTEGER NOT NULL, edition INTEGER NOT NULL,
      proposed TEXT NOT NULL, reviewer TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL,
      resolution TEXT, resolved_at TEXT, comment TEXT,
      PRIMARY KEY(record,rev), FOREIGN KEY(record,edition) REFERENCES quote_documents(record,edition)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pending_deal ON quote_deal_reviews(record) WHERE resolution IS NULL;
  `);
}

export function reviewData(db, row, schema, ctx) {
  if (row.form !== 'quote' || !schema.flow.dealReview?.enabled || !ctx?.metadata('sysHistory')) return;
  if (!['deal','offer','result'].every(k => {
    const f = schema.fields.find(f => f.id === k);
    return f && access(schema, ctx.node, f) !== 'hide';
  })) return;
  return db.prepare('SELECT * FROM quote_deal_reviews WHERE record=? ORDER BY rev DESC').all(row.id)
    .map(({ proposed, ...r }) => {
      const { price, deal, reason, delta, percent } = JSON.parse(proposed);
      return { ...r, price, deal, reason, delta, percent };
    });
}

export function checkReviewAction(node, action, body, user, row) {
  const special = ['acceptDeal','returnDeal'].includes(action);
  if ((row?.form !== 'quote' || node?.id !== reviewId) && !special) return;
  if (!special || row?.form !== 'quote' || node?.id !== reviewId || row.phase !== 'active' || row.assigned !== 'user:' + user.id)
    fail(403, '成交价复批仅限当前复批人同意或退回');
  if (action === 'returnDeal' && (typeof body.comment !== 'string' || !body.comment.trim())) fail(422, '请填写退回原因');
}

function clearClosing(data) {
  const copy = { ...data };
  for (const k of ['result','deal','dealRate','closedAt','lossReason','competitorPrice']) delete copy[k];
  return copy;
}

// A return from tracking revokes the approved edition. Keep its provisional
// values in field-filtered history, never in the next edition's live totals.
export function reopenQuote(schema, data, changes) {
  for (const id of ['result', 'deal', 'lossReason', 'closedAt', 'competitorPrice']) {
    const field = schema.fields.find(f => f.id === id);
    if (!field || empty(data[id])) continue;
    const from = field.options?.find(o => o.id === data[id])?.label ?? data[id];
    changes.push({ field: id, label: field.label, from, to: null, amount: '（回退前暂存）' });
  }
  const copy = clearClosing(data);
  // Both decisions remain in the workflow history. Do not display a revoked
  // approval on the new review while waiting for the approval node to reopen.
  for (const [node, field] of [['review','opinion'], ['approve','approvalOpinion']]) {
    const step = schema.flow.nodes.find(n => n.id === node);
    if (step && step.reselectOnReturn !== false) delete copy[field];
  }
  return copy;
}

// Evaluate only after the original track -> end transition and all field validation succeeded.
// While awaiting a decision the proposal lives outside the reportable body.
export function requestReview(db, { row, schema, data, user, stamp, reason, rev }) {
  const rule = schema.flow.dealReview;
  if (!isQuote(schema) || row.form !== 'quote' || !rule?.enabled || data.result !== 'won') return;
  const issued = db.prepare('SELECT * FROM quote_documents WHERE record=? AND revoked_rev IS NULL').get(row.id);
  if (!issued) fail(422, '没有有效批准报价，请先回退商务重新审批');
  const price = JSON.parse(issued.snapshot).total;
  const diff = variance(rule, price, data.deal);
  if (!diff || empty(data.deal) || Number(data.deal) < 0) fail(422, '请填写有效的非负成交价格');
  if (!diff.needsReview) return;
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 1000)
    fail(422, '成交价触发复批，请填写成交价偏差原因（最多 1000 字）');
  const log = JSON.parse(row.history);
  const issuedBy = log[issued.issued_rev - 1];
  const reviewer = rule.reviewer === 'original'
    ? (issuedBy?.from === 'approve' && issuedBy.to === 'track' && issuedBy.actor)
    : rule.reviewer;
  if (!reviewer || reviewer === user.id || reviewer === row.owner)
    fail(422, '成交复批需要独立复批人，不能由发起人或本次申请人自批');
  const person = user.directory.find(p => p.id === reviewer);
  if (!person || person.active === false || (rule.reviewer !== 'original' && !reviewEligible(person)))
    fail(422, '成交复批人不可用，请联系管理员核对成员状态');
  const assigned = 'user:' + reviewer;
  const next = { ...row, node: reviewId, assigned };
  const ctx = recordContext(next, schema, principal(db, reviewer), { db });
  if (!ctx?.canAct || !ctx.metadata('sysTask') || !reviewData(db, next, schema, ctx))
    fail(422, '成交复批人缺少办理、历史或价格字段权限');
  const proposal = { price, deal: data.deal, rate: data.dealRate, delta: diff.delta,
    percent: diff.percent, reason: reason.trim() };
  db.prepare(`INSERT INTO quote_deal_reviews(record,rev,edition,proposed,reviewer,requested_by,requested_at)
    VALUES(?,?,?,?,?,?,?)`).run(row.id,rev,issued.edition,JSON.stringify(proposal),reviewer,user.id,stamp);
  return { data: clearClosing(data), assigned, to: activeNode(schema, reviewId) };
}

export function resolveReview(db, { row, schema, ctx, data, user, stamp, action, comment }) {
  if (!reviewData(db, row, schema, ctx)) fail(403, '没有成交价复批查看权限');
  const pending = db.prepare(`SELECT r.* FROM quote_deal_reviews r JOIN quote_documents d
    ON d.record=r.record AND d.edition=r.edition AND d.revoked_rev IS NULL
    WHERE r.record=? AND r.resolution IS NULL AND r.reviewer=?`).get(row.id, user.id);
  if (!pending || pending.rev !== row.rev || user.id === pending.requested_by)
    fail(409, '本次成交申请或批准报价已变更，请刷新');
  const accept = action === 'acceptDeal';
  const proposal = JSON.parse(pending.proposed);
  const done = db.prepare(`UPDATE quote_deal_reviews SET resolution=?,resolved_at=?,comment=?
    WHERE record=? AND rev=? AND resolution IS NULL`).run(accept ? 'accepted' : 'returned',
      stamp, comment?.trim() || '',row.id,row.rev);
  if (done.changes !== 1) fail(409, '复批已处理');
  return {
    to: activeNode(schema, accept ? 'done' : 'track'),
    data: accept ? { ...data, result:'won', deal:proposal.deal, dealRate:proposal.rate,
      closedAt:businessTime(stamp) } : clearClosing(data),
  };
}
