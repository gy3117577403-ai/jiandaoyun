import React,{useEffect,useState} from 'react';
import {api,Dialog,Issues,fmtDate} from './ui.jsx';
import {FieldTabs} from './OrderAutomation.jsx';
import {groups,jFields} from '../shared/order-rule.js';
import {materialLabels} from '../shared/materials.js';
import './order-ledger.css';

import {kitEvents,kitFields} from '../shared/kit.js';
const shipment={...kitEvents,shipHold:'发货申请占用',shipRelease:'发货退回释放',shipLock:'发货锁库',shipUnlock:'退回重核',shipPost:'确认实发',shipDelivered:'送达确认',shipProgress:'发货进度',shipCorrect:'实发补正'};
const actions={...shipment,stockHold:'入库预占',stockPost:'确认入库',stockBack:'退回释放',stockAmend:'入库改量',workshopSubmit:'工序完成',workshopBack:'检验返工',productionSubmit:'生产下单',designBack:'设计退回',designSubmit:'设计确认',submit:'提交',save:'暂存',back:'退回',withdraw:'撤回',terminate:'终止',reactivate:'激活',
  transfer:'转交',reassign:'调整办理人',backfill:'补录',reconcile:'重新核对'};
const ops={...shipment,stockHold:'入库预占',stockPost:'确认入库',stockBack:'退回释放',stockAmend:'入库改量',workshopSubmit:'工序完成',workshopBack:'检验返工',productionSubmit:'生产下单',designBack:'设计退回',designSubmit:'设计确认',create:'新增',change:'修改',restore:'恢复',suspend:'暂停',retire:'移除'};
const statuses={done:'已同步',same:'一致',failed:'已回滚'};
const labels={shipNo:'发货单号',receiptNo:'入库单号',planNo:'生产单号',groupScheduled:'同组累计下单量',materialStage:'物料计划',purchaseStage:'提前采购进度',powderStage:'非标塑粉进度',requestedDay:'申购日期',requirementDay:'需求日期',
  materialLines:'申购物料行数',materialSubmittedAt:'申报时间',purchaseHandledAt:'采购确认时间',powderHandledAt:'塑粉办理时间',drawingCompletion:'A1 钣金设计状态',sourceRev:'合同修订',confirmed:'计入完成数',sourceRow:'来源行',position:'行序',active:'是否生效',ordered:'原数量',canceled:'取消数量',needsDrawing:'需要图纸',
  deliveryAt:'合同交货时间',number:'合同编号',sourceQuote:'关联报价',buyer:'需方档案',supplier:'供方档案',owner:'业务经理',
  signed:'签订日期',registered:'登记时间',urgency:'常规 / 加急',description:'项目描述',qty:'订单数量',total:'合同金额',
  count:'明细行数',phase:'同步时流程状态',fulfillment:'履约状态',status:'台账状态'};
const state={active:'办理中',done:'流程完成',stopped:'已终止',draft:'草稿',regular:'常规',rush:'加急',yes:'是',no:'否'};
const show=v=>v==null||v===''?'—':typeof v==='boolean'?(v?'是':'否'):String(v);
const value=(k,v)=>['materialStage','purchaseStage','powderStage'].includes(k)?materialLabels[v]||show(v):k==='status'?(v==='active'?'有效':v==='suspended'?'已暂停':'—'):
  ['phase','urgency','needsDrawing'].includes(k)?state[v]||show(v):show(v);
const path=id=>'/order-sync/records/'+id;
const stamp=v=>v?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';

function Compare({before,after,group,history=false}){
  const rows=[];
  for(const [k,label] of Object.entries(labels)){
    if((before&&Object.hasOwn(before,k))||(after&&Object.hasOwn(after,k)))
      rows.push([label,value(k,before?.[k]),value(k,after?.[k])]);
  }
  if(after?.kit||before?.kit)for(const [key,label] of Object.entries(kitFields)){
    rows.push(['成套 · '+label,show(before?.kit?.[key]),show(after?.kit?.[key])]);
  }
  if(after?.shipping||before?.shipping){
    for(const [k,label] of [['reserved','待发占用'],['held','本仓锁定'],['quantity','实发'],['warehouse','本仓出库'],['delivered','送达']])
      rows.push(['本行'+label,show(before?.shipping?.[k]),show(after?.shipping?.[k])],
        ['同组'+label,show(before?.shipping?.group?.[k]),show(after?.shipping?.group?.[k])]);
  }
  if(after?.stock||before?.stock){
    for(const [key,caption] of [['quantity','已入库'],['reserved','申请预占'],['at','最近入库时间']]){
      rows.push(['本行'+caption,show(before?.stock?.[key]),show(after?.stock?.[key])],
        ['同组'+caption,show(before?.stock?.group?.[key]),show(after?.stock?.group?.[key])]);
    }
  }
  if(after?.j)for(const f of jFields){
    if(!group||group===f.group)rows.push([f.label,show(before?.j?.[f.id]),show(after.j[f.id])]);
  }
  return <table className="pilot-table j-compare"><thead><tr><th>字段</th><th>{history?'变更前':'首次入账'}</th>
    <th>{history?'变更后':'当前值'}</th></tr></thead><tbody>
    {rows.filter(([,a,b])=>!history||a!==b).map(([name,a,b])=>
      <tr key={name} className={a===b?'':'j-diff'}><td>{name}</td><td>{a}</td><td>{b}</td></tr>)}
  </tbody></table>;
}

function Trace({run,changes}){
  return <>
    <div className="j-row"><strong>{run.contract_no}</strong><span>规则 v{run.rule_ver} · {run.status==='failed'?'尝试写入修订':'合同修订'} {run.source_rev}</span>
      <span>{run.actor} · {actions[run.action]||run.action} · {stamp(run.stamp)}</span></div>
    <p className={'j-note '+(run.status==='failed'?'j-danger':'')}>{run.message}
      {run.status==='failed'&&' 此次操作未生效。排除故障后，请原办理人重试，管理员不能代交。'}</p>
    {changes.map((c,i)=><details key={c.entity} open={i===0}>
      <summary>{ops[c.action]} · {c.current.j?c.current.j.code+'　'+c.current.j.name:'订单主表'}</summary>
      <p className="j-key">{c.entity}</p>
      <Compare before={c.previous} after={c.current} history/>
    </details>)}
  </>;
}
function Runs({rows,open}){
  if(!rows.length)return <p className="j-note">没有符合条件的同步记录。</p>;
  return <div className="j-scroll"><table className="pilot-table j-table"><thead><tr>
    <th>执行时间</th><th>合同号</th><th>规则</th><th>办理人</th><th>操作</th><th>新增 / 更新 / 移除</th><th>结果</th><th/></tr></thead>
    <tbody>{rows.map(r=><tr key={r.id}>
      <td title={stamp(r.stamp)}>{fmtDate(r.stamp)}</td><td>{r.contract_no}</td><td>v{r.rule_ver}</td>
      <td>{r.actor}</td><td>{actions[r.action]||r.action}</td><td>{r.created} / {r.updated} / {r.removed}</td>
      <td className={r.status==='failed'?'j-danger':''}>{statuses[r.status]}</td>
      <td><button className="text-btn" onClick={()=>open(r.id)}>详情</button></td></tr>)}</tbody></table></div>;
}

function Contract({doc,submit,busy,open,selected}){
  const {header:h,lines,canSync,canImport}=doc;
  const [key,pick]=useState(selected||''), [group,setGroup]=useState(groups[0]),[history,setHistory]=useState(false);
  const line=lines.find(l=>l.id===key)||lines.find(l=>l.row===key)||lines[0];
  return <>
    <div className="j-row"><strong>{doc.number}</strong><span>A1 v{doc.sourceVersion} · 合同修订 {doc.rev}</span>
      <span>同步规则 v{doc.ruleVersion}{doc.enabled?'':' 未启用'}</span>
      {(canImport||canSync)&&<button className="btn j-right" disabled={busy} onClick={submit}>
        {busy?'正在核对…':canImport?'补录这份合同':'重新核对'}</button>}</div>
    {!h?<p className="j-note">{canImport?'已完成的旧版合同。可将当前快照单独补入台账，原合同和报价均不改动。':
      doc.legacy?'旧版合同沿用原明细。完成后可用已发布的规则补录。':doc.enabled?'尚未生成台账。请核对评审提交状态、同步时点和合同筛选条件。':'本单发起时未开启订单同步。'}</p>:
      <><div className="j-metrics">
        <span>{h.status==='active'?'有效订单':'已暂停 · 上次有效值'}<strong>{h.data.count} 行</strong></span>
        <span>原数量 / 取消<strong>{h.data.ordered} / {h.data.canceled}</strong></span>
        <span>净数量<strong>{h.data.qty}</strong></span>
        <span>含税金额（元）<strong>{h.data.total}</strong></span>
        <span>台账修订 {h.rev}<strong>{fmtDate(h.updated)}</strong></span></div>
        <details><summary>订单主表 · 首次入账与当前值</summary><p className="j-key">{h.id}　首次入账 {stamp(h.created)}</p>
          <Compare before={h.original} after={h.data}/></details>
      </>}
    <div className="j-tabs"><button aria-pressed={!history} onClick={()=>setHistory(false)}>订单行 <span>{lines.length}</span></button>
      <button aria-pressed={history} onClick={()=>setHistory(true)}>最近执行 <span>{doc.runs.length}</span></button></div>
    {history?<Runs rows={doc.runs} open={open}/>:line&&<>
      <div className="j-row"><select value={line.id} aria-label="选择订单行" onChange={e=>pick(e.target.value)}>
        {lines.map(l=><option key={l.id} value={l.id}>{l.active?'有效':h.status==='suspended'?'暂停':'已移除'} · {l.data.j.code}　{l.data.j.name}　{l.data.j.spec}</option>)}</select>
        <span>行修订 {line.rev}</span></div>
      <p className="j-key">订单行 {line.id}　来源行 {line.row}</p>
      <FieldTabs group={group} onChange={setGroup}/>
      <Compare before={line.original} after={line.data} group={group}/>
    </>}
  </>;
}

export default function OrderLedger({record,onClose,refresh,selected}){
  const [doc,load]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,fail]=useState('');
  const [run,open]=useState(null),[only,filter]=useState(false),[pages,setPages]=useState([]),[seq,update]=useState(0);
  const url=run?'/order-sync/runs/'+run:record?path(record):'/order-sync/runs?status='+(only?'failed':'all')+'&before='+(pages.at(-1)||'');
  useEffect(()=>{
    let valid=true;
    load(null);fail('');
    api(url).then(v=>{if(valid)load(v);}).catch(e=>{if(valid)fail(e.message);});
    return ()=>{valid=false;};
  },[url,seq]);
  async function submit(){
    if(!window.confirm((doc.canImport?'将当前已完成合同补录至订单台账':'按本单版本重新核对已保存的合同与台账')+'，确认继续？'))return;
    setBusy(true);fail('');setMessage('');
    try{
      const res=await api(path(record),'POST',{action:doc.canImport?'backfill':'reconcile',rev:doc.rev,
        ruleVersion:doc.ruleVersion,headerRev:doc.header?.rev||0});
      setMessage(res.message+'，新增 '+res.created+' 行，更新 '+res.updated+' 行，移除 '+res.removed+' 行。');
      refresh();update(n=>n+1);
    }catch(e){fail(e.message);}
    finally{setBusy(false);}
  }
  const back=()=>{open(null);load(null);};
  return <Dialog wide title={run?'同步详情 #'+run:record?'订单台账':'订单同步日志'} onClose={busy?undefined:onClose}
    footer={<>{run&&<button className="btn" onClick={back}>返回{record?'台账':'日志'}</button>}
      <button className="btn" disabled={busy} onClick={onClose}>关闭</button></>}>
    <div className="j-panel">
      {!record&&!run&&<div className="j-row"><label><input type="checkbox" checked={only} onChange={e=>{filter(e.target.checked);setPages([]);}}/>仅看失败</label>
        <span>按执行时间倒序 · 每页 50 条</span><button className="text-btn j-right" onClick={()=>{setPages([]);update(n=>n+1);}}>刷新</button></div>}
      {message&&!run&&<p role="status" className="j-note">{message}</p>}
      {error&&<><Issues items={[error]}/><button className="text-btn" onClick={()=>update(n=>n+1)}>重新读取</button></>}
      {!doc?!error&&<p role="status">正在读取…</p>:run?<Trace {...doc}/>:record?
        <Contract doc={doc} selected={selected} submit={submit} busy={busy} open={n=>{load(null);open(n);}}/>:
        <><Runs rows={doc.rows} open={n=>{load(null);open(n);}}/>
        <div className="j-row"><button className="btn mini" disabled={!pages.length} onClick={()=>setPages(pages.slice(0,-1))}>上一页</button>
          第 {pages.length+1} 页<button className="btn mini" disabled={!doc.more} onClick={()=>setPages([...pages,doc.rows.at(-1).id])}>下一页</button></div></>}
    </div>
  </Dialog>;
}
