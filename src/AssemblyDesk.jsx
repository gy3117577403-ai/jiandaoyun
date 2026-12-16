import React,{useState,useEffect} from 'react';
import {RefreshCw,Search,Plus,ClipboardList,ArrowRight} from 'lucide-react';
import {api,Issues} from './ui.jsx';
import {A2,INTERNAL,C3,names,assemblyForms,createLabels,unitStateLabels} from '../shared/assembly.js';
import {kitStates,kitForms,KIT_PLAN} from '../shared/kit.js';
import {businessTime} from '../shared/participants.js';
import './orders.css';
import './production.css';
import './stock.css';
import './kit.css';
import './assembly.css';

const sheetStates={sheetDesign:'待钣金设计',sheetPlanning:'待排产',sheetWorking:'车间生产中',sheetPacked:'包装待入库',sheetReceiving:'待仓库实收'};
const states={...sheetStates,locked:'转序锁定',issued:'已转收',...unitStateLabels,...kitStates,ready:'待转序',waiting:'已收待设计'};
const cols={
  records:['单号 / 表单','需方 / 成套合同','产品编码 / 柜码','当前待办','状态','更新时间','操作'],
  lines:['成套合同 / 需方','产品编码 / 名称','柜型 / 规格','技术负责人 / 设计','内部下单','已转收','投产 / 包装','入库 / 可发','实发 / 送达','下一步'],
  plan:['合同 / 产品编码','交货日期','设计计划完成','计划发货时间','优先级','订单数量','已分配','可投产'],
  design:['合同 / 产品编码','技术负责人','设计计划完成','内部单完成确认','设计确认人','设计完成日期','状态'],
  work:['合同 / 产品编码','订单数量','转序收货','已投产','装配完成','接线完成','检验完成','已包装','成套入库','出库 / 送达'],
  extra:['合同 / 产品编码','工装编号 / 采购编号','内部码 / 编码','颜色 / 包装','单位','含税单价','柜体单价','合同小计'],
  sheet:['柜子编码 / 成套产品','内部订单 / 规格','钣金技术员 / 设计','生产计划单','包装时间','入库单','钣金进度 / 库存','C3 单号 / 扣库时间','办理'],
  units:['柜子编码 / 产品','成套合同 / 需方','内部单号','转序单号','收货确认','成套生产单','C2 发货单','当前状态','操作'],
  events:['操作时间','单据','成套产品编码','节点','操作','涉及柜码','办理人']
};
const sub=[['lines','订单信息'],['plan','计划完成日期'],['design','设计完成情况'],['work','生产完成情况'],['extra','辅助']];
const stepNames={review:'合同评审',assign:'设计任务分配',materials:'物料计划申报',powder:'非标塑粉预订确认',
  purchase:'采购确认',designed:'成套设计完成',internalDone:'下单完成确认',receive:'收货确认',send:'送货确认'};
const when=v=>v?(v.endsWith('Z')?businessTime(v):v).replace('T',' ').slice(0,16):'—';
const money=v=>v==null?'—':Number(v).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const pair=(x,y)=><>{x||'—'}<small>{y||'—'}</small></>;
const badge=key=><span className={'order-state '+(['released','done','delivered'].includes(key)?'done':key==='waiting'?'a2-tag':'active')}>{states[key]||key}</span>;
const progress=(n,qty)=><><b>{n}</b> / {qty}<progress value={n} max={qty}/></>;
const empty={mine:'当前没有待办',records:'暂无可查看的单据',lines:'合同评审通过后将在这里逐行入账',units:'暂无可追踪的柜码',events:'暂无关联流水'};
const hints={mine:'每条待办独立办理。',records:'可按合同、内部单或转序单查找。',lines:'下单和收货按柜码统计，生产及实发取自成套履约。',units:'同规格按订单行区分。选中柜码可查看来源流水。',events:'重送保留原柜码占用，确认收货后只记一次。'};

export default function AssemblyDesk({boot,navigate,route,admin}){
  const [data,set]=useState(null),[rev,refresh]=useState(0),[error,fail]=useState(''),[busy,lock]=useState(true);
  const [query,search]=useState(''),[filter,choose]=useState(''),[page,turn]=useState(1),[designer,pick]=useState(A2);
  const [view,switchView]=useState('lines'),[unitView,setUnitView]=useState(boot.internalPreview?'sheet':'units');
  useEffect(()=>{
    let live=true;lock(true);fail('');
    api('/assembly').then(r=>{if(live)set(r)}).catch(e=>{if(live){set(null);fail(e.message)}}).finally(()=>{if(live)lock(false)});
    return ()=>{live=false};
  },[rev]);
  const person=id=>boot.people.find(p=>p.id===id)?.name||id||'—';
  const allow=id=>data?.create.includes(id);
  const kit=boot.forms.some(f=>kitForms.includes(f.id));
  const canPlan=boot.forms.some(f=>f.id===KIT_PLAN&&f.canStart);
  const create=(id,ref)=>navigate('fill/'+id+(ref?'/'+ref:''));
  const open=(id,t)=>navigate('record/'+id+(t?'/'+t:''));
  const records=data?.records||[],lines=data?.lines||[];
  const byLine=new Map(lines.map(l=>[l.id,l]));
  const byDoc=new Map(records.map(d=>[d.id,d]));
  const units=lines.flatMap(l=>l.units.map(u=>({...u,productCode:l.productCode,contractNo:l.contractNo,customer:l.customer})));
  const events=(data?.events||[]).map(e=>({...e,productCode:byLine.get(e.line)?.productCode,contractNo:byLine.get(e.line)?.contractNo}));
  const mine=records.flatMap(r=>r.tasks.filter(t=>t.canAct).map(t=>({...r,task:t})));
  const tabs=[['lines','成套台账',lines],['mine','我的待办',mine],['records','全部单据',records],['units','逐柜进度',units],['events','下单与转序流水',events]];
  const [key,title,list]=tabs.find(t=>t[0]===route.id)||(mine.length?tabs[1]:tabs[0]);
  const table=key==='lines'?view:key==='mine'?'records':key==='units'&&data?.internal&&unitView==='sheet'?'sheet':key;
  const [target,focus]=useState(null);
  function select(tab,term='',status='',line=null,code=null){
    focus(line?{line,code,tab}:null);
    choose(status);search(term);turn(1);navigate('assembly/'+tab);
  }
  const q=query.trim().toLowerCase();
  const rows=list.filter(r=>target?.tab!==key||r.line===target.line&&(!target.code||!r.codes.length||r.codes.includes(target.code)))
    .filter(r=>target?.tab===key||(!filter||filter===(key==='units'?r.state:r.form))&&(!q||
    [r.number,r.customer,r.contractNo,r.productCode,r.itemName,r.codes,r.spec,r.code,r.internalNo,r.sheetPlan,r.stockNo,r.sheetSpec,r.transferNo,r.planNo,
      r.shipNo,r.task?.label,...(r.units||[]).flatMap(u=>[u.code,u.internalNo,u.sheetPlan,u.stockNo,u.transferNo,u.shipNo])].join(' ').toLowerCase().includes(q)));
  const end=Math.max(1,Math.ceil(rows.length/25)),p=Math.min(page,end);
  const go=(id,number,task)=>id&&byDoc.has(id)?<button className="text-btn" onClick={()=>open(id,task)}>{number||'查看'}</button>:number||'—';
  const stats=[['open','待下内部单'],...(data?.internal?[['processing','内单办理中'],...Object.entries(sheetStates)]:[]),
    ['ready','待转序'],...(data?.internal?[['sending','待送货']]:[]),['receiving','待收货'],['waiting','已收待设计'],
    ['released','可投产'],['stock','可发货'],['delivered','已送达']];
  const canOrder=l=>allow(INTERNAL)&&l.technicalOwner===boot.user.id&&!l.component&&l.units.some(u=>u.state==='open');
  const canSheet=boot.forms.some(f=>f.id==='sheet-production'&&f.canStart);
  const canStock=boot.forms.some(f=>f.id==='sheet-stock'&&f.canStart);
  function unitAction(r,sheet){
    if(r.state==='sheetPlanning'&&canSheet)return <button className="text-btn" onClick={()=>create('sheet-production',r.sheetLine)}>安排生产</button>;
    if(r.state==='sheetPacked'&&canStock)return <button className="text-btn" onClick={()=>navigate('stock/ready')}>去入库</button>;
    if(r.state==='sheetDesign'&&boot.user.id===r.sheetOwner)return <button className="text-btn" onClick={()=>create('sheet-design',r.internal)}>设计确认</button>;
    if(r.state==='ready'&&allow(C3))return <button className="text-btn" onClick={()=>create(C3,r.internal)}>申请转序</button>;
    if(r.state==='open'&&canOrder(byLine.get(r.line)))return <button className="text-btn" onClick={()=>create(INTERNAL,r.line)}>下内部单</button>;
    if(r.state==='released'&&canPlan)return <button className="text-btn" onClick={()=>navigate('kit/receipts/'+r.transferNo)}>去投产</button>;
    if(sheet&&r.sheetState&&r.sheetState!==r.state)return badge(r.state);
    return <button className="text-btn" onClick={()=>select('events',r.code,'',r.line,r.code)}>来源流水</button>;
  }
  function cells(r){
    if(table==='records')return <>
      <td>{pair(go(r.id,r.number||'未取号草稿',r.task?.id),names[r.form])}</td>
      <td>{pair(r.customer,r.contractNo)}</td><td>{pair(r.productCode,r.codes)}</td>
      <td>{r.task?.label||r.tasks.map(t=>t.label).join('、')||'—'}</td>
      <td>{r.phase==='done'?badge('done'):r.phase==='draft'?'草稿 / 退回':'办理中'}</td><td>{when(r.updated)}</td>
      <td><button className="text-btn" onClick={()=>open(r.id,r.task?.id)}>{r.task?'办理 →':'查看单据'}</button></td></>;
    if(table==='events')return <><td>{when(r.stamp)}</td><td>{go(r.doc,r.number)}</td><td>{r.productCode}</td>
      <td>{r.node==='start'?byDoc.get(r.doc)?.form===C3?'转序申请':'内部单登记':stepNames[r.node]||r.node}</td>
      <td>{r.action==='resend'?'未收到或发错 · 重送':r.action==='back'?'退回':'提交'}</td><td>{r.codes.join('、')||'整行'}</td><td>{person(r.actor)}</td></>;
    if(table==='sheet')return <>
      <td>{pair(r.code,r.productCode)}</td><td>{pair(go(r.internal,r.internalNo),r.sheetSpec)}</td>
      <td>{pair(person(r.sheetOwner),r.skipDesign?'免设计':when(r.designAt))}</td><td>{r.sheetPlan||'—'}</td>
      <td>{when(r.packedAt)}</td><td>{r.stockNo||'—'}</td><td>{r.sheetState==='ready'?<span className="order-state active">在库可转序</span>:badge(r.sheetState||r.state)}
        {r.sheetState==='locked'&&<small>{when(r.lockedAt)}</small>}</td>
      <td>{pair(go(r.transfer,r.transferNo),when(r.outAt))}</td><td>{unitAction(r,true)}</td></>;
    if(table==='units')return <>
      <td>{pair(<button className="text-btn" onClick={()=>select('events',r.code,'',r.line,r.code)}>{r.code}</button>,r.productCode)}</td>
      <td>{pair(r.contractNo,r.customer)}</td><td>{go(r.internal,r.internalNo)}{r.sheetPlan&&<small>{r.sheetPlan}</small>}{r.stockNo&&<small>{r.stockNo}</small>}</td><td>{go(r.transfer,r.transferNo)}</td>
      <td>{pair(when(r.received),person(r.receiver))}</td><td>{r.planNo||'—'}</td><td>{r.shipNo||'—'}</td><td>{badge(r.state)}</td>
      <td>{unitAction(r,false)}</td></>;
    const k=r.kit,ref=<td>{pair(go(r.source,r.contractNo),r.productCode)}</td>;
    if(table==='plan')return <>{ref}<td>{when(r.deliveryAt)}</td><td>{when(r.drawingDue)}</td><td>{when(k.planDate)}</td>
      <td>{r.urgency==='rush'?'加急':'常规'}</td><td>{r.quantity}</td><td>{r.ordered}</td><td>{r.ready}</td></>;
    if(table==='design')return <>{ref}<td>{person(r.technicalOwner)}</td><td>{when(r.drawingDue)}</td><td>{when(r.internalAt)}</td>
      <td>{r.designedBy||'—'}</td><td>{when(r.designedAt)}</td><td>{r.component?'元器件免设计':r.designedAt?'已完成':r.technicalOwner?'待确认':'待分配'}</td></>;
    if(table==='work')return <>{ref}<td>{r.quantity}</td><td>{r.received}</td><td>{k.planned||0}</td><td>{k.assembled||0}</td>
      <td>{k.wired||0}</td><td>{k.inspected||0}</td><td>{k.packed||0}</td><td>{k.inbound||0}</td><td>{k.posted||0} / {k.delivered||0}</td></>;
    if(table==='extra')return <>{ref}<td>{pair(r.job,r.purchaseNo)}</td><td>{pair(r.internalCode,r.itemCode)}</td><td>{pair(r.color,r.packing)}</td>
      <td>{r.unit||'—'}</td><td>{money(r.price)}</td><td>{money(r.sheetPrice)}</td><td>{money(r.subtotal)}</td></>;
    return <><td>{pair(go(r.source,r.contractNo),r.customer)}</td><td>{pair(<button className="text-btn" onClick={()=>select('units',r.productCode,'',r.id)}>{r.productCode}</button>,r.itemName)}</td>
      <td>{pair(r.cabinet,r.spec)}</td><td>{pair(person(r.technicalOwner),r.component?'元器件':r.designedAt?'已确认设计':r.technicalOwner?'设计中':'待分配')}</td>
      <td>{r.component?'免下单':progress(r.ordered,r.quantity)}</td><td>{r.component?'免转序':progress(r.received,r.quantity)}</td>
      <td>{k.planned||0} / {k.packed||0}</td><td>{k.inbound||0} / {k.available||0}</td><td>{k.posted||0} / {k.delivered||0}</td>
      <td>{canOrder(r)?<button className="text-btn" onClick={()=>create(INTERNAL,r.id)}>下内部单 →</button>:
        <button className="text-btn" onClick={()=>select('units',r.productCode,'',r.id)}>逐柜查看 →</button>}</td></>;
  }
  return <main className="order-view pp-desk si-desk kit-desk a2-desk">
    <div className="order-top">
      <div><h1>成套订单</h1><p>合同评审入账 · 分批下内部单 · {data?.internal&&'钣金生产入库 · '}C3 转序 · 逐柜履约</p></div>
      <div className="pilot-row">
        {admin&&<><select aria-label="成套订单设计表单" value={designer} onChange={e=>pick(e.target.value)}>
          {assemblyForms.map(id=><option key={id} value={id}>{names[id]}</option>)}</select>
          <button className="btn" onClick={()=>navigate('design/'+designer)}>表单设计</button>
          <button className="btn" onClick={()=>navigate('flow/'+designer)}>流程设定</button></>}
        <button className="btn" disabled={busy} onClick={()=>refresh(i=>i+1)}><RefreshCw size={15}/>刷新</button>
      </div>
    </div>
    <div className="kit-actions">
      {assemblyForms.filter(id=>allow(id)&&(id!==INTERNAL||!admin||lines.some(canOrder))).map((id,i)=>
        <button key={id} className={'btn '+(!i?'primary':'')} onClick={()=>create(id)}><Plus size={15}/>{createLabels[id]}</button>)}
      {data?.internal&&canSheet&&<button className="btn" onClick={()=>navigate('production')}>钣金排产</button>}
      {data?.internal&&canStock&&<button className="btn" onClick={()=>navigate('stock/units')}>内部柜码库存</button>}
      {kit&&<button className="btn" onClick={()=>navigate('kit')}>成套生产与发货 <ArrowRight size={15}/></button>}
    </div>
    {!!units.length&&<div className={'kit-summary'+(data?.internal?' sheet-summary':'')} aria-label="逐柜统计">
      {stats.map(([id,t])=><button key={id} aria-pressed={key==='units'&&filter===id} onClick={()=>select('units','',id)}>
        {t}<b>{units.filter(x=>x.state===id).length}</b></button>)}
    </div>}
    <section className="order-grid">
      <div className="order-switch">{tabs.map(([id,t,list])=><button key={id} aria-pressed={id===key} onClick={()=>select(id)}>{t} <b>{list.length}</b></button>)}</div>
      <div className="order-filter pilot-bar">
        {key==='units'&&data?.internal&&<select aria-label="逐柜视图" value={table} onChange={e=>{setUnitView(e.target.value);turn(1)}}>
          <option value="units">成套履约</option><option value="sheet">钣金生产与库存</option></select>}
        {key==='lines'&&<select aria-label="台账视图" value={view} onChange={e=>switchView(e.target.value)}>
          {sub.map(([id,t])=><option key={id} value={id}>{t}</option>)}</select>}
        <label className="order-search"><Search size={16}/><input aria-label="搜索成套订单" type="search" placeholder="合同、内部单、产品编码或柜码"
          value={query} onChange={e=>{focus(null);search(e.target.value);turn(1)}}/></label>
        {['records','mine','units'].includes(key)&&<select aria-label="筛选成套进度" value={filter} onChange={e=>{if(target){focus(null);search('')}choose(e.target.value);turn(1)}}>
          <option value="">{key==='units'?'全部进度':'全部单据'}</option>
          {key==='units'?[...new Set([...units.map(x=>x.state),filter])].filter(Boolean).map(v=><option key={v} value={v}>{states[v]}</option>):
            assemblyForms.map(id=><option key={id} value={id}>{names[id]}</option>)}
        </select>}
        <span>{table==='sheet'?'按柜码贯穿排产、包装、实收和 C3。发错重送仍锁定库存。':hints[key]}</span>
      </div>
      <Issues items={error?[error]:[]}/>
      {!data&&busy?<p className="order-empty">正在读取成套订单…</p>:!rows.length?<div className="order-empty">
        <ClipboardList size={28}/><h3>{q||filter?'没有符合条件的记录':empty[key]}</h3>
        {key==='lines'&&!q&&<p>可在“我的待办”办理当前步骤，或在“全部单据”查找评审前的合同。</p>}
      </div>:<div className="order-scroll"><table className="pilot-table">
        <thead><tr>{cols[table].map(t=><th key={t}>{t}</th>)}</tr></thead>
        <tbody>{rows.slice((p-1)*25,p*25).map(r=><tr key={r.task?.id||r.id||r.code}>{cells(r)}</tr>)}</tbody>
      </table></div>}
      <div className="order-pages"><span>{title} · {rows.length} 条</span>
        <button className="btn mini" disabled={p===1} onClick={()=>turn(p-1)}>上一页</button>{p} / {end}
        <button className="btn mini" disabled={p===end} onClick={()=>turn(p+1)}>下一页</button></div>
      <p className="order-info">原站 V28 的总经理审批仅适用于指定的已离职提交人。普通单跳过该支路及后续合同通知、财务登记。报价“已下单”待核，不回写。</p>
    </section>
  </main>;
}
