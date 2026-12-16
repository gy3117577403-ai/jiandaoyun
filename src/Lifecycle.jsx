import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createPortal} from 'react-dom';
import Decimal from 'decimal.js';
import {ArrowLeft,ArrowRight,RefreshCw,Search,Printer,Plus,Check,FileText,BriefcaseBusiness,ClipboardCheck,Boxes,ChartNoAxesCombined,Settings2,ExternalLink} from 'lucide-react';
import {api,Dialog,Issues} from './ui.jsx';
import {operations,roles,labels,optional,typeNames,jobStatus,stageLabel} from '../shared/life.js';
import './life.css';

const fmt=v=>v==null?'—':new Decimal(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g,',');
const date=s=>s?new Date(s).toLocaleString('zh-CN',{hour12:false}):'';
const sum=(list,fn)=>list.reduce((a,v)=>a.plus(fn(v)||0),new Decimal(0));
const qty=(c,k)=>sum(c.lines,l=>l[k]).toFixed();
const amountByUnit=(c,k)=>{
  const units=[...new Set(c.lines.map(l=>l.unit||''))];
  return units.map(unit=>sum(c.lines.filter(l=>(l.unit||'')===unit),l=>l[k]).toFixed()+unit).join(' / ');
};
const phase=c=>c.canceled||c.phase==='withdrawn'?'已取消':c.closed?'已结案':c.reserve?(c.phase==='done'?Number(qty(c,'available'))?'可分配':'已分配':'备货中'):
  c.internal?'内部转序':qty(c,'signed')===qty(c,'qty')?'已交清':Number(qty(c,'signed'))?'部分签收':c.aux&&c.phase!=='done'?'办理中':'履约中';
const alias={submit:'发起',approve:'通过',withdraw:'撤销',return:'退回',resubmit:'重提'};
const design={excluded:'停用',skip:'免设计',done:'已设计',pending:'待设计',waiting:'未分配',returned:'设计退回'};
const measures={signed:'净签收',statement:'已对账',invoice:'已开票',receive:'已回款',offset:'已核销',due:'应收余额',pending:'待对账',unbilled:'未开票',credit:'未核销回款'};
const opt=(id,name)=>({id,name}),can=(b,id)=>b.forms.some(x=>x.id===id&&x.canStart);
const title=j=>operations[j.kind].label;
const tasks=j=>j.canAct||j.mine&&j.status==='returned';
const alerts={change:'按净数量填写。成套增减请列出变动柜码。已排产先调整计划，已出库先退货，已对账先冲销。',
 cancel:'取消所有有效产品行，保留原始明细和审批历史。',plan:'新数量填 0 可撤销未开工计划。已开工只可改期。内部单改量需写明调整后保留的全部柜码。',
 kitPlan:'改量时同时填写本次保留的全部柜码，须在同一转序收货行内。新数量填 0 可撤销未开工计划。已开工只可改期。',reverse:'按指定批次冲减实收，释放包装余量。锁定柜码禁止冲销。',scrap:'报废将减少可用库存并释放补产额度。',direct:'仅外协直发，选择尚未下内部单的柜码。物流登记运单，回单岗核对签收。',return:'按原签收单退货，实收后进入待处理库，不增加可发库存。',
 close:'需原流程办结、全部签收、无其他待办，且对账、开票、回款、核销与合同额一致。',repair:'免配件时请将配件及用量留空。',reserve:'按产品名称、规格、柜型、单位精确匹配正式订单。如填客户产品编码也须一致。',
 link:'仅支持供需方相同的中标报价。只补关联，不改变报价状态。'};
function Grid({heads,rows,empty='暂无数据'}){
  return !rows.length?<div className="lc-empty">{empty}</div>:<div className="lc-scroll"><table className="lc-table"><thead><tr>{heads.map((v,i)=><th key={i}>{v}</th>)}</tr></thead><tbody>
    {rows.map((row,i)=><tr key={i}>{row.map((v,k)=><td key={k}>{v??'—'}</td>)}</tr>)}</tbody></table></div>;
}
function Stats({rows}){
  return <div className="lc-metrics">{rows.map(([k,v,t])=><div key={k}><span>{k}</span><b>{v}</b>{t&&<small>{t}</small>}</div>)}</div>;
}
function Tag({text}){return <span className={'lc-tag '+(['已结案','已完成','已交清','通过'].includes(text)?'ok':['已退回','退回','部分签收'].includes(text)?'warn':'')}>{text}</span>}
function picker(name,k,c,l,data,quotes,j){
  if(name==='supplier'||name==='buyer')return data.list?.filter(v=>v.kind===(name==='supplier'?'issuers':'customers'))||[];
  if(name==='batch')return (k==='kitPlan'?l.kitPlans:l.plans).filter(b=>b.phase==='active'||k==='rectify'&&b.phase==='done').map(x=>opt(x.id,x.number+' · '+x.qty+' · '+x.due));
  if(name==='lot')return l.lots.filter(v=>Number(v.available)>0).map(x=>opt(x.id,x.number+' · 可用 '+x.available+' '+x.codes.join(' ')));
  if(name==='shipment')return l.shipments.filter(v=>Number(v.qty)>0).map(x=>opt(x.id,x.number+' · 可退 '+x.qty+' '+x.codes.join(' ')));
  if(name==='quote')return quotes.map(x=>opt(x.id,x.number+' · '+x.customer+' · '+x.project));
  if(name==='target')return c.targets||[];
  if(name==='part'&&k!=='parts')return data.parts?.map(x=>opt(x.code,x.code+' · '+x.product+' · 可用 '+x.qty))||[];
  if(name==='ref')return (c.money?.entries||[]).filter(e=>!e.voided&&e.kind!=='void'&&(k!=='offset'||e.kind==='receive'&&Number(e.unused)>0))
    .map(e=>opt(e.id,operations[e.kind].label+' · '+e.externalNo+' · '+(k==='offset'?'待核销 '+e.unused:e.amount)));
}
function paper(c,ship,job){
  const a=job?.payload,items=c.lines.filter(l=>!ship||l.shipments.some(s=>s.id===ship.id));
  return <article className="lc-paper"><h1>{ship?'送货签收单':job?title(job)+'单':'订单明细单'}</h1>
    <p>单号　{ship?.number||c.number}　　　　合同　{c.number}</p><p>客户　{c.buyer}　　　{ship&&'签收时间　'+date(ship.stamp)}</p>
    {a&&<p>{a.address}　{a.tracking}　{a.receiver}　{a.evidence}</p>}
    <Grid heads={['产品编码','品名','规格','柜型','数量','单位','柜码']} rows={items.map(l=>{
      const s=l.shipments.find(x=>x.id===ship?.id);
      return [l.code,l.name,l.spec,l.cabinet,s?.qty||l.qty,l.unit,s?.codes.join('、')||l.units.map(x=>x.code).join('、')];
    })}/>
    {a?.report&&<p>维修报告　{a.report}</p>}
    <p className="lc-sign">交货人　　　　　　　　　签收人　　　　　　　　　日期</p>
  </article>;
}
function Paper({args,close}){
  const content=paper(...args);
  return <Dialog wide title="单据打印预览" onClose={close} footer={<button className="btn primary" onClick={()=>window.print()}><Printer size={15}/>打印或保存为 PDF</button>}>
    {content}{createPortal(<div className="print-sheet">{content}</div>,document.body)}</Dialog>
}
function Action({box,data,boot,done,close}){
  const {j,c,l,kind}=box,k=j?.kind||kind,op=operations[k],step=j?.route[j.step],redo=j?.status==='returned'&&j.mine;
  const keys=redo?op.fields.filter(f=>!['buyer','supplier'].includes(f)):j?j.canAct?step.fields:[]:op.fields;
  const [v,set]=useState(()=>redo?Object.fromEntries(keys.map(f=>[f,j.payload[f]||''])):{}),[note,noteSet]=useState(''),[error,err]=useState(''),[busy,lock]=useState(false);
  const [quotes,options]=useState([]),[q,query]=useState('');
  const token=useRef(crypto.randomUUID());
  const person=id=>boot.people.find(x=>x.id===id)?.name||id;
  useEffect(()=>{if(k!=='link'||j)return;let active=true;
    const t=setTimeout(()=>api('/orders/quotes?target='+c.kind+'&q='+encodeURIComponent(q)).then(a=>{if(active)options(a)}).catch(e=>err(e.message)),180);
    return ()=>{active=false;clearTimeout(t)}},[q]);
  const send=async action=>{
    if(busy)return;
    lock(true);err('');
    try{
      const body=j?{id:j.id,action,rev:j.rev,patch:v,note}:{kind:k,source:c?.id,line:l?.id,snapshot:c?.rev,payload:v};
      const result=await api('/life','POST',{...body,token:token.current});
      done(result);
    }catch(e){err(e.message);lock(false)}
  };
  const label=j?redo?'补正重提':step?.label:'提交'+op.label;
  const asName=(f,x)=>data.list?.find(o=>o.id===x)?.name||l?.plans.find(b=>b.id===x)?.number||c?.money?.entries.find(e=>e.id===x)?.externalNo||l?.shipments.find(e=>e.id===x)?.number||x;
  const current=j?.route||op.route;
  return <Dialog wide title={op.label+(c?'　'+c.number:'')} onClose={()=>!busy&&close()} footer={<>
    {j?.canWithdraw&&<button className="btn" disabled={busy} onClick={()=>send('withdraw')}>撤销申请</button>}
    {j?.canReturn&&<button className="btn" disabled={busy} onClick={()=>send('return')}>退回补正</button>}
    <button className="btn" disabled={busy} onClick={close}>关闭</button>
    {(!j||j.canAct||redo)&&<button className="btn primary" disabled={busy} onClick={()=>send(!j?'submit':redo?'resubmit':'approve')}><Check size={15}/>{label}</button>}</>}>
    <div className="lc-action">
      {current.length>0&&<div className="lc-steps">{current.map((s,i)=><span key={i} className={j?.step===i?'active':''}>{s.label} · {roles[s.role]}</span>)}</div>}
      {alerts[k]&&<p>{alerts[k]}</p>}
      {c&&<div className="lc-callout">{c.buyer}　{l&&l.code+' · '+l.name+' · '+l.spec+' · '+l.qty+(l.unit||'')}{l?.price!=null&&'　单价 '+fmt(l.price)}
        {l?.units.length>0&&<div>本行柜码　{l.units.map(x=>x.code).join('　')}</div>}
        {c.money&&<div>合同 {fmt(c.total)}　净签收 {fmt(c.money.signed)}　待对账 {fmt(c.money.pending)}　应收余额 {fmt(c.money.due)}</div>}
      </div>}
      {j&&<><dl className="lc-dl">{Object.entries(j.payload).map(([f,x])=><div key={f}><dt>{labels[f]}</dt><dd>{asName(f,x)}</dd></div>)}</dl>
        <Grid heads={['环节','人员','办理','时间','意见']} rows={j.history.map(x=>[x.stage,person(x.actor),alias[x.action],date(x.stamp),x.note])}/>
        {['change','cancel'].includes(k)&&j.history.filter(e=>Array.isArray(e.details)).map(e=><div key={e.id}><h4>{alias[e.action]} · 变更前后</h4><Grid heads={['编码','数量','单价','金额']} rows={e.details.map(x=>[x.code,x.was+' → '+x.qty,x.oldPrice+' → '+x.price,x.oldSubtotal+' → '+x.subtotal])}/></div>)}
      </>}
      {!j&&k==='link'&&<input type="search" placeholder="筛选中标编号、客户或项目" value={q} onChange={e=>query(e.target.value)}/>}
      <div className="lc-fields">{keys.map(f=>{
        const choices=picker(f,k,c,l,data,quotes,j);
        const required=!optional.includes(f)||j?.canAct||f==='part'&&['parts','accessory'].includes(k)||f==='codes'&&['direct','kitReverse','kitScrap'].includes(k);
        const props={value:v[f]||'',onChange:e=>{set({...v,[f]:e.target.value,...(f==='part'&&k==='accessory'&&{product:data.parts?.find(p=>p.code===e.target.value)?.product||''})});token.current=crypto.randomUUID()},'aria-label':labels[f]};
        return <label key={f}><span>{required&&<em>* </em>}{labels[f]}</span>
          {choices?<select {...props}><option value="">{choices.length?'请选择':'暂无符合条件的来源'}</option>{choices.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>:
            ['reason','report','detail','codes'].includes(f)?<textarea rows="2" {...props}/>:<input type={f==='due'?'date':'text'} {...props}/>}</label>
      })}</div>
      {j?.canAct&&<label>办理意见{j.canReturn&&'（退回必填）'}<textarea value={note} onChange={e=>noteSet(e.target.value)} rows="2"/></label>}
      {error&&<Issues items={[error]}/>}
    </div>
  </Dialog>
}

function Jobs({jobs,show,data,people}){
  const rows=jobs.map(j=>{
    const c=data.contracts.find(x=>x.id===j.source),l=c?.lines.find(x=>x.id===j.line),s=j.route[j.step];
    return [<button className="lc-link" onClick={()=>show({j,c,l})}>{title(j)}</button>,c?.number||j.payload.part,l?.code||j.payload.product,
      people.find(m=>m.id===j.owner)?.name,<Tag text={jobStatus[j.status]}/>,
      j.status==='returned'?'发起人补正':s?s.label+' · '+roles[s.role]:'—',date(j.updated),
      <button className={'btn mini '+(tasks(j)?'primary':'')} onClick={()=>show({j,c,l})}>{tasks(j)?'办理':'查看'}</button>];
  });
  return <Grid heads={['业务','单号','产品','申请人','状态','当前环节','更新时间','操作']} rows={rows} empty="此范围暂无业务单"/>;
}
function Routes({routes,people,refresh,notify}){
  const [kind,set]=useState('change'),[v,edit]=useState([]),[busy,lock]=useState(false);
  const cfg=routes[kind];
  useEffect(()=>edit(cfg.route.map(s=>s.person||'')),[cfg]);
  const save=async()=>{
    lock(true);
    try{await api('/life/routes','PUT',{kind,rev:cfg.rev,people:v});await refresh();notify('岗位设置已保存，新申请生效')}
    catch(e){notify(e.message,true)}finally{lock(false)}
  };
  return <section className="lc-panel"><h2>履约审批分配</h2>
    <p>在指定岗位内分配办理人。留空时由同岗在职人员领取。已提交的申请沿用原分配。</p>
    <select value={kind} onChange={e=>set(e.target.value)}>{Object.keys(routes).map(k=><option value={k} key={k}>{operations[k].label}</option>)}</select>
    <div className="lc-fields">{cfg.route.map((s,i)=><label key={i}>{i+1}　{s.label} · {roles[s.role]}
      <select value={v[i]||''} onChange={e=>edit(v.map((x,k)=>k===i?e.target.value:x))}><option value="">同岗领取</option>
        {people.filter(x=>x.active&&x.roles.includes(s.role)).map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></label>)}
    </div><button className="btn primary" disabled={busy} onClick={save}>保存分配</button>
  </section>
}
function Board({list,open}){
  const contracts=list.filter(c=>!c.internal&&!c.canceled&&!c.reserve&&c.phase!=='withdrawn');
  const money=contracts.filter(c=>c.money);
  const lines=list.flatMap(c=>c.lines.map(l=>({...l,c})));
  const batches=new Map(lines.flatMap(l=>[...l.plans,...l.kitPlans]).filter(b=>b.phase!=='stopped').map(b=>[b.id,b]));
  const tally=[...batches.values()],today=new Date().toLocaleDateString('sv-SE');
  const late=lines.filter(l=>l.delivery&&l.delivery.slice(0,10)<today&&Number(l.signed)<Number(l.qty)&&!l.c.canceled&&!l.c.internal);
  const rate=(x,total)=>total?Math.round(x/total*100):0;
  return <>
    <Stats rows={[[ '有效合同',contracts.length,'含评审入账及已受理的维修、配件单'],['已交清',contracts.filter(c=>qty(c,'qty')===qty(c,'signed')).length+' 份','逐行按净签收'],['生产批次',tally.length,'同规格合并批次只计一次'],['逾期行',late.length,'超过约定交期且未交清']]}/>
    <div className="lc-split">
      <section className="lc-panel"><h2>合同履约</h2>
        {Object.entries(typeNames).filter(([k])=>!['reserve','a2-internal'].includes(k)).map(([k,v])=>{
          const a=contracts.filter(c=>c.kind===k),done=a.filter(c=>qty(c,'qty')===qty(c,'signed')).length;
          return <div className="lc-bar" key={k}><span>{v}</span><div><i style={{width:rate(done,a.length)+'%'}}/></div><b>{done} / {a.length}</b></div>})}
        <p>已交清份数 / 合同份数，取消单和内部转序不计入合同额。</p>
      </section>
      <section className="lc-panel"><h2>生产与库存</h2>
        <Grid heads={['状态','计数','口径']} rows={[
          ['生产中',tally.filter(b=>b.phase==='active').length,'批'],['已包装',tally.filter(b=>b.phase==='done').length,'批'],
          ['在库可发',lines.filter(l=>Number(l.available)>0).length,'产品行'],['锁定在途',lines.filter(l=>Number(l.locked)>0).length,'产品行'],
          ['退货待处理',lines.filter(l=>Number(l.returned)>0).length,'产品行']]}/>
      </section>
    </div>
    {money.length>0&&<section className="lc-panel"><h2>财务汇总 <small>可见合同 · 人民币元</small></h2>
      <Stats rows={[[ '合同金额',fmt(sum(money,c=>c.total))],...Object.entries(measures).map(([k,t])=>[t,fmt(sum(money,c=>c.money[k]))])]}/>
      <p>应收余额按已对账减已核销计算。开票、回款均为内部登记。</p>
    </section>}
    <section className="lc-panel"><h2>逾期明细</h2><Grid heads={['合同','产品编码','约定交期','应交','净签收']} rows={late.map(x=>[<button className="lc-link" onClick={()=>open(x.c)}>{x.c.number}</button>,x.code,x.delivery.slice(0,10),x.qty,x.signed])} empty="当前没有逾期行"/></section>
  </>
}
function SampleCheck({c,close}){
  const [values,set]=useState({});
  const items=[['合同额',c.total],...Object.entries(measures).map(([k,v])=>[v,c.money[k]]),
    ...c.lines.flatMap(l=>[['净订货','qty'],['含税单价','price'],['实发','outgoing'],['净签收','signed'],['退货待处理','returned'],['可用库存','available']]
      .map(([label,k])=>[l.code+' · '+label,l[k]]))];
  const rows=items.map(([title,v],i)=>{
    const input=values[i]?.trim(),valid=/^\d{1,16}(\.\d{1,4})?$/.test(input||'');
    const delta=valid?new Decimal(v).minus(input):null;
    return [title,v,<input aria-label={'原单 '+title} placeholder="待核" inputMode="decimal" value={values[i]||''} onChange={e=>set({...values,[i]:e.target.value})}/>,
      !input?'待核':!valid?'格式有误':delta.eq(0)?<Tag text="通过"/>:<b style={{color:'#b23e34'}}>{delta.toFixed()}</b>];
  });
  return <Dialog wide title={'原单对照 · '+c.number} onClose={close} footer={<button className="btn" onClick={close}>关闭对照</button>}>
    <p>按相同截止时间填入原单数据。差额为本站减原单，留空项待核。输入仅用于本页计算，关闭后清空。</p>
    <Grid heads={['项目','本站','原单','差额']} rows={rows}/>
  </Dialog>
}
function Detail({c,data,show,print,navigate,boot,open}){
  const [compare,check]=useState(false);
  const jobs=data.jobs.filter(j=>j.source===c.id),doc=id=>navigate('record/'+id);
  const btn=(k,l)=><button key={k} className={'btn mini '+(k==='close'?'primary':'')} onClick={()=>show({c,l,kind:k})}>{operations[k].label}</button>;
  const auxJob=c.aux&&jobs.find(j=>j.id===c.id);
  const parent=c.internal&&data.contracts.find(x=>x.lines.some(y=>y.units.some(v=>v.internal===c.id)));
  return <>
    <section className="lc-panel">
      <div className="lc-row"><div><h2>{c.number}　<Tag text={phase(c)}/></h2><p>{typeNames[c.kind]}　{c.buyer}　{c.description}</p></div>
        <div className="lc-tools">
          {c.money&&<button className="btn" onClick={()=>check(true)}>原单对照</button>}
          {parent&&<button className="btn" onClick={()=>open(parent)}>上级成套订单</button>}
          {c.quote&&<button className="btn" onClick={()=>doc(c.quote.id)}>来源报价 {c.quote.number}</button>}
          {c.canRead&&<button className="btn" onClick={()=>doc(c.id)}><FileText size={15}/>原始表单</button>}
          <button className="btn" onClick={()=>print([c,null,auxJob])}><Printer size={15}/>打印明细</button>
        </div>
      </div>
      <div className="lc-tools">{c.actions.filter(k=>!['statement','invoice','receive','void','offset'].includes(k)).map(k=>btn(k))}</div>
      {c.openTasks?.length>0&&<p>原表单仍有 {c.openTasks.length} 个环节未办结。{c.material}</p>}
      {c.closed&&<p>结案于 {date(c.closed)}，业务已冻结。</p>}
      <Stats rows={[[ '产品明细',c.lines.length+' 行'],['可用库存',amountByUnit(c,'available')],['实发',amountByUnit(c,'outgoing')],['净签收',amountByUnit(c,'signed')],['退货待处理',amountByUnit(c,'returned')],...(c.total?[['合同额（元）',fmt(c.total)]]:[])]}/>
    </section>
    {c.lines.map(l=><section className="lc-panel" key={l.id}>
      <div className="lc-row"><h2>{l.name}　<small>{l.code}　{l.spec}　{l.cabinet}</small></h2>
        {l.design&&<Tag text={design[l.design]||l.design}/>}</div>
      <Grid heads={['净订货','排产','包装','实收入库','可用','锁定','实发','净签收','待处理',...(l.price!=null?['单价','合计']:[])]}
        rows={[[l.qty+(l.unit||''),l.planned,l.packed,l.stock,l.available,l.locked,l.outgoing,l.signed,l.returned,...(l.price!=null?[fmt(l.price),fmt(l.subtotal)]:[])]]}/>
      <div className="lc-tools lc-gap">{l.actions.map(k=>btn(k,l))}</div>
      {l.plans.length+l.kitPlans.length>0&&<><p>生产批次　同规格行共享排产和包装量，批次按单号去重。</p>
      <Grid heads={['批次','数量','状态','计划日期','柜码']} rows={[...l.plans,...l.kitPlans].map(b=>[b.number,b.qty,{active:'生产中',done:'已包装',stopped:'已撤销'}[b.phase]||b.phase,b.due,b.codes?.join(' ')])}/></>}
      {l.units.length>0&&<><p>逐柜履约</p><Grid heads={['柜码','钣金内单','C3 转序','成套收货','成套进度']} rows={l.units.map(v=>{
        const x=data.contracts.find(a=>a.id===v.internal);
        return [v.code,x?<button className="lc-link" onClick={()=>open(x)}>{x.number}</button>:v.internalNo,v.transferNo,v.received,stageLabel[v.stage]||'待处理']
      })}/></>}
      {!!l.lots.length&&<><p>库存分批</p><Grid heads={['入库来源','可用','已锁定','可用柜码']} rows={l.lots.map(x=>[x.number,x.available,x.held,x.codes.join(' ')])}/></>}
      {!!l.shipments.length&&<><p>签收与退货</p><Grid heads={['发货单','类型','净签收','时间','凭单']} rows={l.shipments.map(x=>[x.number,({standard:'普通发货',parts:'配件发货',direct:'外协直发',C2:'成套发货'})[x.route],x.qty,date(x.stamp),<button className="lc-link" onClick={()=>print([c,x,jobs.find(j=>j.id===x.id)])}>打印签收单</button>])}/></>}
      {!!l.movements.length&&<details><summary>调整流水 · {l.movements.length}</summary><Grid heads={['动作','数量','柜码','发生时间']} rows={l.movements.map(m=>[operations[m.kind]?.label||'分配转出',m.qty,m.code,date(m.stamp)])}/></details>}
    </section>)}
    {c.money&&<section className="lc-panel"><h2>对账与结算 <small>人民币元 · 仅内部登记</small></h2>
      <Stats rows={Object.entries(measures).map(([k,v])=>[v,fmt(c.money[k])])}/>
      <div className="lc-tools lc-gap">{c.actions.filter(k=>['statement','invoice','receive','void','offset'].includes(k)).map(k=>btn(k))}</div>
      {!!c.money.entries.length&&<Grid heads={['类别','凭证','金额','状态','关联凭证','时间','依据']} rows={c.money.entries.map(e=>[operations[e.kind].label,e.externalNo,fmt(e.amount),e.voided?'已冲销':e.unused?'余 '+fmt(e.unused):'已登记',e.details.reference,date(e.stamp),e.details.reason])}/>}
    </section>}
    <section className="lc-panel"><h2>审批与办理记录</h2><Jobs {...{jobs,show,data,people:boot.people}}/></section>
    {compare&&c.money&&<SampleCheck c={c} close={()=>check(false)}/>}
    {c.documents&&<section className="lc-panel"><h2>关联表单 <small>仅列出有权打开的单据</small></h2>
      <Grid heads={['表单','更新时间','状态','操作']} rows={c.documents.map(r=>[boot.forms.find(f=>f.id===r.form)?.title||r.form,date(r.updated),{active:'进行中',done:'已完成',stopped:'已撤销'}[r.phase]||r.phase,<button className="lc-link" onClick={()=>doc(r.id)}>打开 <ExternalLink size={13}/></button>])}/>
    </section>}
  </>
}
export default function Lifecycle({boot,route,navigate,admin,notify}){
  const [data,set]=useState(null),[error,err]=useState(''),[q,query]=useState(''),[type,filter]=useState(''),[status,choose]=useState('');
  const [box,show]=useState(null),[preview,print]=useState(null),[mode,tab]=useState('todo');
  const seq=useRef(0),focus=useRef(null);
  const refresh=useCallback(async()=>{
    const id=++seq.current;
    try{const next=await api('/life');if(id===seq.current){set(next);err('')}}
    catch(e){if(id===seq.current)err(e.message)}
  },[]);
  const sub=route.id,quote=sub.startsWith('q-')?sub.slice(2):'';
  useEffect(()=>{refresh();focus.current?.scrollTo(0,0);show(null);print(null)},[sub,refresh]);
  useEffect(()=>{
    const stream=new EventSource('/api/quote-changes');let timer;
    const update=()=>{clearTimeout(timer);timer=setTimeout(refresh,400)};
    stream.addEventListener('refresh',update);window.addEventListener('focus',update);
    return ()=>{seq.current++;stream.close();clearTimeout(timer);window.removeEventListener('focus',update)}
  },[refresh]);
  if(!data)return <main className="home-page">{error?<Issues items={[error]}/>:'正在读取履约数据…'}</main>;
  const {contracts,jobs}=data;
  const views=[['','合同台账',BriefcaseBusiness],['jobs','履约待办',ClipboardCheck],['warehouse','库存与退货',Boxes],['board','综合看板',ChartNoAxesCombined],...(admin?[['rules','审批分配',Settings2]]:[])];
  const active=views.some(([k])=>k===sub)||quote?'':sub;
  const detail=contracts.find(x=>x.id===active);
  const open=c=>navigate('life/'+c.id);
  const done=async result=>{
    show(null);notify(result.status==='done'?'已办结并更新台账':result.status==='open'?'已提交，待办已分配':jobStatus[result.status]);
    await refresh();
  };
  const todo=jobs.filter(tasks);
  const matches=(...ss)=>ss.filter(Boolean).join(' ').toLowerCase().includes(q.trim().toLowerCase());
  const list=contracts.filter(c=>quote?c.quote?.id===quote:(!status||phase(c)===status)&&(!type||c.kind===type)&&
    matches(c.number,c.description,c.buyer,c.quote?.number,...c.lines.flatMap(l=>[l.code,l.spec,l.name,...l.units.map(x=>x.code)])));
  const jobList=jobs.filter(j=>(mode==='all'||mode==='todo'&&tasks(j)||mode==='own'&&j.mine)&&matches(title(j),j.payload.product,contracts.find(c=>c.id===j.source)?.number));
  const keyLink=c=><button className="lc-link" onClick={()=>open(c)}>{c.number}</button>;
  return <main className="home-page lc" ref={focus}>
    <div className="lc-wrap">
      <div className="lc-row lc-top"><div><h1>{active?'履约详情':quote?'报价关联合同':'订单履约中心'}</h1><p>{boot.user.name}　·　本机持久试测库　·　报价「已下单」自动回写待核</p></div>
        <div className="lc-tools">
          {(active||quote)&&<button className="btn" onClick={()=>navigate('life')}><ArrowLeft size={15}/>合同台账</button>}
          {admin&&<button className="btn" onClick={()=>navigate('quotes/catalog')}>基础资料</button>}
          {can(boot,'quote')&&<button className="btn primary" onClick={()=>navigate('fill/quote')}><Plus size={15}/>发起报价</button>}
          <button className="btn" title="刷新" onClick={refresh}><RefreshCw size={15}/>刷新</button>
        </div>
      </div>
      <nav className="lc-tabs">{views.map(([key,name,I])=><button key={key} className={(!active&&sub===key||!key&&(active||quote))?'active':''} onClick={()=>{query('');filter('');choose('');navigate('life'+(key?'/'+key:''))}}><I size={16}/>{name}{key==='jobs'&&<b>{todo.length}</b>}</button>)}</nav>
      {error&&<Issues items={[error]}/>}
      {active?detail?<Detail key={detail.id} {...{c:detail,data,show,print,navigate,boot,open}}/>:<section className="lc-panel">暂未评审入账或无查看权限，请检查原表单的办理进度。</section>:
      sub==='rules'&&admin?<Routes {...{routes:data.routes,people:boot.people,refresh,notify}}/>:<>
        {!sub&&<section className="lc-panel lc-start"><div className="lc-row">
          <div><h2>业务入口</h2><p>按当前岗位显示。原流程待办请到工作台办理。</p></div>
          <div className="lc-tools">{[['a1-contract','A1 钣金登记'],['a2-assembly','A2 成套登记']].filter(([id])=>can(boot,id)).map(([id,label])=><button className="btn" key={id} onClick={()=>navigate('fill/'+id)}>{label}</button>)}
            {data.canAdd.map(kind=><button key={kind} className="btn" onClick={()=>show({kind})}>{operations[kind].label}</button>)}
            <button className="btn primary" onClick={()=>navigate('work')}>原流程待办 <ArrowRight size={14}/></button>
          </div>
        </div></section>}
        {!quote&&<div className="lc-tools lc-filter"><label><Search size={16}/><input type="search" placeholder={sub==='jobs'?'业务、单号或品名':'合同号、报价号、客户、产品或柜码'} value={q} onChange={e=>query(e.target.value)}/></label>
          {sub==='jobs'?<select aria-label="任务范围" value={mode} onChange={e=>tab(e.target.value)}><option value="todo">待我办理</option><option value="own">我发起的</option><option value="all">所有可见审批</option></select>:<>
          <select aria-label="订单类型" value={type} onChange={e=>filter(e.target.value)}><option value="">全部类型</option>{Object.entries(typeNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
          <select aria-label="当前状态" value={status} onChange={e=>choose(e.target.value)}><option value="">全部状态</option>{[...new Set(contracts.map(phase))].map(x=><option key={x}>{x}</option>)}</select></>}
          <small>共 {sub==='jobs'?jobList.length:list.length} 条</small>
        </div>}
        {sub==='board'?<Board {...{list,open}}/>:sub==='jobs'?<section className="lc-panel"><h2>履约待办 <small>变更、异常、维修、配件、备货与财务</small></h2>
          <Jobs {...{jobs:jobList,data,people:boot.people,show}}/></section>:
        sub==='warehouse'?<>
          <section className="lc-panel"><h2>实物与可用库存</h2><Grid heads={['来源','订单','产品','规格','单位','可用','锁定','实发','退货待处理']}
            rows={list.flatMap(c=>c.lines.map(l=>[typeNames[c.kind],keyLink(c),l.name,l.spec,l.unit,l.available,l.locked,l.outgoing,l.returned]))}/>
          </section>
          {data.parts&&<section className="lc-panel"><div className="lc-row"><h2>独立配件库</h2>{data.canAdd.includes('parts')&&<button className="btn" onClick={()=>show({kind:'parts'})}>配件入库</button>}</div><Grid heads={['配件编码','配件名称','结余']} rows={data.parts.filter(p=>matches(p.code,p.product)).map(p=>[p.code,p.product,p.qty])}/></section>}
          <section className="lc-panel"><h2>退货待处理库</h2><Grid heads={['订单','编码','柜码','退货数量','时间']} rows={list.flatMap(c=>c.lines.flatMap(l=>l.movements.filter(m=>m.kind==='return').map(m=>[keyLink(c),l.code,m.code,m.qty,date(m.stamp)])))}/></section>
        </>:<section className="lc-panel">
          <div className="lc-row"><h2>合同与订单</h2>{quote?<button className="lc-link" onClick={()=>navigate('record/'+quote)}>打开来源报价</button>:<small>评审通过后入账 · 点击单号查看明细与办理入口</small>}</div>
          <Grid heads={['合同 / 单号','类型','客户','状态','订货','净签收','合同额（元）','关联报价','更新日期','']} rows={list.map(c=>[keyLink(c),typeNames[c.kind],c.buyer,<Tag text={phase(c)}/>,amountByUnit(c,'qty'),amountByUnit(c,'signed'),fmt(c.total),
            c.quote?<button className="lc-link" onClick={()=>navigate('record/'+c.quote.id)}>{c.quote.number}</button>:null,date(c.updated).split(' ')[0],<button className="lc-link" onClick={()=>open(c)}>详情 →</button>])}
            empty={quote?'暂未找到已入账且有权查看的关联合同':contracts.length?'未找到符合条件的订单':'暂无可见订单。请先在基础资料中维护客户和供方，由销售发起合同并完成评审。'}/>
        </section>}
      </>}
      {box&&<Action {...{box,data,done,boot,close:()=>show(null)}}/>}
      {preview&&<Paper args={preview} close={()=>print(null)}/>}
    </div></main>
}
