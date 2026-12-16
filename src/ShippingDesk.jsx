import React,{useEffect,useState} from 'react';
import {Truck,RefreshCw,Plus,Search} from 'lucide-react';
import {SHIP,routeNames,shipmentStages} from '../shared/shipping.js';
import {api,Issues} from './ui.jsx';
import './orders.css';
import './production.css';
import './stock.css';

const headers={
  ready:['订单号 / 需方','产品编码','名称 / 规格','订货量','已实发','待发占用','本仓可用','可申请','操作'],
  records:['发货单 / 订单','客户 / 申请人','发货方式','产品编码 · 数量','要求到货时间','状态','当前任务','操作'],
  ledger:['发货单 / 订单','客户','发货方式','产品编码','批次','实发','本仓扣减','确认人','记账时间']
};
const hints={
  ready:'可申请量 = 订货量 − 已实发 − 待发占用。可提前申请，本仓出库前须锁库。',
  records:'点击发货单号查看明细与办理记录。',
  mine:'按分配给你的岗位和任务显示。同一张单可由多个岗位并行办理。',
  ledger:'每行对应一个产品和批次。外协直发计入实发，本仓扣减为零。'
};
const empty={ready:'暂无可申请的订单行',records:'暂无发货单',mine:'当前没有发货待办',ledger:'暂无已确认的实发流水'};
const date=v=>v?.replace('T',' ')||'—';
function match(r,q){
  if(!q)return true;
  const source=r.fields||{};
  return [r.orderNo,r.customer,r.number,r.product,r.batch,r.vehicle,r.carrier,
    r.header?.orderNo,r.header?.customer,source.productCode,source.name,source.spec,
    ...(r.lines||[]).flatMap(l=>[l.productCode,l.name,l.spec,l.batchNumber])].some(v=>String(v||'').toLowerCase().includes(q));
}
export default function ShippingDesk({boot,route,navigate,admin}){
  const [data,setData]=useState(null),[revision,reload]=useState(0),[error,fail]=useState(''),[busy,setBusy]=useState(true);
  const [query,search]=useState(''),[status,filter]=useState(''),[way,choose]=useState(''),[page,turn]=useState(1);
  useEffect(()=>{
    let live=true;setBusy(true);fail('');
    api('/shipping').then(r=>{if(live)setData(r)}).catch(e=>{if(live){fail(e.message);setData(null)}})
      .finally(()=>{if(live)setBusy(false)});
    return ()=>{live=false};
  },[revision]);
  const records=data?.records||[],mine=records.filter(r=>r.task);
  const tabs=[...(data?.create?[['ready','可申请',data.options]]:[]),
    ['records','发货单',records],['mine','我的待办',mine],['ledger','实发流水',data?.ledger||[]]];
  const [key,title,all]=tabs.find(t=>t[0]===route.id)||(!data?.create&&mine.length?tabs.find(t=>t[0]==='mine'):tabs[0]);
  const isRecord=key==='records'||key==='mine',q=query.trim().toLowerCase();
  const rows=all.filter(r=>(!isRecord||!status||r.status===status)&&(key==='ready'||!way||r.route===way)&&match(r,q));
  const pages=Math.max(1,Math.ceil(rows.length/25)),current=Math.min(page,pages);
  const open=r=>navigate('record/'+r.id+(r.task?'/'+r.task:''));
  const create=k=>navigate('fill/'+SHIP+(k?'/'+k:''));
  const person=id=>boot.people.find(p=>p.id===id)?.name||id||'—';
  const number=r=><td><button className="text-btn" onClick={()=>open(r)}>{r.number||'查看草稿'}</button><small>{r.orderNo}</small></td>;
  const change=id=>{search('');filter('');choose('');turn(1);navigate('shipping/'+id)};
  return <main className="order-view pp-desk si-desk">
    <div className="order-top">
      <div><h1>发货与出库</h1><p>钣金外部订单 · 分批发货、库存锁定与回单跟踪</p></div>
      <div className="pilot-row">
        {boot.forms.some(f=>f.id==='sheet-stock')&&<button className="btn" onClick={()=>navigate('stock/balance')}>查看库存</button>}
        {admin&&<><button className="btn" onClick={()=>navigate('design/'+SHIP)}>表单设计</button>
          <button className="btn" onClick={()=>navigate('flow/'+SHIP)}>发货流程</button></>}
        <button className="btn" onClick={()=>reload(n=>n+1)} disabled={busy}><RefreshCw size={15}/>刷新</button>
        {data?.create&&<button className="btn primary" onClick={()=>create()}><Plus size={16}/>新建发货申请</button>}
      </div>
    </div>
    <section className="order-grid">
      <div className="order-switch">{tabs.map(([id,label,list])=><button key={id} aria-pressed={key===id}
        onClick={()=>change(id)}>{label} <b>{list.length}</b></button>)}</div>
      <div className="order-filter pilot-bar">
        <label className="order-search"><Search size={16}/><input aria-label="搜索发货" type="search" placeholder="单号、客户、产品编码或批次"
          value={query} onChange={e=>{search(e.target.value);turn(1)}}/></label>
        {isRecord&&<select aria-label="发货状态" value={status} onChange={e=>{filter(e.target.value);turn(1)}}>
          <option value="">全部状态</option>{Object.entries(shipmentStages).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select>}
        {key!=='ready'&&<select aria-label="发货方式" value={way} onChange={e=>{choose(e.target.value);turn(1)}}>
          <option value="">全部方式</option>{Object.entries(routeNames).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select>}
        <span>{hints[key]}</span>
      </div>
      <Issues items={error?[error]:[]}/>
      {!data&&busy?<p className="order-empty">正在核对发货进度…</p>:!rows.length?<div className="order-empty">
        <Truck size={30}/><h3>{q||status||way?'没有符合筛选条件的记录':empty[key]}</h3>
        {key==='ready'&&!q&&<p>订单生效且有剩余可申请数量时，产品编码会出现在这里。</p>}
      </div>:<div className="order-scroll"><table className="pilot-table">
        <thead><tr>{headers[isRecord?'records':key].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice((current-1)*25,current*25).map((r,i)=>{
          if(key==='ready'){
            const f=r.fields;
            return <tr key={r.key}><td>{r.header.orderNo}<small>{r.header.customer}</small></td><td>{f.productCode}</td>
              <td>{f.name}<small>{f.cabinet} · {f.spec}</small></td><td>{f.ordered} {f.unit}</td><td>{f.sent}</td>
              <td>{r.reserved}</td><td>{r.onHand}</td><td><strong>{r.available} {f.unit}</strong></td>
              <td><button className="text-btn" aria-label={'申请发货 '+f.productCode} onClick={()=>create(r.key)}>申请发货 →</button></td></tr>;
          }
          if(key==='ledger')return <tr key={r.id+'-'+i}>{number(r)}<td>{r.customer}</td><td>{routeNames[r.route]||'—'}</td>
            <td>{r.product}</td><td>{r.batch}</td><td><strong>{r.quantity} {r.unit}</strong></td><td>{r.warehouse?r.quantity:'0'}</td>
            <td>{person(r.actor)}</td><td>{date(r.stamp)}</td></tr>;
          const task=r.tasks.find(t=>t.mine);
          return <tr key={r.id}>{number(r)}<td>{r.customer}<small>{person(r.applicant)}</small></td>
            <td>{routeNames[r.route]||'—'}<small>{r.vehicle||r.carrier}</small></td>
            <td>{r.lines.map((l,j)=><div key={j}>{l.productCode} · {l.quantity} {l.unit}</div>)}</td>
            <td>{date(r.requestedAt)}</td>
            <td><span className={'order-state '+(r.status==='done'?'done':r.status==='returned'?'':'active')}>{shipmentStages[r.status]}</span>
              {r.locked&&<small>库存已锁定</small>}{r.posted&&<small>{r.route==='direct'?'直发已记账':'本仓已扣库'}</small>}</td>
            <td>{r.tasks.map(t=><div key={t.id}>{t.label}</div>)}{!r.tasks.length&&'—'}</td>
            <td><button className="text-btn" onClick={()=>open(r)}>{r.task?'办理'+(task?.label||'发货')+' →':'查看明细'}</button></td></tr>;
        })}</tbody>
      </table></div>}
      <div className="order-pages"><span>{title} · {rows.length} 条</span>
        <button className="btn mini" disabled={current===1} onClick={()=>turn(current-1)}>上一页</button>{current} / {pages}
        <button className="btn mini" disabled={current===pages} onClick={()=>turn(current+1)}>下一页</button></div>
    </section>
  </main>;
}
