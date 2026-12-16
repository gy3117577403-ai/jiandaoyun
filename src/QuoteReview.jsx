import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { describeReview, reviewId } from '../shared/quote-control.js';
import { people } from './directory.js';
import { fmtDate } from './ui.jsx';
import './quote-lifecycle.css';

const name = (id) => people.find(p => p.id === id)?.name || id;

function Proposed({ r }) {
  return <>
    <div className="ql-row"><strong>V{r.edition}　批准 ¥{r.price} → 拟成交 ¥{r.deal}</strong>
      <span>差额 ¥{r.delta}{r.percent !== null && '（' + r.percent + '%）'}</span>
    </div>
    <p>{name(r.requested_by)} · {fmtDate(r.requested_at)}　{r.reason}</p>
  </>;
}
export function DealPanel({ doc, diff, values, reason, setReason, action, busy }) {
  const [note, setNote] = useState('');
  const reviews = doc.dealReviews || [];
  const pending = reviews.find(r => !r.resolution);
  const past = reviews.filter(r => r.resolution);
  if (!pending && !past.length && !diff) return null;
  return <section className="ql-panel ql-form" aria-label="成交价复批">
    <strong className="ql-inline"><ShieldCheck size={17} />成交价复批 · {describeReview(doc.schema.flow.dealReview)}</strong>
    {diff && <>
      <p>批准 ¥{doc.quotation?.total ?? values.offer}　拟成交 ¥{values.deal}　差额 ¥{diff.delta}
        {diff.percent !== null && '（' + diff.percent + '%）'}　{diff.needsReview ? '需独立复批，通过后结案' : '未触发偏差复批'}</p>
      {diff.needsReview && <label>偏差原因（必填，随提交保存）<textarea rows="2" maxLength={1000} value={reason}
        placeholder="说明本次调整成交价的原因" onChange={e => setReason(e.target.value)} /></label>}
    </>}
    {pending && <>
      <Proposed r={pending} />
      <p>待 {name(pending.reviewer)} 复批。通过前不计入中标成交，原对客报价保持有效。</p>
      {doc.canAct && doc.node === reviewId && <>
        <label>复批意见（退回时必填）<textarea value={note} maxLength={4000} rows="2"
          onChange={e => setNote(e.target.value)} /></label>
        <div className="ql-row">
          <button className="btn" disabled={busy || !note.trim()} onClick={() => action('returnDeal',{comment:note})}>退回项目跟踪</button>
          <button className="btn primary" disabled={busy} onClick={() => action('acceptDeal',{comment:note})}>同意成交并结案</button>
        </div>
      </>}
    </>}
    {!!past.length && <details>
      <summary>复批记录（{past.length}） · 最近一次{past[0].resolution === 'accepted' ? '已通过' : '已退回'}</summary>
      {past.map(r => <div key={r.rev} className="ql-note">
        <Proposed r={r} />
        <p>{name(r.reviewer)} · {fmtDate(r.resolved_at)}　{r.resolution === 'accepted' ? '通过' : '退回'}　{r.comment}</p>
      </div>)}
    </details>}
  </section>;
}
