import React, { useEffect, useState } from 'react';
import { Bell, ClipboardList, Forward, RefreshCw } from 'lucide-react';
import { api, fmtDate, Issues } from './ui.jsx';
import { timeLeft } from '../shared/quote-work.js';
const kinds = {
  task: ['待办', ClipboardList],
  cc: ['抄送', Forward],
  reminder: ['时限提醒', Bell],
};
const changed = () => window.dispatchEvent(new Event('quote-notices-changed'));
export function QuoteUnread({actor,page}) {
  const [count,setCount]=useState(0);
  useEffect(()=>{
    let live=true, seq=0;
    const update=()=>{
      if(document.hidden) return;
      const n=++seq;
      api('/notices/quote-unread').then(r=>{if(live && seq===n)setCount(r.count);})
        .catch(()=>{if(live && seq===n)setCount(0);});
    };
    update();
    const timer=setInterval(update,10000);
    window.addEventListener('quote-notices-changed',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('quote-notices-changed',update);
      document.removeEventListener('visibilitychange',update);};
  },[actor,page]);
  return count ? <b className="qo-badge" title={'报价待办和提醒未读 '+count+' 条'}>{count>99?'99+':count}</b> : null;
}
export default function InboxPage({ actor, navigate, quotes }) {
  const [items, setItems] = useState([]),
    [view, setView] = useState(quotes?'quotes':'all'),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let alive = true, seq=0;
    setItems([]);
    const load = () => {
      const n=++seq;
      return api('/notices'+(view==='quotes'?'?quote=active':''))
        .then((r) => {
          if (alive && seq===n) {
            setItems(r);
            setError('');
          }
        })
        .catch((e) => {
          if (alive && seq===n) setError(e.message);
        });
    };
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [actor, refresh, view==='quotes']);
  async function open(n) {
    try {
      if (!n.seen) await api('/notices/' + n.id + '/read', 'POST', {});
      changed();
      setItems((a) => a.map((x) => (x.id === n.id ? { ...x, seen: 1 } : x)));
      navigate('record/' + n.record + (n.task ? '/' + n.task : ''));
    } catch (e) {
      setError(e.message);
    }
  }
  const visible = items.filter((n) =>
    view === 'unread' ? !n.seen && !n.closed : view === 'all' || view==='quotes' || n.kind === view,
  );
  const unread=visible.filter(n=>!n.seen && !n.closed);
  async function markDisplayed(){
    try {
      await api('/notices/quote-read','POST',{ids:unread.map(n=>n.id)});
      setRefresh(n=>n+1);changed();
    } catch(e) {setError(e.message);}
  }
  return (
    <main className="boards-page">
      <header className="boards-head">
        <h1>站内通知</h1>
        <button className="btn" onClick={() => setRefresh((s) => s + 1)}>
          <RefreshCw size={15} />
          刷新
        </button>
      </header>
      <div className="board-nav">
        {[
          ['all', '全部'],
          ['quotes','报价提醒'],
          ['unread', '未读'],
          ...Object.entries(kinds).map(([k, v]) => [k, v[0]]),
        ].map(([k, v]) => (
          <button key={k} aria-current={view === k ? 'page' : undefined} onClick={() => setView(k)}>
            {v}
          </button>
        ))}
      </div>
      {view==='quotes' && <div className="qo-inbox">
        <span>当前报价待办和时限提醒　{visible.length} 条 · 未读 {unread.length} 条</span>
        <button className="btn mini" onClick={markDisplayed} disabled={!unread.length}>本页全部已读</button>
        <button className="text-btn" onClick={()=>navigate('quotes')}>报价工作台</button>
      </div>}
      <Issues items={error ? [error] : []} />
      <div className="notice-feed">
        {visible.map((n) => {
          const [label, I] = kinds[n.kind];
          return (
            <button key={n.id} onClick={() => open(n)}>
              <span className={'notice-icon ' + (n.seen || n.closed ? '' : 'unread')}>
                <I size={18} />
              </span>
              <div>
                {(n.number || n.project) && <small className="qo-subject">{[n.number,n.project].filter(Boolean).join('　')}</small>}
                <strong>{n.closed && n.kind === 'task' ? n.label.replace(/待办理$/, ' · 历史待办') : n.label}</strong>
                <small>
                  {label} · {n.closed ? '已关闭' : n.channel}
                  {n.deadline && <span className={n.deadline <= n.stamp ? 'qo-block':''}>　截止 {fmtDate(n.deadline)} · {timeLeft(n.deadline,n.stamp)}</span>}
                  {n.quote && !n.closed && (n.handling?'　去办理':'　查看报价')}
                </small>
              </div>
              <time>{fmtDate(n.due)}</time>
            </button>
          );
        })}
        {!visible.length && (
          <div className="plot-empty">
            <Bell size={24} strokeWidth={1.4} />
            <span>暂无{view === 'unread' ? '未读' : ''}通知</span>
          </div>
        )}
      </div>
    </main>
  );
}
