import React,{useState,useEffect,useRef} from 'react';
import {Plus,Factory,RefreshCw,Search} from 'lucide-react';
import {api,Dialog,Issues} from './ui.jsx';
import {jobTypes,PRODUCTION} from '../shared/production.js';
import {uid} from '../shared/model.js';
import {stages} from '../shared/workshop.js';
import {WorkshopTotals,batchLabel} from './Workshop.jsx';
import {ScopeRows} from './ProductionPlan.jsx';
import './orders.css';
import './production.css';

function state(r){
  if(r.phase==='draft')return '草稿';
  if(r.phase==='done')return r.workshop?'包装完工':'首道结束';
  if(r.tasks.some(t=>t.node==='planReview'))return '待确认';
  if(r.workshop?.correction)return r.tasks.some(t=>t.node===r.workshop.correction.from)?'待复检':'返工中';
  return r.workshop?'生产中':'已下单';
}
const mine=r=>r.tasks.some(t=>t.mine);
const includes=(q,...xs)=>!q||xs.some(x=>String(x??'').toLowerCase().includes(q));

export default function ProductionDesk({navigate,route,admin}){
  const [data,set]=useState(null),[rev,reload]=useState(0),[query,search]=useState('');
  const [error,fail]=useState(''),[busy,lock]=useState(false),[page,pageTo]=useState(1);
  const [stage,filterStage]=useState('');
  const [focus,show]=useState(''),queue=useRef(null);
  useEffect(()=>{
    let active=true;fail('');lock(true);
    api('/production').then(r=>{if(active)set(r)}).catch(e=>{if(active){set(null);fail(e.message)}}).finally(()=>{if(active)lock(false)});
    return ()=>{active=false};
  },[rev]);
  const groups=data?.groups||[],jobs=data?.records||[],planner=data?.canPlan;
  const tabs=[
    ...(planner?[['ready','待下单',groups.filter(g=>g.eligible)],['all','订单产品',groups]]:[]),
    ['plans','生产计划',jobs],['mine','我的待办',jobs.filter(mine)]
  ];
  const tab=tabs.find(t=>t[0]===route.id)||tabs[0];
  const picking=['all','ready'].includes(tab[0]);
  const chosen=groups.find(g=>g.line===(route.id==='source'?route.task:focus));
  const q=query.trim().toLowerCase();
  const list=tab[2].filter(row=>{
    const f=picking?row.fields:row;
    if(!picking&&stage){
      if(stage==='done'&&!(row.phase==='done'&&row.workshop))return false;
      if(stage==='return'&&!row.workshop?.correction)return false;
      if(stages[stage]&&!row.tasks.some(t=>t.node===stage&&(tab[0]!=='mine'||t.mine)))return false;
    }
    return includes(q,f.number,f.buyerName,f.buyer,f.code,f.job,f.name,f.cabinet,f.spec,f.planNo,f.purchaseNo,f.orderType,f.assemblyNumber,f.cabinetCode,...(row.codes||[]),
      !picking&&state(row),...(row.batches||[]).map(b=>b.number),...(row.tasks||[]).map(t=>t.label));
  });
  const pages=Math.max(1,Math.ceil(list.length/25)),index=Math.min(page,pages);
  const close=()=>{show('');fail('');if(route.id==='source')navigate('production/all')};
  const create=g=>navigate('fill/'+PRODUCTION+(g?'/'+g.line:''));
  const open=(r,t)=>navigate('record/'+r.id+(t?'/'+t.task:''));
  async function prepare(){
    if(busy||!chosen)return;
    const {stamp,source,line}=chosen;
    if(queue.current?.stamp!==stamp)queue.current={stamp,id:uid('prepare')};
    lock(true);fail('');
    try{
      const doc=await api('/records','POST',{form:PRODUCTION,version:data.version,requestId:queue.current.id,action:'submit',values:{},
        productionRef:{source,line,stamp},prepareOnly:true});
      open(doc);
    }catch(e){fail(e.message)}finally{lock(false)}
  }
  return <main className="order-view pp-desk">
    <div className="order-top"><div><h1>钣金生产计划</h1><p>{data?.internal?'内部与外部订单':'外部订单'} · {data?.workshop?'分批下单、车间待办与包装完工':'分批安排生产与首道任务'}</p></div>
      <div className="pilot-row">
        {admin&&<><button className="btn" onClick={()=>navigate('design/'+PRODUCTION)}>表单设计</button>
          <button className="btn" onClick={()=>navigate('flow/'+PRODUCTION)}>派工流程</button></>}
        <button className="btn" onClick={()=>reload(r=>r+1)} disabled={busy}><RefreshCw size={15}/>刷新</button>
        {planner&&<button className="btn primary" onClick={()=>create()}><Plus size={16}/>新建生产计划</button>}
      </div>
    </div>
    <section className="order-grid">
      <div className="order-switch">{tabs.map(([key,name,rows])=><button key={key} aria-pressed={key===tab[0]} onClick={()=>{
        search('');filterStage('');pageTo(1);show('');navigate('production/'+key);
      }}>{name} <b>{key==='mine'?rows.reduce((n,r)=>n+r.tasks.filter(t=>t.mine).length,0):rows.length}</b></button>)}</div>
      <div className="order-filter pilot-bar"><label className="order-search"><Search size={16}/>
        <input type="search" aria-label="搜索生产计划" placeholder={data?.internal?'订单、柜码、生产单号或产品':'订单号、生产单号、产品或项目号'} value={query} onChange={e=>{search(e.target.value);pageTo(1)}}/>
      </label>
      {!picking&&data?.workshop&&<select aria-label="按工序筛选" value={stage} onChange={e=>{filterStage(e.target.value);pageTo(1)}}>
        <option value="">全部工序</option>
        <option value="return">返工与复检</option>
        {Object.entries(stages).map(([id,s])=><option key={id} value={id}>{s.label}</option>)}
        {tab[0]!=='mine'&&<option value="done">包装完工</option>}
      </select>}
      <span>{picking&&data?.internal?'内部单按柜码选批，外部单同规格共享余量。':picking?'按同合同、名称、柜型和规格合并，单位不一致的组暂停下单。':data?.workshop?'仅包装提交计完工，旧版首道任务不补算。':'首道结束后仍需后续工序及成品检验。'}</span></div>
      {!chosen&&<Issues items={error?[error]:route.id==='source'&&data&&!busy?['来源组现已不可见，请核对订单或当前权限。']:[]}/>}
      {!data&&busy?<p className="order-empty">正在核对生产计划…</p>:!list.length?
        <div className="order-empty"><Factory size={28}/><h3>{q?'没有符合条件的记录':picking?'暂无符合条件的产品':tab[0]==='mine'?'当前没有可办理的任务':'暂无生产计划'}</h3>
          <p>{!q&&picking?'完成设计确认后，尚有可用数量的产品会出现在待下单列表中。':''}</p>
          {!q&&planner&&picking&&tab[0]==='ready'&&groups.length>0&&<button className="text-btn" onClick={()=>navigate('production/all')}>查看全部订单产品 →</button>}
        </div>:
        <div className="order-scroll"><table className="pilot-table">
          <thead><tr>{(picking?['订单号 / 需方','产品 / 柜型','规格型号','匹配行',data.internal?'可排总量':'已设计','已下单',...(data.workshop?['已包装']:[]),'剩余可下','排产状态','操作']:
            ['生产单号 / 订单号','产品 / 规格型号','数量','计划完工','生产类型','状态',data.workshop?'当前工序':'首道任务']).map(l=><th key={l}>{l}</th>)}</tr></thead>
          <tbody>{list.slice((index-1)*25,index*25).map(r=>{
            if(picking){
              const f=r.fields;
              return <tr key={r.line}>
                <td><button className="text-btn" onClick={()=>show(r.line)}>{f.number}</button>{r.internal&&<small>内部 · {f.assemblyNumber}{r.skipDesign?' · 免设计':''}</small>}<small>{f.buyerName}</small></td>
                <td>{f.name}<small>{f.cabinet}</small></td><td>{f.spec}</td>
                <td><button className="text-btn" onClick={()=>show(r.line)}>{r.matched.length} 行 · 核对</button></td>
                <td>{f.groupQty}</td><td>{f.scheduled}</td>{data.workshop&&<td>{r.workshop?.finished??(r.batches.length?'—':'0')}</td>}<td><strong>{f.available} {f.unit}</strong></td>
                <td><span className={'order-state '+(r.eligible?'active':r.batches.length?'done':'')}>{r.status}</span></td>
                <td>{r.eligible?<button className="text-btn" onClick={()=>create(r)}>安排生产 →</button>:<button className="text-btn" onClick={()=>show(r.line)}>查看明细</button>}</td></tr>;
            }
            return <tr key={r.id}>
              <td><button className="text-btn" onClick={()=>open(r)}>{r.planNo||'查看计划'}</button><small>{r.number}</small>{r.orderType==='内部订单'&&<small>内部 · {r.cabinetCode}</small>}</td>
              <td>{r.name}<small>{r.spec}</small></td><td>{r.quantity||'—'} {r.unit}</td><td>{r.due||'—'}</td>
              <td>{jobTypes[r.type]||'—'}<small>{r.origin==='background'?'后台触发':r.origin==='manual'?'手工下单':''}</small></td>
              <td><span className={'order-state '+r.phase}>{state(r)}</span></td>
              <td>{!r.tasks.length?'—':r.tasks.map(t=>t.mine?<button className="text-btn" key={t.task} onClick={()=>open(r,t)}>{r.phase==='draft'?'继续填写':(t.returned&&r.workshop?'返工 · ':'')+t.label} →</button>:<div key={t.task}>{t.label}</div>)}</td>
            </tr>;
          })}</tbody>
        </table></div>}
      <div className="order-pages"><span>共 {list.length} {picking?'组产品':'份计划'}</span>
        <button className="btn mini" disabled={index===1} onClick={()=>pageTo(index-1)}>上一页</button>{index} / {pages}
        <button className="btn mini" disabled={index===pages} onClick={()=>pageTo(index+1)}>下一页</button></div>
    </section>
    {chosen&&<Dialog title="来源订单与生产批次" wide onClose={close} footer={<>
      <button className="btn" onClick={close}>返回</button>
      {chosen.eligible&&data.allowBackground&&<button className="btn" onClick={prepare} disabled={busy}>生成后台待确认单</button>}
      {chosen.eligible&&<button className="btn primary" onClick={()=>create(chosen)} disabled={busy}>安排生产</button>}
    </>}>
      <section className="pp-settings">
        <strong>{chosen.fields.number}　{chosen.fields.name} · {chosen.fields.spec}</strong>
        <p>{chosen.status}{chosen.fields.groupQty!=='—'&&<>　已下单 {chosen.fields.scheduled} / {chosen.fields.groupQty} {chosen.fields.unit}　剩余 {chosen.fields.available}</>}</p>
        <ScopeRows group={chosen}/>
        <WorkshopTotals group={chosen.workshop} unit={chosen.fields.unit}/>
        {chosen.batches.map(b=><div key={b.number} className="pp-batch">
          {b.doc?<button className="text-btn" onClick={()=>navigate('record/'+b.doc)}>{b.number}</button>:b.number}
          <span>{b.quantity} {chosen.fields.unit}</span><span>{b.submitted.replace('T',' ')}</span>
          <span>{batchLabel(b)}</span></div>)}
        {chosen.eligible&&data.allowBackground&&<p>生成后台待确认单会分配给当前发起人。确认前不占用余量、不向车间派工。</p>}
        <Issues items={error?[error]:[]}/>
      </section>
    </Dialog>}
  </main>;
}
