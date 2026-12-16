import React,{useEffect,useRef,useState} from 'react';
import {Archive,RefreshCw,Plus,Search} from 'lucide-react';
import {businessTime} from '../shared/participants.js';
import {cutCodes} from '../shared/assembly.js';
import {CabinetSelection} from './AssemblyPanel.jsx';
import {STOCK,stockStatus} from '../shared/stock.js';
import {uid} from '../shared/model.js';
import {api,Dialog,Issues} from './ui.jsx';
import './orders.css';
import './production.css';
import './stock.css';

const date=value=>(value?.endsWith('Z')?businessTime(value):value)?.replace('T',' ');
const unique=(rows,key)=>[...new Map(rows.map(r=>[r[key],r])).values()];
const headers={
  units:['柜码 / 产品','内部订单','包装批次','入库单 / 实收时间','库存状态','C3 转序单','锁定时间 / 经办人','扣库时间 / 收货人'],
  ready:['订单号 / 需方','产品编码 / 规格','包装批次','批次可用 / 已包装','编码可用 / 订货','本行上限','操作'],
  balance:['订单号 / 需方','产品编码','名称 / 规格','订货量','入库预占','累计入库','已出库','已锁定','可用 / 在库','相关批次'],
  records:['入库单 / 订单','客户 / 申请人','包装批次 / 产品编码','数量','入库或申请时间','状态','操作'],
  ledger:['入库单 / 订单','产品编码','名称 / 规格','包装批次','实收','确认人','入库时间']
};
function Adjust({doc,close,success}){
  const [lines,set]=useState(doc.lines),[error,fail]=useState(''),[busy,lock]=useState(false);
  const request=useRef(null);
  async function commit(){
    if(busy)return;
    lock(true);fail('');
    const token=request.current||uid('amend');request.current=token;
    try{
      await api('/records/'+doc.id,'PATCH',{requestId:token,rev:doc.rev,stockAmend:true,action:'save',
        values:{receiptItems:lines.map(l=>({_row:l.key,quantity:l.quantity,...(l.available&&{unitCodes:l.unitCodes})}))}});
      success();
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  return <Dialog title={doc.internal?'修改申请柜码':'修改申请数量'} wide onClose={()=>!busy&&close()} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={busy} onClick={commit}>核对并重新预占</button>
  </>}>
    <div className="pp-settings">
      <strong>{doc.number}　{doc.orderNo}</strong>
      <p>{doc.internal?'重新勾选本批柜码，数量自动更新。':'仅可修改未确认的数量。'}保存时重新校验批次和编码余量，仓库已打开的单据需要重新核对。</p>
      <div className="pp-scroller"><table className="pp-lines">
        <thead><tr><th>包装批次</th><th>产品编码</th><th>原申请数量</th><th>新申请数量</th></tr></thead>
        <tbody>{lines.map((l,i)=><tr key={l.key}><td>{l.planNumber}</td><td>{l.product}</td><td>{doc.lines[i].quantity} {l.unitName}</td>
          <td>{l.available?<CabinetSelection codes={l.available} selected={cutCodes(l.unitCodes)} disabled={busy}
            onChange={codes=>{request.current=null;set(lines.map((x,j)=>i===j?
              {...x,quantity:String(codes.length),unitCodes:codes.join('\n')}:x))}}/>:<input aria-label={'第 '+(i+1)+' 行新申请数量'} type="number" min="0" step="any" value={l.quantity} disabled={busy}
            onChange={e=>{request.current=null;set(lines.map((x,j)=>i===j?{...x,quantity:e.target.value}:x))}}/>}</td>
        </tr>)}</tbody>
      </table></div>
      <Issues items={error?[error]:[]}/>
    </div>
  </Dialog>;
}
export default function StockDesk({navigate,route,admin,notify,boot}){
  const [data,set]=useState(null),[revision,reload]=useState(0),[problem,fail]=useState(''),[busy,lock]=useState(false);
  const [query,search]=useState(''),[state,filter]=useState(''),[page,turn]=useState(1),[amend,edit]=useState(null);
  const person=id=>boot.people.find(p=>p.id===id)?.name||id||'—';
  useEffect(()=>{
    let active=true;lock(true);fail('');
    api('/stock').then(result=>{if(active)set(result)}).catch(e=>{if(active){fail(e.message);set(null)}})
      .finally(()=>{if(active)lock(false)});
    return ()=>{active=false};
  },[revision]);
  const refresh=()=>reload(n=>n+1);
  const [scope,changeScope]=useState('');
  const records=data?.records||[],items=data?.items||[],inventory=unique(items,'line');
  const tabs=[
    ...(data?.browse?[['ready','待入库',items.filter(r=>Number(r.available)>0)]]:[]),
    ['records','入库单',records],['mine','我的待办',records.filter(r=>r.mine)],
    ...(data?.browse?[['balance','库存余额',inventory],['ledger','入库流水',data.ledger],...(data.internal?[['units','内部柜码',data.units]]:[])]:[])
  ];
  const [key,title,all]=tabs.find(t=>t[0]===route.id)||tabs[0];
  const isRecord=key==='records'||key==='mine',q=query.trim().toLowerCase();
  const rows=all.filter(r=>{
    if(key!=='units'&&scope&&!!r.internal!==(scope==='internal'))return false;
    if(isRecord&&state&&r.status!==state)return false;
    const batches=key==='balance'?items.filter(o=>o.line===r.line).map(o=>o.plan):[];
    return !q||[r.number,r.orderNo,r.customer,r.product,r.name,r.spec,r.plan,r.state,r.receipt,r.pendingNo,r.transfer,r.code,...(r.unitCodes||[]),...batches,
      ...(r.lines||[]).flatMap(l=>[l.planNumber,l.product,l.productName,l.specification,l.unitCodes,l.requestedCodes])].some(t=>t?.toLowerCase().includes(q));
  });
  const pages=Math.max(1,Math.ceil(rows.length/25)),current=Math.min(page,pages);
  const create=id=>navigate('fill/'+STOCK+(id?'/'+id:''));
  const open=r=>navigate('record/'+(r.doc||r.id)+(r.mine&&r.task?'/'+r.task:''));
  const link=r=><button className="text-btn" onClick={()=>open(r)}>{r.number||'查看入库单'}</button>;
  const tag=r=>r.internal?'内部 · '+r.orderNo:r.orderNo;
  const order=r=><td>{tag(r)}<small>{r.customer}</small></td>;
  const empty=key==='units'?'暂无包装完工的内部柜码':key==='ready'?'暂无可入库的已包装批次':key==='mine'?'当前没有入库待办':key==='ledger'?'暂无已确认的入库流水':key==='balance'?'暂无可核对的库存':'暂无入库单';
  return <main className="order-view pp-desk si-desk">
    <div className="order-top"><div><h1>成品入库与库存</h1><p>{data?.internal?'内部与外部库存分开核算':'外部钣金订单'} · 申请预占，退回释放，确认按实收记账</p></div>
      <div className="pilot-row">
        {boot.forms.some(f=>f.id==='sheet-shipping')&&<button className="btn" onClick={()=>navigate('shipping/ledger')}>实发流水</button>}
        {admin&&<><button className="btn" onClick={()=>navigate('design/'+STOCK)}>表单设计</button>
          <button className="btn" onClick={()=>navigate('flow/'+STOCK)}>入库流程</button></>}
        <button className="btn" onClick={refresh} disabled={busy}><RefreshCw size={15}/>刷新</button>
        {data?.create&&<button className="btn primary" onClick={()=>create()}><Plus size={16}/>新建入库申请</button>}
      </div>
    </div>
    <section className="order-grid">
      <div className="order-switch">{tabs.map(([id,label,list])=><button key={id} aria-pressed={id===key}
        onClick={()=>{turn(1);search('');filter('');changeScope('');navigate('stock/'+id)}}>{label} <b>{list.length}</b></button>)}</div>
      <div className="order-filter pilot-bar">
        <label className="order-search"><Search size={16}/>
          <input aria-label="搜索入库" type="search" value={query} placeholder={key==='units'?'柜码、批次、入库单或转序单':'单号、批次、产品编码或规格'} onChange={e=>{search(e.target.value);turn(1)}}/>
        </label>
        {data?.internal&&key!=='units'&&<select aria-label="库存归属" value={scope} onChange={e=>{changeScope(e.target.value);turn(1)}}>
          <option value="">全部订单</option><option value="internal">内部订单</option><option value="external">外部订单</option></select>}
        {isRecord&&<select aria-label="入库状态" value={state} onChange={e=>{filter(e.target.value);turn(1)}}>
          <option value="">全部状态</option>{Object.entries(stockStatus).map(([id,t])=><option key={id} value={id}>{t}</option>)}</select>}
        <span>{key==='units'?'每柜一行。申请 C3 锁定库存，重送保持锁定，成套收货时扣库。':key==='ready'&&data?.internal?'内部单按包装柜码申请，外部单按编码分配批次余量。':key==='ready'?'同批不同编码共享包装余量，各行上限不能相加。':key==='balance'?'在库 = 实收入库 − 本仓出库，可用再扣锁定量。外协直发不扣本仓。':
          key==='ledger'?'仅显示正式确认的入库明细。':'打开单号可查看岗位授权的明细与流转历史。'}</span>
      </div>
      <Issues items={problem?[problem]:[]}/>
      {!data&&busy?<p className="order-empty">正在核对库存…</p>:!rows.length?<div className="order-empty">
        <Archive size={28}/><h3>{q||state?'没有符合筛选条件的记录':empty}</h3>
        {key==='ready'&&!q&&<p>包装正式提交后才可选单，已预占或已入库的数量会从余量中扣除。</p>}
      </div>:<div className="order-scroll"><table className="pilot-table">
        <thead><tr>{headers[isRecord?'records':key].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice((current-1)*25,current*25).map((r,i)=>{
          if(key==='units')return <tr key={r.code}><td><strong>{r.code}</strong><small>{r.product}</small></td>
            <td>{r.orderNo}</td><td>{r.plan}</td><td>{r.receipt||r.pendingNo||'—'}<small>{date(r.receivedAt)}</small></td>
            <td><span className={'order-state '+(r.outAt?'done':r.lockedAt?'a2-tag':'active')}>{r.state}</span></td>
            <td>{r.transfer||'—'}</td><td>{date(r.lockedAt)||'—'}{r.lockBy&&<small>{person(r.lockBy)}</small>}</td>
            <td>{date(r.outAt)||'—'}{r.outBy&&<small>{person(r.outBy)}</small>}</td></tr>;
          if(key==='ready')return <tr key={r.key}>{order(r)}<td>{r.product}<small>{r.name} · {r.spec}</small></td>
            <td>{r.plan}<small>{r.internal?r.unitCodes.join('、'):r.codes.length+' 个关联编码'}</small></td><td>{r.left} / {r.packed}</td><td>{r.byLine} / {r.ordered}</td>
            <td><strong>{r.available} {r.unit}</strong></td><td>{data.create?<button className="text-btn" aria-label={'申请入库 '+r.plan+' '+r.product} onClick={()=>create(r.key)}>申请入库 →</button>:'仅查看'}</td></tr>;
          if(key==='balance')return <tr key={r.line}>{order(r)}<td>{r.product}</td><td>{r.name}<small>{r.spec}</small></td>
            <td>{r.ordered} {r.unit}</td><td>{r.lineHeld}</td><td>{r.inbound}</td><td>{r.outbound}</td><td>{r.locked}</td><td><strong>{r.free} / {r.inStock} {r.unit}</strong></td>
            <td>{items.filter(v=>v.line===r.line).map(x=><div key={x.batch}>{x.plan} · 本行可用 {x.lotFree} · 锁 {x.lotHeld} · 出 {x.lotOut}</div>)}</td></tr>;
          if(key==='ledger')return <tr key={r.doc+'-'+i}><td>{link(r)}<small>{tag(r)}</small></td>
            <td>{r.product}</td><td>{r.name}<small>{r.spec}</small></td><td>{r.plan}</td><td><strong>+{r.quantity} {r.unit}</strong></td>
            <td>{person(r.receiver)}</td><td>{date(r.at)}</td></tr>;
          return <tr key={r.id}><td>{link(r)}<small>{tag(r)}</small></td><td>{r.customer}<small>{person(r.applicant)}</small></td>
            <td>{r.lines?.map(l=><div key={l.key}>{l.planNumber} · {l.product}{l.unitCodes&&<small>{cutCodes(l.unitCodes).join('、')}</small>}</div>)}</td>
            <td>{r.lines?.map(l=><div key={l.key}>{l.quantity} {l.unitName}</div>)}</td><td>{date(r.at)}</td>
            <td><span className={'order-state '+(r.status==='posted'?'done':r.status==='pending'?'active':'')}>{stockStatus[r.status]}</span></td>
            <td>{r.mine?<button className="text-btn" onClick={()=>open(r)}>{r.status==='pending'?'办理入库 →':r.status==='returned'?'退回重提 →':'继续填写 →'}</button>:
              r.amend?<button className="text-btn" onClick={()=>edit(r)}>{r.internal?'修改申请柜码':'修改申请数量'}</button>:<button className="text-btn" onClick={()=>open(r)}>查看明细</button>}</td></tr>;
        })}</tbody>
      </table></div>}
      <div className="order-pages"><span>{title} · {rows.length} 条</span>
        <button className="btn mini" disabled={current===1} onClick={()=>turn(current-1)}>上一页</button>{current} / {pages}
        <button className="btn mini" disabled={current===pages} onClick={()=>turn(current+1)}>下一页</button></div>
    </section>
    {amend&&<Adjust doc={amend} close={()=>edit(null)} success={()=>{edit(null);refresh();notify('已按新数量重新预占，仓库需重新核对')}}/>}
  </main>;
}
