import {batchLabel,WorkshopTotals} from './Workshop.jsx';
import React,{useEffect,useState} from 'react';
import {ClipboardList,PackageCheck,Plus,RefreshCw,Search} from 'lucide-react';
import {api,Issues} from './ui.jsx';
import './orders.css';

import {designStateText} from '../shared/design-confirm.js';
import {businessTime} from '../shared/participants.js';
import {materialLabels} from '../shared/materials.js';
const MaterialDesk=React.lazy(()=>import('./MaterialDesk.jsx'));
const DesignDesk=React.lazy(()=>import('./DesignDesk.jsx'));
const OrderLedger=React.lazy(()=>import('./OrderLedger.jsx'));
const syncLabels={active:'已入账',suspended:'已暂停',pending:'尚未入账',legacy:'旧版明细',off:'未启用'};
const states={draft:'草稿',active:'办理中',done:'流程完成',stopped:'已终止',stored:'已登记'};
const money=v=>v==null||v===''?'—':Number(v).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=v=>v?.slice(0,10)||'—';
const mine=row=>row.tasks.filter(t=>t.canAct);

export default function OrderDesk({boot,navigate,route,admin}){
  const [ledger,showLedger]=useState(null);
  const form=boot.forms.find(f=>f.id==='a1-contract');
  const detail=route.id==='lines';
  const designForm=boot.forms.find(f=>f.id==='sheet-design');
  const materials=route.id==='materials';
  const design=route.id==='design'&&!!designForm;
  const person=id=>boot.people.find(p=>p.id===id)?.name||'';
  const [rows,setRows]=useState([]), [rev,setRev]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[state,setState]=useState(''),[own,setOwn]=useState(false),[page,setPage]=useState(1);
  useEffect(()=>{
    let valid=true;
    setLoading(true);setError('');
    api('/orders').then(r=>{if(valid)setRows(r);}).catch(e=>{if(valid){setRows([]);setError(e.message);}}).finally(()=>{if(valid)setLoading(false);});
    return ()=>{valid=false;};
  },[rev]);
  useEffect(()=>{setPage(1);},[query,state,own,detail,rev]);
  const q=query.trim().toLowerCase();
  const list=rows.flatMap(c=>{
    if((state&&c.phase!==state)||(own&&!mine(c).length)) return [];
    const hit=(...fields)=>!q || fields.some(v=>v!=null && String(v).toLowerCase().includes(q));
    const header=hit(c.number,c.buyer,c.supplier,c.quote,...c.tasks.map(t=>t.label));
    const lines=c.lines.filter(l=>header||hit(l.code,l.job,l.name,l.spec,l.purchaseNo));
    return detail?lines.map(line=>({c,line})):(header||lines.length?[{c}]:[]);
  });
  const pages=Math.max(1,Math.ceil(list.length/25)),index=Math.min(page,pages);
  const tasks=rows.reduce((n,r)=>n+mine(r).length,0);
  const lineCount=rows.reduce((n,r)=>n+r.lines.length,0);
  const visible=list.slice((index-1)*25,index*25);
  const showPrice=list.some(({line,c})=>detail?line.price!=null||line.subtotal!=null:c.total!=null);
  const open=(c,t)=>navigate('record/'+c.id+(t?'/'+t.id:''));
  const clear=()=>{setQuery('');setState('');setOwn(false);};
  if(!form) return <main className="order-view"><h2>当前身份无权访问 A1 合同</h2></main>;
  return <main className="order-view">
    <div className="order-top">
      <div><h1>合同与订单</h1><p>A1 · 钣金外部订单</p></div>
      <div className="pilot-row">
        {boot.forms.some(f=>f.id==='kit-production'||f.id==='kit-shipping')&&<button className="btn" onClick={()=>navigate('kit')}>成套进度</button>}
        {boot.forms.some(f=>f.id==='sheet-shipping')&&<button className="btn" onClick={()=>navigate('shipping')}>订单发货</button>}
        {boot.forms.some(f=>f.id==='sheet-stock')&&<button className="btn" onClick={()=>navigate('stock')}>成品入库</button>}
        {boot.forms.some(f=>f.id==='sheet-production')&&<button className="btn" onClick={()=>navigate('production')}>生产计划</button>}
        {admin&&<button className="btn" onClick={()=>showLedger({})}>同步日志</button>}
        {admin&&<button className="btn" onClick={()=>navigate('flow/a1-contract')}>审批流程</button>}
        <button className="btn" disabled={loading} onClick={()=>setRev(n=>n+1)}><RefreshCw size={15}/>刷新</button>
        {!design&&!materials&&form.canStart&&<button className="btn primary" onClick={()=>navigate('fill/a1-contract')}><Plus size={16}/>登记合同</button>}
      </div>
    </div>
    <section className="order-grid">
      <div className="order-switch">
        <button aria-pressed={!detail&&!design&&!materials} onClick={()=>navigate('orders')}><ClipboardList size={17}/>合同登记 <b>{rows.length}</b></button>
        <button aria-pressed={detail} onClick={()=>{if(state&&!['active','done'].includes(state))setState('');navigate('orders/lines');}}><PackageCheck size={17}/>订单明细 <b>{lineCount}</b></button>
        {designForm&&<button aria-pressed={design} onClick={()=>navigate('orders/design')}>设计确认</button>}
        <button aria-pressed={materials} onClick={()=>navigate('orders/materials')}>物料申购</button>
      </div>
      {materials?<React.Suspense fallback={<div className="order-empty">正在读取物料申购…</div>}>
        <MaterialDesk {...{rows,navigate,admin,loading,error}}/>
      </React.Suspense>:design?<React.Suspense fallback={<div className="order-empty" role="status">正在读取设计任务…</div>}>
        <DesignDesk {...{boot,admin,navigate,rev}} form={designForm} refresh={()=>setRev(n=>n+1)}/>
      </React.Suspense>:<>
      <div className="order-filter pilot-bar">
        <label className="order-search"><Search size={16}/><input type="search" aria-label="搜索合同与订单" placeholder="合同号、客户、报价号、产品或采购编号" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="合同状态" value={state} onChange={e=>setState(e.target.value)}>
          <option value="">全部流程状态</option>
          {Object.entries(states).filter(([id])=>!detail||['active','done'].includes(id)).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <label><input type="checkbox" className="pilot-check" checked={own} onChange={e=>setOwn(e.target.checked)}/> 仅我的待办（{tasks}）</label>
        <button className="text-btn" onClick={clear}>重置</button>
      </div>
      <div className="order-info">{detail?'显示已入账的有效行及未补录的旧版评审明细。数量已扣除取消量。生产安排按组显示，同组多行请勿重复相加。流程完成不代表已发货。':'点击合同号查看原单，点击自己的待办可直接办理对应分支。'} 仅显示当前有权查看的数据。</div>
      {error&&<Issues items={[error]}/>}
      {loading?<div className="order-empty" role="status">正在读取合同…</div>:!list.length?
        <div className="order-empty">{query||own||state?'没有符合筛选条件的记录':detail?'暂无可见的已评审订货明细':'暂无可见合同'}</div>:
        <div className="order-scroll"><table className="pilot-table">
          <thead><tr><th>合同编号</th><th>需方</th>
          {detail?<><th>产品编码</th><th>名称 / 规格</th><th>项目号 / 采购编号</th><th className="money">订单数量</th>
            {showPrice&&<><th className="money">含税单价（元）</th><th className="money">小计（元）</th></>}<th>合同交货日</th><th>图纸</th></>:
            <><th>供方</th><th>报价编号</th><th>签订日期</th>{showPrice&&<th className="money">合同金额（元）</th>}</>}
            <th>设计进度</th><th>物料进度</th><th>生产安排</th>{detail&&<th>发货进度</th>}<th>流程状态</th><th>当前待办</th></tr></thead>
          <tbody>{visible.map(({c,line:l})=><tr key={c.id+(l?.id||'')}>
            <td><button className="text-btn" onClick={()=>open(c)}>{c.number||'查看合同'}</button>{boot.unified&&c.phase!=='draft'&&<small><button className="text-btn" onClick={()=>navigate('life/'+c.id)}>履约详情</button></small>}{admin&&<small><button className="text-btn" onClick={()=>showLedger({record:c.id,line:l?.id})}>查看台账</button> · {syncLabels[c.sync]}</small>}{c.urgency==='rush'&&<small className="pilot-urgent"> 加急</small>}</td>
            <td>{c.buyer||'—'}</td>
            {detail?<><td>{l.code||'—'}</td><td>{l.name||'—'}<small>{l.spec}</small></td><td>{l.job||'—'}<small>{l.purchaseNo}</small></td>
              <td className="money">{l.qty??'—'} {l.unit}</td>{showPrice&&<><td className="money">{money(l.price)}</td><td className="money">{money(l.subtotal)}</td></>}
              <td>{date(l.delivery)}</td><td>{l.drawing==='yes'?'需要':l.drawing==='no'?'无需':'—'}</td></>:
              <><td>{c.supplier||'—'}</td><td>{c.quote||'—'}</td><td>{date(c.signed)}</td>{showPrice&&<td className="money">{money(c.total)}</td>}</>}
            <td>{detail?<>{designStateText[l.design]||'—'}<small>{[person(l.designer),l.completed?date(businessTime(l.completed)):''].filter(Boolean).join(' · ')}</small></>:
              c.progress?<>{c.progress.total?c.progress.done+' / '+c.progress.total+' 行':'无待设计行'}<small>{[person(c.progress.owner),c.progress.due?.slice(0,10)].filter(Boolean).join(' · ')}</small></>:'—'}</td>
            <td>{c.supply?<><button className="text-btn" onClick={()=>navigate('orders/materials')}>{materialLabels[c.supply.stage]}</button>
              <small>{[c.supply.purchase&&'采购 · '+materialLabels[c.supply.purchase],c.supply.powder&&'塑粉 · '+materialLabels[c.supply.powder]].filter(Boolean).join(' / ')}</small></>:'—'}</td>
            <td>{detail?l.production?<><span>同组 {l.production.scheduled} / {l.production.capacity} · 余 {l.production.available}</span>
              <WorkshopTotals group={l.production.workshop} unit={l.unit}/>
              {l.production.workshop&&<div className="si-order">
                <strong>本行已入库 {l.stock?.quantity||'0'} {l.unit} · 预占 {l.stock?.reserved||'0'}</strong>
                <small>同组已入库 {l.stock?.group.quantity||'0'} {l.unit} · 预占 {l.stock?.group.reserved||'0'}</small>
                {l.stock?.at&&<small>最近入库 {l.stock.at.replace('T',' ')}</small>}
              </div>}
              <details className="pp-history"><summary>{l.production.batches.length} 批 · {l.productionAt?.replace('T',' ')}</summary>
                {l.production.batches.map(b=><div key={b.number}>{b.doc?<button className="text-btn" onClick={()=>navigate('record/'+b.doc)}>{b.number}</button>:b.number}
                  <small>{b.quantity} {l.unit} · {b.submitted.replace('T',' ')} · {batchLabel(b)}</small></div>)}
              </details></>:'—':c.productionBatches?c.productionBatches+' 批':'—'}</td>
            {detail&&<td>{l.shipping?<div className="si-order">
              <strong>本行实发 {l.shipping.quantity} / {l.qty} {l.unit}</strong>
              <small>待发占用 {l.shipping.reserved} · 本仓已锁 {l.shipping.held}</small>
              <small>本仓出库 {l.shipping.warehouse} · 送达或转收 {l.shipping.delivered}</small>
              <small>同组实发 {l.shipping.group.quantity} · 待发占用 {l.shipping.group.reserved}</small>
              {l.shipping.planDate&&<small>钣金计划发货 {l.shipping.planDate}</small>}
              {l.kit&&<>
                <strong>转成套 {l.kit.received} · 下单 {l.kit.planned}</strong>
                {!!l.kit.contracts?.length&&<small>{l.kit.contracts.join('、')} · {l.kit.products.join('、')}</small>}
                <small>装配 {l.kit.assembled} · 接线 {l.kit.wired} · 检验 {l.kit.inspected} · 包装 {l.kit.packed}</small>
                <small>成套入库 {l.kit.inbound} · 锁定 {l.kit.held} · 可用 {l.kit.available}</small>
                <strong>成套实发 {l.kit.posted} · 送达 {l.kit.delivered}</strong>
                {l.kit.planDate&&<small>成套计划发货 {l.kit.planDate}</small>}
              </>}
            </div>:'—'}</td>}
            <td><span className={'order-state '+c.phase}>{states[c.phase]||'—'}</span></td>
            <td>{c.tasks.length?c.tasks.map(t=>t.canAct?<button key={t.id} className="text-btn" onClick={()=>open(c,t)}>{t.returned?'退回 · ':''}{t.label} →</button>:<div key={t.id}>{t.label}</div>):'—'}</td>
          </tr>)}</tbody>
        </table></div>}
      <div className="order-pages"><span>共 {list.length} {detail?'行':'份合同'}</span>
        <button className="btn mini" disabled={index===1} onClick={()=>setPage(index-1)}>上一页</button>
        {index} / {pages}<button className="btn mini" disabled={index===pages} onClick={()=>setPage(index+1)}>下一页</button>
      </div>
      </>}
    </section>
    {admin&&ledger&&<React.Suspense fallback={null}><OrderLedger record={ledger.record} selected={ledger.line}
      onClose={()=>showLedger(null)} refresh={()=>setRev(n=>n+1)}/></React.Suspense>}
  </main>;
}
