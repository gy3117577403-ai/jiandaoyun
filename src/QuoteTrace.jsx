import React, { useMemo, useState, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowRight, CheckCheck, CheckCircle2, ChevronRight, Clock3, Flag,
  GitFork, History, PauseCircle, RefreshCw, Send, Undo2, UserRoundCheck, X } from 'lucide-react';
import { Dialog, fmtDate } from './ui.jsx';
import { activeNode } from '../shared/model.js';
import { reviewId } from '../shared/quote-control.js';
import { isReturn, traceModel } from '../shared/quote-trace.js';
import './quote-trace.css';

const date = at => at ? new Date(at).toLocaleString('zh-CN',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,
}) : '—';
function duration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '';
  const mins = Math.floor(ms/60000);
  if (mins < 1) return '不足 1 分钟';
  return (mins >= 1440 ? Math.floor(mins/1440)+' 天 ' : '') +
    (mins >= 60 ? Math.floor(mins/60)%24+' 小时 ' : '') + mins%60+' 分钟';
}
const staffing = h => ['转交','调整办理人','指定交接人'].includes(h.action);
const names = (ids,person) => ids?.map(person).join('、') || '无';
const traceLabel = h => h.action === '指定交接人' && h.route && !h.route.relay ? '取消交接' :
  h.action === '提交' && isReturn(h) ? '审核退回' : h.action;
export function TraceEvent({ h,person,compact = false }) {
  const route = h.route;
  const name = id => route?.names?.[id] || person(id);
  const Icon = isReturn(h) ? Undo2 : staffing(h) ? UserRoundCheck :
    h.action === '结束流程' ? PauseCircle : h.action === '保存' ? Clock3 : CheckCircle2;
  return <article className={'qt-event ' + (isReturn(h) ? 'returned' : staffing(h) ? 'staff' : '')}>
    <i><Icon size={14}/></i>
    <div>
      <strong>{name(h.actor)} · {traceLabel(h)}</strong>
      <div className="qt-path">{h.fromLabel}{h.from !== h.to && h.toLabel && <> → {h.toLabel}</>}</div>
      {h.decision && !(staffing(h) && route) && <p>{h.decision}</p>}
      {route?.kind === 'handover' && <p>交接人　{route.priorRelay ? name(route.priorRelay) : '未指定'} → {route.relay ? name(route.relay) : '无'}</p>}
      {route && staffing(h) && <p>办理人　{names(route.from,name)}
        {route.from.join() === route.to.join() ? '（保持原分配）' : ' → ' + names(route.to,name)}</p>}
      {!compact && !staffing(h) && route?.to.length > 0 && h.entered && <p>待办发给　{names(route.to,name)}</p>}
      {h.comment && <p>操作意见　{h.comment}</p>}
      {route?.note && <p>调整说明　{route.note}</p>}
      {!compact && route?.copyGroups ? route.copyGroups.map((c,i) =>
        <p key={i}>{c.label}　{names(c.users,name)}</p>) : h.copied?.length > 0 && <p>抄送　{names(h.copied,name)}</p>}
      {h.changes?.map(c => <p key={c.field}>{c.label}{c.amount || (c.number ? '' : '覆写')}　
        {c.from ?? (c.amount ? '—' : c.number ? '未取号' : '公式值')} → {c.to ?? '—'}</p>)}
      {h.print && <p>已请求打印</p>}
      <time dateTime={h.at} title={date(h.at)}>{compact ? fmtDate(h.at) : date(h.at)}
        {!compact && h.elapsed != null && ' · 停留 ' + duration(h.elapsed)}</time>
    </div>
  </article>;
}

function diagram(doc,model) {
  // Use the bound graph for configured edges. Dynamic back/withdraw/review routes
  // are additional edges and cannot turn a disabled source condition into a valid one.
  const edges = doc.schema.flow.edges.map(e => ({...e,used:0}));
  if (model.nodes.some(n => n.id === reviewId)) {
    const end = model.nodes.find(n => n.kind==='end')?.id;
    edges.push({from:'track',to:reviewId,extra:true,used:0},{from:reviewId,to:'track',extra:true,used:0},
      {from:reviewId,to:end,extra:true,used:0});
  }
  for (const item of model.paths) {
    const edge = edges.find(e=>e.from === item.from && e.to === item.to && !e.disabled);
    if (edge) edge.used++;
    else edges.push({from:item.from,to:item.to,extra:true,used:1});
  }
  const offset = new Map(model.nodes.map((n,i)=>[n.id,i]));
  const links = edges.filter(e=>offset.has(e.from) && offset.has(e.to));
  const branches = model.copies.map(node => {
    const edge = edges.find(e=>e.to === node.id);
    return {node,edge,row:offset.get(edge?.from)};
  });
  return {links,offset,branches};
}
const lineStyles = { future:'#b9c2d1',taken:'#168467',returned:'#c57820',off:'#c4636d' };
function FlowMap({doc,model,selected,select}) {
  const marker = useId().replace(/[^a-z0-9]/gi,'');
  const {links,offset,branches} = useMemo(()=>diagram(doc,model),[doc,model]);
  const gap=82, top=39, width=508, height=gap*model.nodes.length;
  const viewport = useRef(null);
  const activeRow = offset.get(doc.node);
  useLayoutEffect(()=>{
    const box = viewport.current;
    if (box && activeRow != null)
      box.scrollTop = top + activeRow * gap - box.clientHeight / 2;
  },[activeRow]);
  const mid = i=>top+gap*i;
  let lane = 0;
  function wire(d,type,key,label) {
    return <path key={key} d={d} stroke={lineStyles[type]} strokeWidth={type === 'taken' || type === 'returned' ? 2.2 : 1.5}
      markerEnd={'url(#'+marker+type+')'} strokeDasharray={type === 'off' ? '3 4' : type === 'future' ? '5 4' : undefined}
      fill="none"><title>{label}</title></path>;
  }
  return <div ref={viewport} className="qt-map" role="group" aria-label="报价运行流转图">
    <div style={{width,height,position:'relative',margin:'0 auto'}}>
      <svg width={width} height={height} aria-hidden="true">
        <defs>{Object.entries(lineStyles).map(([kind,color])=>
          <marker id={marker+kind} key={kind} markerWidth="6" markerHeight="6" refX="5.5" refY="3" orient="auto">
            <path fill={color} d="M 0 0 L 6 3 L 0 6 Z"/>
          </marker>)}</defs>
        {links.map((e,i)=>{
          const a=offset.get(e.from), b=offset.get(e.to), y1=mid(a), y2=mid(b);
          const type=e.disabled?'off':!e.used?'future':a>=b?'returned':'taken';
          const x = 72 - (lane%6)*10;
          let path;
          if (b===a+1) path='M 195 '+(y1+28)+' V '+(y2-29);
          else {
            const delta=(b>a?1:-1)*6;
            const start=y1+(lane%3-1)*11, end=y2+((lane+1)%3-1)*11;
            path='M 92 '+start+' H '+(x+6)+' Q '+x+' '+start+' '+x+' '+(start+delta)+
              ' V '+(end-delta)+' Q '+x+' '+end+' '+(x+6)+' '+end+' H 91';
            lane++;
          }
          return wire(path,type,i,model.nodes[a].label+' → '+model.nodes[b].label+
            (e.disabled?' · 条件失效':e.used?' · 已流转 '+e.used+' 次':' · 未经过'));
        })}
        {branches.map(({node,row})=>row!=null && wire('M 297 '+mid(row)+' H 332',
          model.deliveries.has(node.id)?'taken':'future',node.id,node.label))}
      </svg>
      {model.nodes.map((n,i)=>{
        const current=n.id===doc.node;
        const visits=model.visits.get(n.id) || [];
        const last=visits.at(-1), stop=current && doc.phase==='stopped';
        const done=n.kind==='end' && doc.phase==='done' && current;
        const pending=current && !stop && !done;
        const returned=last?.exit?.returned;
        const kind=stop?'off':pending?'current':returned?'return':visits.length?'past':'future';
        const label=stop?'已终止':done?'已完成':pending?(doc.routing.returned?'退回待修改':doc.phase==='draft'?'草稿':'办理中'):
          returned?'已退回':visits.length?'已办理':n.id===reviewId?'按条件进入':'未经过';
        const Icon=stop?PauseCircle:pending?Clock3:returned?Undo2:n.kind==='end'?Flag:visits.length?CheckCircle2:Clock3;
        return <button key={n.id} className={'qt-node '+kind} style={{top:mid(i)-28}}
          aria-pressed={selected===n.id} onClick={()=>select(n.id)}>
          <Icon size={17}/><span><b>{n.label}</b><small>{label}{visits.length>1?' · 第 '+visits.length+' 次':''}</small></span>
          <ChevronRight size={15}/>
        </button>;
      })}
      {branches.map(({node,row})=>row!=null && <button key={node.id}
        className={'qt-node cc ' + (model.deliveries.has(node.id)?'past':'future')} style={{top:mid(row)-28}}
        aria-pressed={selected===node.id} onClick={()=>select(node.id)}>
        <Send size={15}/><span><b>{node.label}</b><small>{model.deliveries.has(node.id)?
          '已抄送 '+model.deliveries.get(node.id).length+' 次':'无抄送记录'}</small></span>
      </button>)}
    </div>
  </div>;
}

function TraceDialog({doc,person,onClose,initial}) {
  const [selected,select] = useState(initial === 'map' ? doc.node : ''),
    [filter,setFilter] = useState('all');
  const model = useMemo(()=>traceModel(doc),[doc]);
  const node = activeNode(doc.schema,selected);
  const visits = model.visits.get(selected) || [];
  const filtered = model.events.filter(h => {
    if (selected && !(h.from===selected || (h.moved && h.to===selected) || h.route?.copyNodes?.includes(selected))) return false;
    if (filter==='back') return h.returned;
    if (filter==='staff') return staffing(h) || ['结束流程','激活流程'].includes(h.action);
    if (filter==='cc') return !!h.copied?.length;
    return true;
  });
  const broken = doc.schema.flow.edges.filter(e=>e.disabled && e.issue);
  const changeNode = id => {select(selected===id?'':id); setFilter('all');};
  return createPortal(<Dialog title="流转图与流程动态" wide onClose={onClose}>
    <div className="qt-topline">
      <span>{doc.values.quoteNo || '报价管理'}　·　表单 v{doc.version}</span>
      <span>退回 {model.events.filter(h=>h.returned).length} 次　·　人员调整 {model.events.filter(staffing).length} 次</span>
    </div>
    <div className="qt-layout">
      <section className="qt-graph">
        <div className="qt-legend">
          <span>已流转</span><span>办理中</span><span>退回</span><span>未经过</span><span>失效连线</span>
        </div>
        <FlowMap doc={doc} model={model} selected={selected} select={changeNode}/>
        {broken.map(e=><div className="qt-disabled" key={e.id}><AlertTriangle size={14}/>
          <span>{activeNode(doc.schema,e.from)?.label} → {activeNode(doc.schema,e.to)?.label}　{e.issue}</span>
        </div>)}
      </section>
      <section className="qt-details">
        <div className="qt-controls">
          <div><strong>{node?.label || '全部流程动态'}</strong>
            {selected && <button className="text-btn" onClick={()=>changeNode('')}><X size={13}/> 查看全部</button>}</div>
          {node && node.kind!=='cc' && <small>已到达 {visits.length} 次
            {selected===doc.node && doc.routing.current.length>0 && ' · 当前办理人 '+names(doc.routing.current,person)}</small>}
          {node?.kind==='cc' && <small>抄送供知悉，不产生审批待办</small>}
          <div className="qt-filters">
            {Object.entries({all:'全部',back:'退回 / 撤回',staff:'调整',cc:'抄送'}).map(([key,title])=>
              <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{title}</button>)}
          </div>
        </div>
        <div key={selected+filter} className="qt-events">
          {[...filtered].reverse().map(h=><TraceEvent h={h} person={person} key={h.index}/>)}
          {!filtered.length && <div className="qt-nothing">此范围暂无办理记录</div>}
        </div>
      </section>
    </div>
  </Dialog>,document.body);
}

export default function QuoteTrace({doc,person,refresh,busy}) {
  const [open,setOpen]=useState('');
  const r=doc.routing;
  const label=activeNode(doc.schema,doc.node)?.label;
  const issues=r.issues || [];
  const tools = doc.canReassign || doc.canHandover || doc.canReactivate || doc.canTerminate ||
    doc.canWithdraw || doc.backTargets?.length || (doc.canAct && doc.permissionNode?.actions?.transfer);
  const status=doc.phase==='done'?'已完成':doc.phase==='stopped'?'已终止':r.returned?'退回待修改':
    doc.phase==='draft'?'草稿':doc.phase==='active'?'进行中':'';
  return <section className="qt-overview" aria-label="报价流程状态">
    <div className="qt-line">
      <div className="qt-state">
        <i>{doc.phase==='done'?<CheckCheck size={20}/>:<GitFork size={18}/>}</i>
        <div><strong>{label || '报价流程'}{status && ' · '+status}</strong>
          <p>{r.current?.length > 0 && <>办理人　{names(r.current,person)}{r.current.length>1?'（任一人办理）':''}</>}
            {r.arrived && <>　到达 {fmtDate(r.arrived)}</>}{doc.deadline && <>　截止 {fmtDate(doc.deadline)}</>}
          </p>
        </div>
      </div>
      <div className="qt-actions">
        <button type="button" className="btn mini" aria-label="刷新流程状态" disabled={busy} onClick={refresh}><RefreshCw size={14}/></button>
        {r.canTrace && <>
          <button className="btn mini" onClick={()=>setOpen('history')}><History size={14}/> 流程动态</button>
          <button className="btn mini" onClick={()=>setOpen('map')}><GitFork size={14}/> 流转图</button>
        </>}
        {!!tools && <button className="btn mini" onClick={()=>document.getElementById('record-commands')?.scrollIntoView({block:'center'})}>流程操作 <ArrowRight size={14}/></button>}
      </div>
    </div>
    {r.relay && <p className="qt-relay">交接人　{r.relay.prior ? person(r.relay.prior) : '未指定'}　·　适用于 {r.relay.nodes.join('、')}</p>}
    {issues.length>0 && <div role="status" className="qt-fault">
      <AlertTriangle size={17}/><div><b>人员异常</b>　{issues.join('、')}
        <p>{doc.canReassign ? '可通过流程操作调整当前办理人，或恢复原人员授权。' :
          doc.canReactivate && r.eligible ? '激活时请指定有效办理人。' :
            '请联系管理员核对该岗位和办理权限，系统不会自动跳过审批。'}</p></div>
    </div>}
    {open && <TraceDialog doc={doc} person={person} initial={open} onClose={()=>setOpen('')}/>}
  </section>;
}
