import React, { useEffect, useState } from 'react';
import { ArrowRight, AlarmClock, Bell, Download, History, UsersRound, CircleAlert, ChevronLeft, ChevronRight, ClipboardList, Database, FolderOpen,
  Plus, RefreshCw, RotateCcw, Search, SlidersHorizontal, Undo2, Settings2 } from 'lucide-react';
import { api, Control, Issues, fmtDate } from './ui.jsx';
import { queues, phases, dueHours, timeLeft } from '../shared/quote-work.js';
import { reviewId } from '../shared/quote-control.js';
import { FormRights } from './Access.jsx';
import QuoteDirectory from './QuoteDirectory.jsx';
import './quote-desk.css';
import './quote-operations.css';

const QuoteOperations=React.lazy(()=>import('./QuoteOperations.jsx'));

const summary = [
  ['todo',ClipboardList,'purple'],['returned',Undo2,'blue'],['soon',AlarmClock,'orange'],['overdue',CircleAlert,'red'],
];
const personal = ['all','mine','todo','processed','copied','returned'];
const stages = ['cost','business','review','track','dealReview','won','lost','exception'];
const nodes = { start:'报价备案',cost:'成本核算',business:'商务报价',review:'报价审核',approve:'报价批准',
  track:'项目跟踪',[reviewId]:'成交价复批',done:'流程结束' };
const amount = n => (n == null || n === '') ? '—' : '¥' + Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2});
const empty = { tab:'all', page:1 };
const advancedKeys = ['node','handler','phase','from','to','timing','mineOnly'];
export default function QuoteDesk({ admin, route, boot, navigate, notify, refresh, memory }) {
  if (route.id === 'catalog') return admin ?
    <QuoteDirectory unified={boot.unified} members={boot.people} navigate={navigate} notify={notify}/> :
    <main className="home-page"><Issues items={['仅管理员可维护报价资料']}/></main>;
  return <List {...{ admin,boot,navigate,notify,refresh,memory }}/>;
}
function List({ admin, boot, navigate, notify, refresh, memory }) {
  const initial = memory.current?.actor === boot.user.id ? memory.current.search : empty;
  const [search,setSearch] = useState(initial), [draft,setDraft] = useState(initial),
    [advanced,setAdvanced] = useState(advancedKeys.some(k => initial[k])),
    [data,setData] = useState(null), [error,setError] = useState(''), [tick,reload] = useState(0),
    [access,setAccess] = useState(false), [operation,openOperation] = useState('');
  const pending = Object.keys({...draft,...search}).some(k=>String(draft[k] || '')!==String(search[k] || ''));
  const tab = search.tab, counts = data?.counts;
  useEffect(() => {
    memory.current = { actor:boot.user.id, search };
    let active = true, seq = 0;
    async function load() {
      const request = ++seq;
      try {
        const info = await api('/quote-work?' + new URLSearchParams(search));
        if (active && seq === request) { setError(''); setData(info); }
      } catch(e) { if (active && seq === request) { setError(e.message); setData(null); } }
    }
    function focus() { if (!document.hidden) load(); }
    load();
    const feed = new EventSource('/api/quote-changes');
    feed.onmessage=focus;
    const timer = setInterval(focus,5000);
    window.addEventListener('focus',focus);
    return () => { active = false; feed.close(); clearInterval(timer); window.removeEventListener('focus',focus); };
  },[tick,search,boot.user.id]);
  const filtered = Object.keys(search).some(k => !['tab','page'].includes(k) && search[k]);
  const apply = (next = draft, key = tab, page = 1) => {
    const params = { ...next, tab:key, page };
    setData(null); setSearch(params); setDraft(params);
  };
  const bind = key => ({ value:draft[key] || '', onChange:e => setDraft({...draft,[key]:e.target.value}) });
  const select = (key,label,options = {}) => <Control label={label}>
    <select {...bind(key)}><option value="">全部</option>
      {draft[key] && !options[draft[key]] && <option value={draft[key]}>原筛选项已不可见</option>}
      {Object.entries(options).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  </Control>;
  const category = id => <button key={id} aria-pressed={tab === id} onClick={() => apply(draft,id)}>
    {queues[id]}<small>{counts?.[id] ?? '–'}</small>
  </button>;
  return <main className="quote-page">
    <div className="qd-title">
      <div>
        <h1>报价工作台</h1>
        <p>仅显示授权范围内的报价　·　{data ? '更新于 ' + fmtDate(data.stamp) : '按岗位读取'}</p>
      </div>
      <div className="qd-actions">
        <button aria-label="刷新报价" className="btn" onClick={() => reload(t => t+1)}><RefreshCw size={15}/></button>
        <button className="btn" onClick={()=>navigate('notices/quotes')}><Bell size={15}/> 报价提醒</button>
        {admin && <button className="btn" onClick={()=>openOperation('audit')}><History size={15}/> 操作日志</button>}
        {admin && <button className="btn" onClick={() => setAccess(true)}><Settings2 size={15}/> 岗位权限</button>}
        {admin && <button className="btn" onClick={() => navigate('quotes/catalog')}><Database size={15}/> 报价资料</button>}
        {data?.canStart && <button className="btn primary" onClick={() => navigate('fill/quote')}><Plus size={16}/> 发起报价</button>}
      </div>
    </div>
    {error && <Issues items={[error]}/>}
    <section className="qd-summary" aria-label="报价概览">
      {summary.map(([k,Icon,color]) => <button className={color} key={k} aria-pressed={tab === k}
          onClick={() => apply(draft,k)}>
        <i><Icon size={20} /></i><span>{queues[k]}{k === 'soon' && ' · ' + dueHours + '小时内'}<b>{counts?.[k] ?? '–'}</b></span>
        <ArrowRight size={15}/>
      </button>)}
    </section>
    {!!(data?.mineOverdue || data?.mineSoon) && <div className="qo-attention">
      <AlarmClock size={16}/><b>我的时限待办</b>
      <span>已超期 {data.mineOverdue} 条　·　2 小时内到期 {data.mineSoon} 条</span>
      <button className="text-btn" onClick={()=>{setAdvanced(true);apply({mineOnly:'1',sort:'deadline',timing:data.mineOverdue?'overdue':'soon'},'todo');}}>
        {data.mineOverdue ? '查看我的超期单':'查看临期单'} <ArrowRight size={14}/></button>
    </div>}
    <div className="qd-surface">
      <nav className="qd-tabs" aria-label="我的报价分类">{personal.map(category)}</nav>
      <form className="qd-filter" onSubmit={e => { e.preventDefault(); apply(); }}>
        <div className="qd-filter-line">
          <Control label="报价编号"><input {...bind('number')} placeholder="输入编号" maxLength={120}/></Control>
          <Control label="客户全称"><input {...bind('customer')} placeholder="输入客户名称" maxLength={150}/></Control>
          <Control label="项目名称"><input {...bind('project')} placeholder="输入项目关键词" maxLength={150}/></Control>
          {select('rep','所属业务员',data?.reps)}
          <div className="qd-actions">
            <button type="button" className="btn" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
              <SlidersHorizontal size={14}/>更多{advancedKeys.some(k=>draft[k]) ? ' · 已选' : ''}</button>
            <button className="btn primary"><Search size={14}/> 查询</button>
            <button className="text-btn muted" type="button" onClick={() => apply(empty,'all')}><RotateCcw size={13}/> 重置</button>
          </div>
        </div>
        {advanced && <><div className="qd-filter-line more">
          {select('node','当前节点',nodes)}{select('handler','当前负责人',data?.handlers)}
          {select('phase','流程状态',phases)}
          <Control label="首次提交起日"><input type="date" {...bind('from')} max={draft.to || undefined}/></Control>
          <Control label="首次提交止日"><input type="date" {...bind('to')} min={draft.from || undefined}/></Control>
        </div><div className="qd-filter-line more">
          {select('timing','办理时限',{soon:'2 小时内到期',overdue:'已超期',timed:'已设截止时间',none:'无可见截止时间'})}
          {select('mineOnly','办理范围',{'1':'仅我的待办'})}
        </div></>}
      </form>
      <nav className="qd-stages" aria-label="办理阶段">{stages.map(category)}</nav>
      <div className="qd-results">
        <b>{queues[tab]}　{data?.total ?? '–'} 条</b>
        <div className="qd-actions">
          <span>{pending ? '请先查询以应用修改' : filtered ? '已按查询结果筛选' : '各分类可重叠'}</span>
          <select aria-label="报价排序" className="qo-sort" value={search.sort || (['soon','overdue'].includes(tab)?'deadline':'updated')}
            onChange={e=>apply({...draft,sort:e.target.value})}>
            <option value="updated">最近更新优先</option><option value="deadline">截止时间最早优先</option>
          </select>
          {data?.canBatch && <button className="btn mini" disabled={pending || !data.total} onClick={()=>openOperation('batch')}><UsersRound size={14}/> 批量交接</button>}
          {data?.canExport && <button className="btn mini" disabled={pending || !data.total} onClick={()=>openOperation('export')}><Download size={14}/> 导出 Excel</button>}
        </div>
      </div>
      <div className="qd-scroll">
        <table className="qd-table"><thead><tr>
          <th>报价编号 / 项目名称</th><th>客户全称</th><th>所属业务员</th><th className="money">报价金额</th>
          <th>当前节点 / 负责人</th><th>截止时间</th><th>状态</th><th>操作</th>
        </tr></thead>
          <tbody>{data?.rows.map(r => {
            const open = () => navigate('record/' + r.id);
            return <tr key={r.id}>
              <td><button className="qd-link" onClick={open}>{r.number || '查看报价'}</button><small>{r.project || '—'}</small>{r.until && <small className={r.expiry?'qd-danger':''}>有效至 {r.until} {r.expiry}</small>}</td>
              <td>{r.customer || '—'}</td><td>{data.reps[r.rep] || '—'}</td><td className="money">{amount(r.amount)}</td>
              <td>{r.node || '—'}<small>{r.assigned.map(id => data.handlers[id]).filter(Boolean).join('、') || '—'}</small></td>
              <td className={'qd-' + r.urgency}>{fmtDate(r.deadline)}{r.deadline && <small>{timeLeft(r.deadline,data.stamp)}</small>}</td>
              <td><span className={'qd-tag ' + (r.status === '中标' ? 'good' : r.status === '退回待修改' ? 'warn' : r.phase === 'active' ? 'pending' : '')}>{r.status || '—'}</span>
                {r.exception && <small className="qd-danger">人员异常</small>}</td>
              <td><button onClick={open} className="text-btn">{r.canAct ? '办理':'查看'}<ChevronRight size={13}/></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!data?.rows.length && !error && <div className="qd-empty"><FolderOpen size={30}/>
        {data ? '当前范围暂无匹配的报价' : '正在读取报价…'}
        {data && (filtered || tab !== 'all') && <button className="text-btn" onClick={() => apply(empty,'all')}>查看全部授权报价</button>}
      </div>}
      {data && data.pages > 1 && <div className="qd-actions qd-pagination">
        <button className="btn mini" disabled={data.page <= 1} onClick={() => apply(search,tab,data.page-1)}><ChevronLeft size={14}/>上一页</button>
        {data.page} / {data.pages}
        <button className="btn mini" disabled={data.page >= data.pages} onClick={() => apply(search,tab,data.page+1)}>下一页<ChevronRight size={14}/></button>
      </div>}
    </div>
    {operation && <React.Suspense fallback={<div role="status">正在载入操作面板…</div>}><QuoteOperations mode={operation} search={search} members={boot.people}
      close={()=>openOperation('')} complete={text=>{openOperation('');reload(t=>t+1);notify(text);}}
      openRecord={id=>navigate('record/'+id)}/></React.Suspense>}
    {access && <FormRights form="quote" members={boot.people} onClose={() => setAccess(false)}
      onSaved={async () => { await refresh(); reload(t=>t+1); }}/>}
  </main>;
}
