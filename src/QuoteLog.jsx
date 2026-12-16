import React, { useState, useRef } from 'react';
import { History, MessagesSquare, ArrowRight, Paperclip } from 'lucide-react';
import Decimal from 'decimal.js';
import { uid } from '../shared/model.js';
import { businessTime } from '../shared/participants.js';
import { diffLines, lineLabels } from '../shared/quote-control.js';
import { Dialog, Issues, api } from './ui.jsx';

const date = (stamp) => stamp ? businessTime(stamp).slice(0,16).replace('T',' ') : '—';
const occurred = (entry) => entry.happened.replace('T',' ');
const delta = (from,to) => {
  const n = new Decimal(to).minus(from);
  return (n.gt(0) ? '+' : '') + n.toFixed();
};

function Versions({ data, person }) {
  const { revisions, editions } = data;
  const [a, setA] = useState(Math.max(0,revisions.length-2));
  const [b, setB] = useState(revisions.length-1);
  const [changesOnly, setChangesOnly] = useState(false);
  const before = revisions[a], after = revisions[b];
  const single = a === b;
  const pairs = diffLines(before?.offerLines || [], after?.offerLines || []);
  const visible = pairs.filter(p => single || !changesOnly || p.kind !== '未变');
  const choose = (label, selection, set) => <label>{label}
    <select value={selection} onChange={e => set(+e.target.value)}>
      {revisions.map((r,i) => <option value={i} key={r.seq}>R{r.seq} · ¥{r.offer} · {date(r.stamp)} · {person(r.actor)}</option>)}
    </select>
  </label>;
  return <div className="ql-form">
    <p>R 记录每次商务提交，V 记录批准出单。回退后的旧批准版仅供追溯。</p>
    {!!editions.length && <div className="ql-editions">
      {[...editions].reverse().map(v => <div key={v.edition} className="ql-row">
        <strong>V{v.edition}　¥{v.total}</strong>
        <span className={'status ' + (v.revoked ? 'draft' : 'live')}>{v.revoked ? '已失效' : '有效'}</span>
        <span>{person(v.actor)} 批准 · {date(v.stamp)}</span>
        {v.publicProject && <span>对客名称　{v.publicProject}</span>}
        {v.seq ? <button className="text-btn" onClick={() => {setA(v.seq-1);setB(v.seq-1);}}>查看 R{v.seq}</button>
          : <small>升级前未留商务快照</small>}
      </div>)}
    </div>}
    {after && <>
      <div className="ql-choices">
        {choose('基准版本',a,setA)}<ArrowRight size={16} />{choose('对比版本',b,setB)}
      </div>
      <div className="ql-row">
        <strong>{single ? 'R' + after.seq + ' · ¥' + after.offer :
          '¥' + before.offer + ' → ¥' + after.offer + '　总额变动 ' + delta(before.offer,after.offer) + ' 元'}</strong>
        {!single && <label className="ql-inline"><input type="checkbox" checked={changesOnly}
          onChange={e => setChangesOnly(e.target.checked)} />只看变化</label>}
      </div>
      {(single ? [after] : [before, after]).map(r => <div className="ql-meta" key={r.seq}>
        <b>R{r.seq}</b>　{[r.quoteNo,r.project,r.customer,r.issuer,r.offerNote].filter(Boolean).join(' · ')}
        {r.offerFile?.map(f => <a key={f.id} href={'/api/files/' + encodeURIComponent(f.id)} download>
          <Paperclip size={12}/>{f.name}</a>)}
      </div>)}
      {!pairs.length ? <p>未记录可见的逐行明细，可核对版本总额。</p> : !visible.length ? <p>明细没有变化。</p> :
        <div className="ql-scroll"><table className="ql-table">
          <thead><tr><th>{single ? '序号' : '变化'}</th>
            {Object.entries(lineLabels).map(([key,label]) => <th key={key}>{label}</th>)}
          </tr></thead>
          <tbody>{visible.map((p,i) => <tr key={(p.after || p.before)._row}>
            <td><b>{single ? i+1 : p.kind}</b></td>
            {Object.keys(lineLabels).map(k => {
              const changed = p.kind === '修改' && p.changed.includes(k);
              const was = p.before?.[k], now = p.after?.[k];
              return <td key={k} className={changed ? 'ql-change' : ''}>
                {changed && <del>{was || '—'}</del>}
                {(p.after ? now : was) || '—'}
                {changed && ['offerPrice','offerSubtotal'].includes(k) && was && now &&
                  <small>{delta(was,now)}</small>}
              </td>;
            })}
          </tr>)}</tbody>
        </table></div>}
      {!single && <p>按同一明细行追溯。新增、删除分别列示，划线为原值，单价和小计下方显示差额（元）。</p>}
    </>}
  </div>;
}

function Contacts({ data, onSave, busy, person }) {
  const sends = data.events.filter(x => x.kind === 'send');
  const [draft, set] = useState(null);
  const start = (kind, parent=sends[0]) => set({kind, requestId:uid('contact'),
    happened:businessTime().slice(0,16), note:'',
    ...(kind === 'send' ? {channel:'邮件',format:'PDF',recipient:''} : {sendId:parent.id,outcome:'已收到'}),
  });
  const sending = draft?.kind === 'send';
  const version = sending ? data.current : sends.find(x => x.id === draft?.sendId)?.edition;
  const field = (key) => ({value:draft[key],onChange:e => set({...draft,[key]:e.target.value,requestId:uid('contact')})});
  return <div className="ql-form">
    <div className="ql-row">
      <p>手工登记已经发生的沟通，系统不会发送消息。时间为北京时间。</p>
      {data.canRecord && !draft && <div className="ql-inline">
        <button className="btn mini primary" onClick={() => start('send')}>登记发送</button>
        <button className="btn mini" disabled={!sends.length} onClick={() => start('feedback')}>登记反馈</button>
      </div>}
    </div>
    {draft && <form className="ql-form ql-note" onSubmit={async e => {
      e.preventDefault();
      if (await onSave({...draft,edition:version})) set(null);
    }}>
      <strong>V{version} · ¥{data.editions.find(v=>v.edition===version)?.total}　{sending ? '登记发送' : '登记客户反馈'}</strong>
      <fieldset disabled={busy}>
        {sending ? <>
          <label>收件人<input {...field('recipient')} maxLength={120} required /></label>
          <label>发送渠道<input {...field('channel')} maxLength={40} required /></label>
          <label>文件格式<select {...field('format')}>{['PDF','Excel','纸质','其他'].map(f=><option key={f}>{f}</option>)}</select></label>
        </> : <>
          <label className="ql-full">对应发送记录<select {...field('sendId')}>{sends.map(x =>
            <option key={x.id} value={x.id}>V{x.edition} · {occurred(x)} · {x.recipient} · {x.channel} · {x.format}</option>)}</select></label>
          <label>反馈类型<select {...field('outcome')}>{['已收到','议价','认可','拒绝','其他'].map(f=><option key={f}>{f}</option>)}</select></label>
        </>}
        <label>{sending ? '发送时间' : '反馈时间'}<input type="datetime-local" {...field('happened')} required /></label>
        <label className="ql-full">{sending ? '发送说明（选填）' : '客户反馈'}<textarea {...field('note')}
          rows={2} required={!sending} maxLength={sending ? 1000 : 2000} /></label>
      </fieldset>
      <div className="ql-row">
        <button className="btn mini" type="button" disabled={busy} onClick={()=>set(null)}>取消</button>
        <button className="btn mini primary" disabled={busy}>保存登记</button>
      </div>
    </form>}
    {!sends.length && !draft && <p className="ql-note">暂无发送记录。项目跟踪人可在批准出单后登记发送，再关联客户反馈。</p>}
    {sends.map(x => <article key={x.id} className="ql-event">
      <div className="ql-row">
        <strong>V{x.edition} · {x.channel} · {x.format} → {x.recipient}</strong>
        {data.canRecord && !draft && <button className="text-btn" onClick={()=>start('feedback',x)}>添加反馈</button>}
      </div>
      <p>发送于 {occurred(x)}　{person(x.actor)} 登记于 {date(x.stamp)}</p>
      {x.note && <p>{x.note}</p>}
      {data.events.filter(f=>f.parent===x.id).map(f=><div key={f.id} className="ql-note">
        <b>{f.outcome}　</b>{f.note}
        <p>反馈于 {occurred(f)}　{person(f.actor)} 登记于 {date(f.stamp)}</p>
      </div>)}
    </article>)}
  </div>;
}

export default function QuoteLog({ doc, person }) {
  const [tab, setTab] = useState(null), [data, setData] = useState(null), [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const path = '/records/' + doc.id + '/quote-log';
  const info = data || doc.quoteLog;
  const refresh = async () => {
    const log = await api(path);
    if (log.rev !== doc.rev) throw Error('报价已更新，请重新打开记录。');
    setData(log);
  };
  async function open(page) {
    setTab(page); setError(''); setBusy(true);
    try { await refresh(); }
    catch(e) { setError(e.message); setData(null); }
    finally { setBusy(false); }
  }
  async function save(payload) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      await api(path,'POST',{ ...payload, rev:doc.rev });
      await refresh();
      return true;
    } catch(e) { setError(e.message); return false; }
    finally { setBusy(false); lock.current=false; }
  }
  return <section className="ql-panel ql-row">
    <div className="ql-inline"><History size={17}/><strong>报价历史</strong>
      <span>商务 {info.versions} 版 · 批准 {data ? data.editions.length : info.editions} 版</span></div>
    <div className="ql-inline">
      <button className="btn mini" onClick={()=>open('versions')}>版本与逐行对比</button>
      {info.contacts && <button className="btn mini" onClick={()=>open('contacts')}><MessagesSquare size={14}/>
        发送 {info.sends} · 反馈 {info.feedback}</button>}
    </div>
    {tab && <Dialog wide title={tab==='versions' ? '报价历史与逐行对比' : '对客发送与客户反馈'} onClose={()=>!busy && setTab(null)}>
      <Issues items={error ? [error] : []} />
      {busy && !lock.current ? '读取记录中…' : data && (tab==='versions'
        ? <Versions data={data} person={person}/>
        : <Contacts data={data} person={person} onSave={save} busy={busy}/>)}
    </Dialog>}
  </section>;
}
