import React,{useEffect,useState} from 'react';
import {api,Dialog,Issues} from './ui.jsx';
import {PRODUCTION,firstSteps,jobTypes} from '../shared/production.js';
import {designStateText} from '../shared/design-confirm.js';
import {addWorkshop} from '../shared/workshop.js';
import {CabinetSelection} from './AssemblyPanel.jsx';
import {WorkshopGuide} from './Workshop.jsx';
import './production.css';

export function ProductionRule({schema,onChange,onClose}){
  const [draft,load]=useState(schema),[error,fail]=useState('');
  const [rule,set]=useState(schema.production);
  const update=(key,value)=>set({...rule,workshop:{...rule.workshop,[key]:value}});
  function upgrade(){
    try{const next=addWorkshop(draft);load(next);set({...rule,workshop:next.production.workshop});}
    catch(e){fail(e.message)}
  }
  return <Dialog title="生产下单与回写" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" onClick={()=>{onChange({...draft,production:rule});onClose();}}>应用到设计稿</button>
  </>}>
    <div className="pp-settings">
      <h3>钣金生产计划单 · V9 {rule.workshop?'车间执行':'首道派工'}</h3>
      <label><input type="checkbox" checked={rule.enabled} onChange={e=>set({...rule,enabled:e.target.checked})}/>启用生产选单、扣量与订单回写</label>
      <label><input type="checkbox" checked={rule.allowBackground} onChange={e=>set({...rule,allowBackground:e.target.checked})}/>允许后台生成待确认单，由发起人确认后再派工</label>
      {rule.internal&&<p>内部单由指定技术员确认后放行。免设计只跳过设计确认。按柜码选批，提交派工时绑定，包装后按原码入库。</p>}
      <p>按合同号、名称、柜型、规格型号匹配。共用可下单数量，每批扣一次。多行匹配时须确认全部受影响行，末次下单时间写入每一行，所有批次可追溯。</p>
      <p>手工发起直接派工。安装件派安装件下料，安装件加焊接件同时派两项下料，外购件或借用件派装配。在「发布权限」中设置发起岗位，在流程图中设置节点负责人。</p>
      {rule.workshop?<div className="ws-settings">
        <h3>检验与返工</h3>
        <label><input type="checkbox" checked={rule.workshop.semiReturn} onChange={e=>update('semiReturn',e.target.checked)}/>半成品检验允许退回已完成的折弯或焊接工序</label>
        <label><input type="checkbox" checked={rule.workshop.finalReturn} onChange={e=>update('finalReturn',e.target.checked)}/>成品检验允许退回装配</label>
        <p>返工后须复检。安装件和焊接件都完成后一起送检，缺人时拦截派工。焊接件折弯、成品包装保留人工确认。只在包装提交时按本批数量计完工。</p>
      </div>:<div className="ws-settings">
        <p>载入九道车间工序、检验返工和包装完工规则。原首道派工图与字段权限按 V9 模板更新，应用后可在设计器核对。</p>
        <button className="btn" onClick={upgrade}>载入车间执行</button>
        <Issues items={error?[error]:[]}/>
      </div>}
      <p>发布后仅新单使用新流程。旧批次不补记完工。{rule.internal?'免设计不会自动记完工或入库。':'未启用免设计自动发单或库存扣减。'}</p>
    </div>
  </Dialog>;
}

export function ScopeRows({group:g}){
  return <div className="pp-scroller">
    <table className="pp-lines">
      <thead><tr><th>产品编码</th><th>项目号 / 采购编号</th><th>设计状态</th><th>有效数量</th><th>交货日期</th></tr></thead>
      <tbody>{g.matched.map(l=><tr key={l.id}><td>{l.code}</td><td>{l.job} / {l.purchaseNo}</td>
        <td>{designStateText[l.state]||'—'}</td><td>{l.qty} {l.unit}</td><td>{l.delivery||'—'}</td></tr>)}</tbody>
    </table>
  </div>;
}
const makeRef=g=>({source:g.source,line:g.line,stamp:g.stamp,ack:false});

export function ProductionPicker({doc,values,change,route,busy}){
  const [list,setList]=useState(null),[error,setError]=useState(''),[reload,refresh]=useState(0);
  const [source,setSource]=useState(values._production?.source||'');
  const ref=values._production;
  const current=list?.find(g=>g.line===ref?.line&&g.source===ref?.source);
  const pinned=!!doc.id;
  const choices=list?.filter(g=>g.eligible)||[];
  function select(g,retain=false){
    const fresh={...values,...g.fields,_production:makeRef(g),confirmPlan:''};
    if(g.internal)Object.assign(fresh,{cabinetCode:'',quantity:''});
    if(retain){
      for(const k of ['plannedDelivery','qualityTerms','noticeMemo'])fresh[k]=values[k]||'';
    }else Object.assign(fresh,{quantity:'',jobType:'',due:'',remarks:'',drawings:[]});
    setSource(g.source);change(fresh);
  }
  useEffect(()=>{
    let active=true;
    setError('');setList(null);
    api('/production/groups?version='+doc.version).then(rows=>{
      if(!active)return;
      setList(rows);
      if(!pinned&&!ref&&route.task){
        const g=rows.find(x=>x.line===route.task&&x.eligible);
        if(g)select(g);else setError('原选项已变化，请重新选择可下单的产品。');
      }
    }).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[reload,doc.version,doc.rev]);
  const multi=current?.matched.length>1;
  const stale=ref&&list&&(!current?.eligible||current.stamp!==ref.stamp);
  const clear=order=>{
    const next={...values,_production:null,cabinetCode:'',quantity:'',jobType:'',due:'',drawings:[],remarks:'',confirmPlan:''};
    for(const k of Object.keys(current?.fields||{}))next[k]='';
    setSource(order);change(next);
  };
  return <section className="pp-panel">
    <div className="pp-row"><strong>{doc.node==='planReview'?'后台下单确认':'选择下单的产品'}</strong>
      <button disabled={busy} type="button" className="text-btn" onClick={()=>refresh(x=>x+1)}>刷新余量</button></div>
    <Issues items={error?[error]:[]}/>
    {!list&&!error&&<p>正在核对已设计的订单行…</p>}
    {list&&!pinned&&<div className="pp-select">
      <label>选择钣金订单<select aria-label="选择钣金订单" disabled={busy} value={source} onChange={e=>clear(e.target.value)}>
        <option value="">请选择订单</option>
        {[...new Map(choices.map(g=>[g.source,g])).values()].map(g=><option value={g.source} key={g.source}>{g.fields.orderType&&g.fields.orderType+' · '}{g.fields.number} · {g.fields.buyerName}</option>)}
      </select></label>
      <label>选择下单的产品<select aria-label="选择下单的产品" value={ref?.line||''} disabled={busy||!source} onChange={e=>{
        const found=choices.find(g=>g.line===e.target.value);if(found)select(found);else clear(source);
      }}>
        <option value="">请选择产品</option>
        {choices.filter(g=>g.source===source).map(({line,fields:f})=><option key={line} value={line}>{f.name} · {f.cabinet} · {f.spec} · 可下 {f.available} {f.unit}</option>)}
      </select></label>
    </div>}
    {list&&!choices.length&&!pinned&&<p>暂无可下单的产品。请先完成设计确认，或查看是否已经排满。</p>}
    {stale&&<p className="pp-notice" role="alert">{current?.eligible?'余量或匹配范围已变化，请重新核对。':'该产品已不可下单，请核对来源或已排批次。'}
      {current?.eligible&&<button type="button" className="text-btn" onClick={()=>select(current,true)}>采用最新余量并重新确认</button>}</p>}
    {current&&<>
      <div className="pp-balance"><span>{current.skipDesign?'免设计可排':'计入设计量'} <b>{current.fields.groupQty}</b></span>
        <span>已下单 <b>{current.fields.scheduled}</b></span><span>剩余可下 <b>{current.fields.available}</b> {current.fields.unit}</span></div>
      <ScopeRows group={current}/>
      {current.internal&&<div className="kit-pick">
        <strong>本批生产柜码 · {current.fields.assemblyNumber}</strong>
        <CabinetSelection codes={current.codes} selected={ref.codes||[]} disabled={busy||stale}
          onChange={codes=>change({...values,_production:{...ref,codes},cabinetCode:codes.join('\n'),quantity:String(codes.length||''),confirmPlan:''})}/>
      </div>}
      {multi&&!stale&&<label className="pp-notice"><input type="checkbox" checked={!!ref.ack} disabled={busy}
        onChange={e=>change({...values,_production:{...ref,ack:e.target.checked}})}/>
        已核对以上 {current.matched.length} 行，共用余量，扣量一次，下单时间写回全部匹配行{doc.schema.production.workshop?'，各行共享工序进度和完工数量':''}</label>}
      <p>{current.internal?'每柜一套，提交后按所选柜码派工。免设计仍须包装、实收入库。':current.skipDesign?'免设计仅跳过设计确认，仍须排产、包装和实收入库。':'仅已设计的有效数量计入余量。'}草稿和后台待确认单不扣量。{current.fields.designNotes?'设计说明见相应页签。':''}</p>
      {values.jobType&&<strong>预计派发　{values.jobType==='both'?'安装件下料、焊接件下料':values.jobType==='install'?'安装件下料':'装配'}</strong>}
    </>}
  </section>;
}

export function ProductionGuide({doc,navigate}){
  if(doc.schema.production.workshop)return <WorkshopGuide {...{doc,navigate}}/>;
  const v=doc.values||{},worker=doc.canAct&&firstSteps[doc.node];
  const done=doc.phase==='done';
  return <section className="pp-panel">
    <strong>{worker?worker.title:done?'首道任务已结束':v.submittedAt?'已下单 · 首道任务办理中':'生产计划'}</strong>
    <p>{v.planNo} · {v.number} · {v.name} {v.spec}　{v.quantity} {v.unit}　{jobTypes[v.jobType]}　{v.due&&'计划完工 '+v.due}</p>
    {worker&&<p>仅确认当前工序。请核对产品、数量和生产注意事项，确认后本任务结束。</p>}
    {done&&<p>本批首道任务已办结，尚未登记后续工序和成品检验。</p>}
    {v.affected&&<p>本批关联产品　{v.affected}</p>}
    {doc.productionSource&&<div className="pp-row"><button className="text-btn" onClick={()=>navigate('production/source/'+doc.productionSource.line)}>核对来源订单及各批次</button>
      {doc.productionSource.open&&<button className="text-btn" onClick={()=>navigate('record/'+doc.productionSource.source)}>查看原合同</button>}</div>}
  </section>;
}
