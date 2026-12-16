import React,{useEffect,useState} from 'react';
import {Boxes,RefreshCw,Search,Plus} from 'lucide-react';
import {kitStates,kitEvents,kitNames,kitTitles,kitForms,KIT_IN,KIT_OUT,KIT_PLAN,KIT_SHIP} from '../shared/kit.js';
import {businessTime} from '../shared/participants.js';
import {api,Issues} from './ui.jsx';
import './orders.css';
import './production.css';
import './stock.css';
import './kit.css';

const cols={
  receipts:['转收单 / 钣金订单','钣金产品编码 / 规格','来源批次 / 内部单','收货人 / 时间','转收','已下单','可下单','操作'],
  units:['柜子编码 / 成套产品','成套合同 / 需方','钣金订单 / 编码','来源转收单 / 生产单','装配 / 接线','检验 / 包装','成套仓库 / 入库','当前状态','发货单 / 出库核对','实发记账 / 送达'],
  records:['业务单号 / 类型','成套合同 / 需方','成套产品编码','柜子编码 / 数量','申请人','状态','当前任务','操作'],
  ledger:['时间','柜子编码','成套合同','单据','操作','变更前','变更后','办理人'],
  outbound:['成套发货单','合同 / 需方','柜码','柜数','操作']
};
const dates=s=>s?(s.endsWith('Z')?businessTime(s):s).replace('T',' '):'—';
const short=s=>s?.slice(0,10)||'—';
const badge=stage=><span className={'order-state '+(['done','delivered','stock'].includes(stage)?'done':stage==='returned'?'':'active')}>{kitStates[stage]||stage||'—'}</span>;
const codes=items=><>{items.slice(0,3).join('、')}{items.length>3?' 等':''}<small>共 {items.length} 台</small></>;
function filterText(r){
  return [r.number,r.receipt,r.shipNo,r.planNo,r.sheetOrder,r.sheetProduct,r.name,r.spec,r.customer,r.contract,r.product,
    r.code,r.warehouse,r.outboundNo,...(r.codes||[]),...(r.rows||[]).map(c=>c.code),...(r.lots||[]).map(c=>c.number)].join(' ').toLowerCase();
}
const help={
  receipts:'C1 收货后按来源行合并包装批次。C3 需完成成套设计和收货，按转序单及柜码下单。',
  units:'每台柜子只列一行。钣金转收、成套入库和对客实发分别统计。',
  ledger:'按柜码追溯每次办理，时间按北京时间显示。',
  outbound:'只显示物流已安排、尚未登记出库核对的发货单。',
  mine:'仅显示分配给本人的任务。可从单据中查阅流转记录。',
  records:'按岗位授权显示单据，点击单号查看详情。'
};
const empty={receipts:'当前没有已转收的钣金明细',mine:'没有待你办理的成套任务',outbound:'暂无需要出库核对的发货单',
  records:'当前没有可查看的成套单据',units:'尚未登记成套柜子',ledger:'暂无成套流转记录'};

export default function KitDesk({boot,navigate,route,admin}){
  const [data,set]=useState(null),[rev,refresh]=useState(0),[error,fail]=useState(''),[busy,lock]=useState(true);
  const [query,search]=useState(route.task||''),[filter,choose]=useState(''),[page,turn]=useState(1),[designer,pick]=useState(KIT_SHIP);
  useEffect(()=>{
    let live=true;lock(true);fail('');
    api('/kit').then(r=>{if(live)set(r)}).catch(e=>{if(live){set(null);fail(e.message)}}).finally(()=>{if(live)lock(false)});
    return ()=>{live=false};
  },[rev]);
  const person=id=>boot.people.find(p=>p.id===id)?.name||id||'—';
  const allow=id=>data?.create.includes(id);
  const create=(id,key='')=>navigate('fill/'+id+(key?'/'+key:''));
  const open=r=>navigate('record/'+r.id+(r.task?'/'+r.task:''));
  const records=data?.records||[],mine=records.filter(r=>r.task),units=data?.cabinets||[];
  const tabs=[
    ...(allow(KIT_PLAN)?[['receipts','转收待排',data.receipts.filter(r=>Number(r.available)>0)]]:[]),
    ['mine','我的待办',mine],
    ...(allow(KIT_OUT)?[['outbound','待登记出库单',data.outbound]]:[]),
    ['records','成套单据',records],
    ...(data?.browse?[['units','逐柜进度',units],['ledger','逐柜流水',data.events]]:[])
  ];
  const def=mine.length?'mine':allow(KIT_PLAN)?'receipts':allow(KIT_OUT)?'outbound':'records';
  const [key,title,all]=tabs.find(t=>t[0]===route.id)||tabs.find(t=>t[0]===def)||tabs[0];
  const q=query.trim().toLowerCase(),recordTab=key==='mine'||key==='records';
  const rows=all.filter(r=>(!filter||filter===(key==='units'?r.stage:r.form||r.kind))&&(!q||filterText(r).includes(q)));
  const end=Math.max(1,Math.ceil(rows.length/25)),p=Math.min(page,end);
  const select=(k,stage='')=>{choose(stage);search('');turn(1);navigate('kit/'+k)};
  const stats=[['packed','待入库'],['stock','可发货'],['held','已锁未登记出库'],['checking','待出库确认'],['cleared','待装车'],['posted','待送达'],['delivered','已送达']];
  return <main className="order-view pp-desk si-desk kit-desk">
    <div className="order-top"><div><h1>成套履约</h1><p>钣金转收 · 成套生产 · 成品收发 · 回单</p></div>
      <div className="pilot-row">
        {boot.forms.some(f=>f.id==='a2-assembly')&&<button className="btn" onClick={()=>navigate('assembly/lines')}>成套订单台账</button>}
        {admin&&<><select aria-label="成套设计表单" value={designer} onChange={e=>pick(e.target.value)}>
          {kitForms.map(id=><option key={id} value={id}>{kitTitles[id]}</option>)}</select>
          <button className="btn" onClick={()=>navigate('design/'+designer)}>表单设计</button>
          <button className="btn" onClick={()=>navigate('flow/'+designer)}>流程设定</button></>}
        <button className="btn" disabled={busy} onClick={()=>refresh(n=>n+1)}><RefreshCw size={15}/>刷新</button>
      </div>
    </div>
    {(data?.create.length>0||boot.forms.some(x=>x.id==='sheet-shipping'))&&<div className="kit-actions">
      {boot.forms.some(x=>x.id==='sheet-shipping')&&<button className="btn" onClick={()=>navigate('shipping/records')}>查看钣金发货单</button>}
      {[[KIT_PLAN,'生产下单'],[KIT_IN,'成品入库'],[KIT_SHIP,'申请成套发货'],[KIT_OUT,'出库核对']].map(([id,label])=>allow(id)&&
        <button key={id} className={'btn '+([KIT_PLAN,KIT_IN].includes(id)?'primary':'')} onClick={()=>create(id)}><Plus size={15}/>{label}</button>)}
    </div>}
    {data?.browse&&!!units.length&&<div className="kit-summary" aria-label="按柜码统计">
      {stats.map(([id,t])=><button key={id} aria-pressed={key==='units'&&filter===id} onClick={()=>select('units',id)}>
        {t}<b>{units.filter(x=>x.stage===id).length}</b></button>)}
    </div>}
    <section className="order-grid">
      <div className="order-switch">{tabs.map(([id,t,list])=><button key={id} aria-pressed={id===key} onClick={()=>select(id)}>{t} <b>{list.length}</b></button>)}</div>
      <div className="order-filter pilot-bar"><label className="order-search"><Search size={16}/>
        <input aria-label="搜索成套" type="search" value={query} placeholder="合同、单号、产品编码或柜码" onChange={e=>{search(e.target.value);turn(1)}}/></label>
        {(recordTab||key==='ledger'||key==='units')&&<select aria-label="成套筛选" value={filter} onChange={e=>{choose(e.target.value);turn(1)}}>
          <option value="">{key==='units'?'全部进度':'全部单据类型'}</option>
          {key==='units'?[...new Set([...units.map(x=>x.stage),filter])].filter(Boolean).map(v=><option key={v} value={v}>{kitStates[v]}</option>):
            kitForms.map(v=><option key={v} value={v}>{kitNames[v]}</option>)}</select>}
        <span>{help[key]}</span>
      </div>
      <Issues items={error?[error]:[]}/>
      {!data&&busy?<p className="order-empty">正在读取成套进度…</p>:!rows.length?<div className="order-empty">
        <Boxes size={28}/><h3>{q||filter?'未找到符合条件的记录':empty[key]}</h3>
        {key==='receipts'&&!q&&<p>请核对 C1 转成套收货，或 A2 设计与 C3 收货确认。</p>}
      </div>:<div className="order-scroll"><table className="pilot-table">
        <thead><tr>{cols[recordTab?'records':key].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice((p-1)*25,p*25).map((r,i)=>{
          if(key==='receipts')return <tr key={r.key}><td>{r.assembly?'C3':'C1'} · {r.receipt}<small>{r.sheetOrder}</small></td>
            <td>{r.sheetProduct}<small>{r.name} · {r.spec}</small></td><td>{r.lots.map(x=><div key={x.number}>{x.number} × {x.quantity}</div>)}{r.assembly&&<small>可选柜码　{codes(r.codes)}</small>}</td>
            <td>{person(r.receiver)}<small>{dates(r.receivedAt)}</small></td><td>{r.received} {r.unit}</td><td>{r.planned}</td>
            <td><strong>{r.available} {r.unit}</strong></td><td><button className="text-btn" aria-label={'下单 '+r.receipt+' '+r.sheetProduct} onClick={()=>create(KIT_PLAN,r.key)}>生产下单 →</button></td></tr>;
          if(key==='units')return <tr key={r.code}><td><button className="text-btn" onClick={()=>{select('ledger');search(r.code)}}>{r.code}</button><small>{r.product}</small></td>
            <td>{r.contract}<small>{r.customer}</small></td><td>{r.sheetOrder}<small>{r.sheetProduct}</small></td><td>{r.receipt}<small>{r.planNo}</small></td>
            <td>{short(r.assembleAt)}<small>{short(r.wireAt)}</small></td><td>{short(r.inspectAt)}<small>{short(r.packAt)}</small></td>
            <td>{r.warehouse||'—'}<small>{short(r.received)}</small></td><td>{badge(r.stage)}</td>
            <td>{r.shipNo||'—'}<small>{r.outboundNo||'—'}</small></td><td>{dates(r.posted)}<small>{dates(r.delivered)}</small></td></tr>;
          if(key==='ledger')return <tr key={i}><td>{dates(r.stamp)}</td><td>{r.code}</td><td>{r.contract}</td><td>{r.number}<small>{kitNames[r.kind]}</small></td>
            <td>{kitEvents[r.action]}</td><td>{kitStates[r.beforeState]||'—'}</td><td>{badge(r.afterState)}</td><td>{person(r.actor)}</td></tr>;
          if(key==='outbound')return <tr key={r.id}><td>{r.number}</td><td>{r.contract}<small>{r.customer}</small></td>
            <td>{r.rows.map(x=>x.code).join('、')}</td><td>{r.rows.length}</td><td><button className="text-btn" onClick={()=>create(KIT_OUT,r.id)}>核对出库 →</button></td></tr>;
          return <tr key={r.id}><td><button className="text-btn" onClick={()=>open(r)}>{r.number}</button><small>{kitNames[r.form]}</small></td>
            <td>{r.contract}<small>{r.customer}</small></td><td>{r.product}</td><td>{codes(r.codes)}</td><td>{person(r.applicant)}</td>
            <td>{badge(r.status)}</td><td>{r.tasks.join('、')||'—'}</td>
            <td><button className="text-btn" onClick={()=>open(r)}>{r.task?'办理'+r.step+' →':'查看明细'}</button></td></tr>;
        })}</tbody>
      </table></div>}
      <div className="order-pages"><span>{title} · {rows.length} 条</span>
        <button className="btn mini" disabled={p===1} onClick={()=>turn(p-1)}>上一页</button>{p} / {end}
        <button className="btn mini" disabled={p===end} onClick={()=>turn(p+1)}>下一页</button></div>
    </section>
  </main>;
}
