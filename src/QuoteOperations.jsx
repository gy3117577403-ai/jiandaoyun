import React, {useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import {Download,FileSpreadsheet,ArrowRight,UsersRound,Search,CheckCircle2,History} from 'lucide-react';
import {api,Control,Dialog,Issues} from './ui.jsx';
import {queues,auditKinds} from '../shared/quote-work.js';
import {businessTime} from '../shared/participants.js';

const base='/quote-work/';
const errors=message=>message ? <Issues items={[message]}/> : null;
const person=(people,id)=>people.find(p=>p.id===id)?.name || id;
const display=(people,id)=>person(people,id)+' · '+id+(people.find(p=>p.id===id)?.active===false?'（停用）':'');
const names=(people,ids)=>ids.map(id=>person(people,id)).join('、') || '无';

function ExportDialog({query,close,complete}) {
  const [preview,setPreview]=useState(null), [err,error]=useState(''), [busy,lock]=useState(false),[tick,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    api(base+'export/preview','POST',{query}).then(data=>{if(active)setPreview(data);})
      .catch(e=>{if(active)error(e.message);});
    return ()=>{active=false;};
  },[query,tick]);
  async function save() {
    if (busy || !preview?.count) return;
    lock(true);
    try {
      const response=await fetch('/api'+base+'export',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query,signature:preview.signature})});
      if(!response.ok) throw Error((await response.json()).message);
      const href=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=href; link.download='报价查询-'+businessTime().slice(0,10)+'.xlsx';
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
      complete('已生成 '+preview.count+' 条报价明细');
    } catch(e) {error(e.message);setPreview(null);lock(false);}
  }
  return <Dialog title="导出报价明细" onClose={()=>{if(!busy)close();}} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    {err ? <button className="btn" onClick={()=>{error('');reload(x=>x+1);}}>重新预览</button> :
      <button className="btn primary" disabled={!preview?.count || busy} onClick={save}><Download size={15}/>{busy?'正在生成…':'下载 Excel'}</button>}
  </>}>
    <div className="qo-body">
      {errors(err)}
      {preview ? <>
        <div className="qo-export"><FileSpreadsheet size={26}/><div>
          <b>{queues[query.tab]} · 可导出 {preview.count} 条</b>
          <p>查询命中 {preview.matched} 条，覆盖全部分页。{preview.matched>preview.count && '已排除 '+(preview.matched-preview.count)+' 条无明细导出权的记录。'}</p>
        </div></div>
        {!!preview.count && <><strong>工作表列 · {preview.columns.length} 项</strong>
          <div className="qo-columns">{preview.columns.map(x=><span key={x}>{x}</span>)}</div></>}
        <p>每张报价分别核对查看和导出权限，受限单元格留空。工作台明细仅供内部使用，不含成本、利润、附件和审批意见。</p>
      </> : !err && <p>正在核对全部分页的可导出字段…</p>}
    </div>
  </Dialog>;
}

function Handover({query,members,close,complete}) {
  const [source,setSource]=useState(''),[target,setTarget]=useState(''),[preview,setPreview]=useState(null),
    [checked,select]=useState([]), [note,setNote]=useState(''), [busy,lock]=useState(false),
    [error,setError]=useState(''),[tick,refresh]=useState(0),[requestId,setRequest]=useState('');
  useEffect(()=>{
    let active=true;
    select([]);setRequest(crypto.randomUUID());setError('');
    api(base+'handover/preview','POST',{query,source,target}).then(data=>{if(active)setPreview(data);})
      .catch(e=>{if(active){setError(e.message);setPreview(null);}});
    return ()=>{active=false;};
  },[query,source,target,tick]);
  const list=preview?.rows || [], valid=list.filter(x=>x.key);
  const selected=valid.filter(r=>checked.includes(r.id)), now=selected.filter(r=>r.here).length;
  const ready=source && target && list.length>0;
  const reset=()=>{select([]);setPreview(p=>p?{...p,rows:[]}:null);};
  async function submit() {
    if(!selected.length || !note.trim() || busy) return;
    lock(true);
    try {
      const r=await api(base+'handover','POST',{query,source,target,requestId,note,items:selected.map(({id,key})=>({id,key}))});
      complete('已交接 '+r.count+' 张报价，当前节点涉及 '+now+' 张');
    } catch(e) {
      setError(e.message);lock(false);
      if(e.status)reset();
    }
  }
  return <Dialog title="批量交接" wide onClose={()=>{if(!busy)close();}} footer={<>
    <span className="qo-foot">已选 {selected.length} 张　当前节点生效 {now} 张　后续生效 {selected.length-now} 张</span>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={busy || !selected.length || !note.trim()} onClick={submit}><UsersRound size={15}/>{busy?'交接中…':'确认交接 '+selected.length+' 张'}</button>
  </>}>
    <div className="qo-body">
      <p>{queues[query.tab]} · 全部分页共 {preview?.total ?? '–'} 张。仅处理有交接权限的在办报价，按现交接人归组，未指定时按发起人归组。核算和审批待办保持不变。</p>
      <div className="qo-pair">
        <Control label="原负责人"><select disabled={busy} value={source} onChange={e=>{reset();setSource(e.target.value);setTarget('');}}>
          <option value="">选择发起人或现交接人</option>
          {preview?.sources.map(x=><option value={x.id} key={x.id}>{display(members,x.id)} · {x.count} 张</option>)}
        </select></Control>
        <ArrowRight size={18}/>
        <Control label="新交接人"><select disabled={!source || busy} value={target} onChange={e=>{reset();setTarget(e.target.value);}}>
          <option value="">选择在岗成员</option>
          {preview?.candidates.filter(id=>id!==source).map(id=><option key={id} value={id}>{display(members,id)}</option>)}
        </select></Control>
      </div>
      {error && <div>{errors(error)}<button className="text-btn" onClick={()=>{reset();setSource('');setTarget('');refresh(n=>n+1);}}>重新预览</button></div>}
      {ready ? <>
        <div className="qo-plan">
          <table><thead><tr><th><input type="checkbox" aria-label="全选可交接报价" disabled={!valid.length || busy}
            checked={!!valid.length && checked.length===valid.length} onChange={e=>select(e.target.checked?valid.map(r=>r.id):[])}/></th>
            <th>报价 / 项目</th><th>当前节点</th><th>当前办理人</th><th>操作后办理人</th><th>生效范围</th></tr></thead>
            <tbody>{list.map(row=><tr key={row.id}>
              <td><input type="checkbox" aria-label={'选择 '+(row.number || row.project)} checked={checked.includes(row.id)} disabled={!row.key || busy}
                onChange={e=>select(e.target.checked?[...checked,row.id]:checked.filter(id=>id!==row.id))}/></td>
              <td>{row.number || '报价'}<small>{row.project}</small></td>
              <td>{row.node}</td><td>{names(members,row.current)}</td>
              {row.blocked ? <td colSpan={2} className="qo-block">{row.blocked}</td> :
                <><td>{names(members,row.after)}</td><td><span className={'qd-tag '+(row.here?'good':'pending')}>{row.here?'当前及后续':'仅后续'}</span></td></>}
            </tr>)}</tbody>
          </table>
        </div>
        <Control label="交接说明（必填）"><textarea rows={2} maxLength={300} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}
          placeholder="填写本批交接原因，写入每张报价的流程动态"/></Control>
        <p>发起人有效时仍可共同办理商务报价和项目跟踪。任何一张勾选单据发生变化，整批停止，需重新核对。</p>
      </> : !error && <div className="qo-placeholder">{!preview?'正在核对授权范围…':!preview.sources.length?'当前查询范围内没有可批量交接的在办报价':'选择原负责人和新交接人，预览每张单的待办变化'}</div>}
    </div>
  </Dialog>;
}
const byFilter={number:'编号',customer:'客户',project:'项目',handler:'负责人',rep:'业务员',
  node:'节点',phase:'状态',timing:'时限',mineOnly:'本人待办',from:'提交起日',to:'提交止日'};
function summary(e) {
  const d=e.detail;
  switch(e.kind) {
    case 'rights':return '权限版本 '+d.rev+'　'+[d.changes.length?'新增或调整 '+d.changes.join('、'):'',
      d.removed.length?'移除 '+d.removed.join('、'):''].filter(Boolean).join('　');
    case 'export':return [d.tab,d.count+' 条',d.columns.length+' 列',d.filters.length ? '筛选 '+d.filters.map(k=>byFilter[k]||k).join('、') : ''].filter(Boolean).join(' · ');
    case 'batch':return d.source+' → '+d.target+'　'+d.count+' 张，当前节点生效 '+d.here+' 张';
    default:return [d.fromLabel+(d.toLabel!==d.fromLabel?' → '+d.toLabel:''),
      d.relay!=null && '交接人 '+(d.prior||'未指定')+' → '+(d.relay||'无'),
      '办理人 '+(d.before.join('、')||'无')+(d.before.join()===d.after.join()?'（不变）':' → '+(d.after.join('、')||'无'))
    ].filter(Boolean).join('　');
  }
}

function Audit({close,members,openRecord}) {
  const [search,apply]=useState({}), [draft,edit]=useState({}), [data,setData]=useState(null), [error,setError]=useState('');
  useEffect(()=>{
    let alive=true; setData(null);setError('');
    api(base+'operations?'+new URLSearchParams(search)).then(d=>{if(alive)setData(d);}).catch(e=>{if(alive)setError(e.message);});
    return ()=>{alive=false;};
  },[search]);
  const field=k=>({value:draft[k] || '',onChange:e=>edit({...draft,[k]:e.target.value})});
  const reset=()=>{edit({});apply({});};
  return <Dialog title="报价管理操作日志" wide onClose={close} footer={<>
    <span className="qo-foot">共 {data?.total ?? '–'} 条　只读 · 仅系统管理员可见</span>
    {data?.pages>1 && <><button className="btn mini" disabled={data.page<=1} onClick={()=>apply({...search,page:data.page-1})}>上一页</button>
      {data.page} / {data.pages}
      <button className="btn mini" disabled={data.page>=data.pages} onClick={()=>apply({...search,page:data.page+1})}>下一页</button></>}
    <button className="btn" onClick={close}>完成</button>
  </>}>
    <div className="qo-body">
      <form className="qo-audit-search" onSubmit={e=>{e.preventDefault();apply({...draft});}}>
        <Control label="操作类型"><select {...field('kind')}><option value="">全部</option>
          {Object.entries(auditKinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Control>
        <Control label="操作人"><select {...field('actor')}><option value="">全部</option>
          {members.map(m=><option key={m.id} value={m.id}>{display(members,m.id)}</option>)}</select></Control>
        <Control label="报价编号"><input {...field('number')} placeholder="输入编号" maxLength={120}/></Control>
        <Control label="操作起日"><input type="date" {...field('from')} max={draft.to || undefined}/></Control>
        <Control label="操作止日"><input type="date" {...field('to')} min={draft.from || undefined}/></Control>
        <button className="btn primary"><Search size={14}/>查询</button>
        <button type="button" className="text-btn" onClick={reset}>重置</button>
      </form>
      {search.batch && <div className="qo-batch">交接批次　{search.batch}<button className="text-btn" onClick={reset}>查看全部日志</button></div>}
      {errors(error)}
      <div className="qo-events">
        {data?.entries.map(e=><article key={e.id}>
          <span><CheckCircle2 size={15}/>{auditKinds[e.kind]}</span>
          <div>
            <b>{e.name} · {e.actor}</b>
            {e.record && <button className="text-btn" onClick={()=>openRecord(e.record)}>{e.number || '查看单据'}</button>}
            {e.batch && !search.batch && <button className="text-btn" onClick={()=>{edit({});apply({batch:e.batch});}}>查看本批次</button>}
            <p>{summary(e)}</p>
            {e.detail.note && <p>说明　{e.detail.note}</p>}
            {e.kind==='export' && <details><summary>导出列</summary>{e.detail.columns.join('、')}</details>}
          </div>
          <time>{e.time}</time>
        </article>)}
        {!error && !data?.entries.length && <div className="qo-placeholder"><History size={24}/>{data?'当前范围暂无操作记录':'读取日志中…'}</div>}
      </div>
      <p>从 1E-7E 起记录成功的流程调整、权限保存和明细导出。常规审批意见请在单据的流程动态中查看。</p>
    </div>
  </Dialog>;
}

export default function QuoteOperations({mode,search,...props}) {
  const query=useMemo(()=>{
    const {page,...filters}=search;
    return Object.fromEntries(new URLSearchParams(filters));
  },[search]);
  const Content=mode==='batch'?Handover:mode==='export'?ExportDialog:Audit;
  return createPortal(<Content query={query} {...props}/>,document.body);
}
