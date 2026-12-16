import React,{useState,useEffect} from 'react';
import Decimal from 'decimal.js';
import {localLoad,issueNodes,shipRoute,routeNames} from '../shared/shipping.js';
import {api,Issues,Dialog} from './ui.jsx';
import './production.css';
import './stock.css';

const Exact=Decimal.clone({precision:80});
export const shipButtons={start:'提交发货申请',revise:'重新提交发货申请',approve:'提交审批',plan:'确认发货计划',
  directPlan:'确认直发计划',logistics:'提交物流安排',drive:'确认出车',load:'确认装车出库',directLoad:'确认直发',
  kitReceipt:'确认收货出库',deliver:'确认送达',directDeliver:'确认直发送达',archive:'确认归档',directArchive:'确认归档'};
export function ShippingRule({schema,onChange,onClose}){
  const [rule,set]=useState(schema.shipping);
  return <Dialog title="发货与出库规则" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" onClick={()=>{onChange({...schema,shipping:rule});onClose()}}>应用到设计稿</button>
  </>}>
    <div className="pp-settings">
      <h3>C1 钣金外部订单发货 · V28</h3>
      {Object.entries({enabled:'允许按订单余量发起新申请',direct:'允许外协厂家直发，仅计订单实发',
        kit:'允许外部钣金转成套，收货确认时扣减本仓',writePlan:'按合同号、名称、柜型和规格回写同组计划发货时间'}).map(([k,v])=>
          <label key={k}><input type="checkbox" checked={rule[k]} onChange={e=>set({...rule,[k]:e.target.checked})}/>{v}</label>)}
      <p>提交占用订单余量。回到申请或修改节点时释放。装车或转成套收货前，按产品编码及入库先后锁定实物。确认后只允许补正信息，保留首次实发流水。</p>
      <p>按要求到货月份编 BJFH 号。调整待发设备未启用。负责人和回退在节点中设置，发布后只影响新单。</p>
    </div>
  </Dialog>;
}
export function previewShipment(values){
  if(!values.dispatchItems?.length)return values;
  let sum=new Exact(0);
  try{
    const dispatchItems=values.dispatchItems.map(l=>{
      if(l.price==null)return l;
      const subtotal=new Exact(l.quantity||0).times(l.price).toFixed(2);
      sum=sum.plus(subtotal);
      return {...l,subtotal};
    });
    return {...values,dispatchItems,shipTotal:sum.toFixed(2),planDate:values.requestedAt?.slice(0,10)||''};
  }catch{return values}
}
export function ShippingLines({rows,cols,render}){
  const primary=['productCode','name','spec','ordered','sent','quantity','unit','price','subtotal','lineNote','actual','batchNumber'];
  const main=primary.map(id=>cols.find(c=>c.id===id)).filter(Boolean);
  const detail=cols.filter(c=>!primary.includes(c.id));
  if(!rows.length)return <div className="si-empty">从上方选择订单及产品编码。</div>;
  return <div className="si-lines">{rows.map((row,i)=><section key={row._row}>
    <div className="si-fields">{main.map(c=><div key={c.id} className={c.id==='quantity'?'si-qty':''}>
      <small>{c.label}</small>{render(c,row,i)}
    </div>)}</div>
    {!!detail.length&&<details><summary>第 {i+1} 行 · 规格、包装和编号</summary>
      <dl>{detail.map(c=><div key={c.id}><dt>{c.label}</dt><dd>{row[c.id]||'—'}</dd></div>)}</dl></details>}
  </section>)}</div>;
}
function select(values,items){
  const old=new Map((values.dispatchItems||[]).map(r=>[r._row,r]));
  return {...values,orderNo:'',customer:'',description:'',...items[0]?.header,
    _shippingRef:Object.fromEntries(items.map(o=>[o.key,o.stamp])),
    dispatchItems:items.map(o=>({...o.fields,_row:o.key,quantity:old.get(o.key)?.quantity??'',
      lineNote:old.get(o.key)?.lineNote??''}))};
}
function Picker({doc,values,change,route,busy}){
  const [options,set]=useState(null),[order,pick]=useState(values.orderNo||''),[rev,reload]=useState(0),[err,fail]=useState('');
  const rows=values.dispatchItems||[];
  useEffect(()=>{
    let active=true;fail('');set(null);
    api('/shipping/options'+(doc.id?'?doc='+doc.id:'')).then(list=>{
      if(!active)return;
      set(list);
      if(!doc.id&&!rev&&route.task&&!rows.length){
        const item=list.find(x=>x.key===route.task);
        if(item){pick(item.header.orderNo);change(select(values,[item]))}
        else fail('该行已不可申请，请重新选择。');
      }
    }).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[doc.id,doc.rev,rev]);
  const all=options||[],choices=all.filter(o=>o.header.orderNo===order);
  const selected=rows.map(l=>choices.find(c=>c.key===l._row)).filter(Boolean);
  const stale=options&&rows.some(l=>!selected.some(o=>o.key===l._row&&o.stamp===values._shippingRef?.[l._row]));
  const issues=err?[err]:[];
  if(values.direct==='yes'&&values.kit==='yes')issues.push('外协直发与转成套不能同时选中');
  for(const r of rows){
    const o=choices.find(x=>x.key===r._row);
    if(o&&Number(r.quantity)>Number(o.available))issues.push(r.productCode+' 最多可申请 '+o.available+' '+r.unit);
  }
  return <section className="pp-panel si-picker">
    <div className="pp-row"><strong>按订单余量申请发货</strong>
      <button className="text-btn" disabled={busy} onClick={()=>reload(r=>r+1)}>刷新可申请量</button></div>
    <Issues items={issues}/>
    {doc.node==='revise'&&values.reason&&<div className="pp-notice">不同意发货原因　{values.reason}</div>}
    {options===null&&!err?<p>正在核对待发订单…</p>:!all.length?<p>暂无可申请的外部钣金订单。</p>:
      <div className="pp-select"><label>选择钣金订单<select aria-label="选择钣金订单" value={order} disabled={!!doc.id||busy}
        onChange={e=>{pick(e.target.value);change(select(values,[]))}}>
        <option value="">请选择外部订单</option>
        {[...new Map(all.map(o=>[o.header.orderNo,o.header.customer]))].map(([no,name])=><option key={no} value={no}>{no} · {name}</option>)}
      </select></label></div>}
    {!!choices.length&&<div className="pp-scroller"><table className="pp-lines"><thead><tr>
      {['选择','产品编码 / 规格','订货量','已发','待发占用','本仓可用','可申请'].map(t=><th key={t}>{t}</th>)}
    </tr></thead><tbody>{choices.map(o=>{
      const picked=selected.includes(o);
      return <tr key={o.key} className={picked?'selected':''}><td><input type="checkbox" checked={picked}
        aria-label={'选择 '+o.fields.productCode} disabled={busy||!picked&&Number(o.available)<=0}
        onChange={e=>change(select(values,e.target.checked?[...selected,o]:selected.filter(x=>x!==o)))}/></td>
        <td>{o.fields.productCode}<small>{o.fields.name} · {o.fields.spec}</small></td>
        <td>{o.fields.ordered}</td><td>{o.fields.sent}</td><td>{o.reserved}</td><td>{o.onHand}</td>
        <td><b>{o.available} {o.fields.unit}</b></td></tr>;
    })}</tbody></table></div>}
    {stale&&<p className="pp-notice">来源已更新，请核对后重新选择。<button className="text-btn" onClick={()=>change(select(values,selected))}>采用最新明细</button></p>}
    <p>已选 {rows.length} 行。可以先申请再入库，提交后占用订单余量。{values.direct==='yes'?'外协直发不扣本仓。':'发货前须锁定足量实物。'}
      {doc.schema.shipping.writePlan&&selected.some(o=>o.count>1)&&' 同规格多行共用计划日期，数量按编码分别统计。'}</p>
    {doc.values?.shipNo&&values.requestedAt?.slice(0,7)!==doc.values.requestedAt?.slice(0,7)&&
      <p className="pp-notice">要求到货月份改变后将重新取号，旧号不再复用。</p>}
  </section>;
}

function LockPanel({doc,busy,action}){
  const [info,set]=useState(),[rev,refresh]=useState(0),[error,fail]=useState('');
  useEffect(()=>{
    let active=true;set(null);fail('');
    api('/shipping/lock/'+doc.id).then(v=>{if(active)set(v)}).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[doc.id,doc.rev,rev]);
  const missing=info?.rows.some(l=>Number(l.missing)>0);
  return <section className="pp-panel">
    <div className="pp-row"><strong>{info?.locked?'实物已锁定':'核对出库批次'}</strong>
      {!info?.locked&&<button className="text-btn" onClick={()=>refresh(x=>x+1)}>刷新库存</button>}</div>
    {error&&<Issues items={[error]}/>}
    {info&&<div className="pp-scroller"><table className="pp-lines"><thead><tr><th>产品编码</th><th>本次发货</th>
      {!info.locked&&<><th>本仓可用</th><th>缺口</th></>}<th>{info.locked?'已锁批次':'预计分配批次'}</th></tr></thead>
      <tbody>{info.rows.map(r=><tr key={r.product}><td>{r.product}</td><td>{r.quantity} {r.unit}</td>
        {!info.locked&&<><td>{r.available}</td><td className={Number(r.missing)>0?'pilot-urgent':''}>{r.missing}</td></>}
        <td>{r.batchNumber||'—'}</td></tr>)}</tbody></table></div>}
    {info?.locked?<p>核对批次后再确认。回退上一步会解锁本仓实物，订单仍按申请量占用。</p>:
      <div className="pp-row"><p>{missing?'请先补足对应编码的入库量，整单暂不能锁定。':'按实际入库先后分配，同规格不能跨编码替代。锁定后才可确认。'}</p>
        <button className="btn primary" disabled={!info||busy||missing} onClick={()=>action('save',{shippingLock:true})}>锁定本单库存</button></div>}
  </section>;
}
const tips={approve:'核对收货要求、明细及金额。不同意时填写原因，释放订单占用并退回原申请人修改。',
  logistics:'公司车辆需指定车号和驾驶员，提交后并行派发装车和出车待办。第三方物流请登记物流信息。',
  drive:'本待办确认出车安排。装车岗位独立办理实物出库。',directLoad:'核对直发清单。确认后更新订单实发数量，不扣本仓库存。',
  directPlan:'由申请人确认外协直发计划，本仓库存保持不变。',plan:'确认装车时间与到货计划，后续按发货方式流转。',
  deliver:'核对送达时间。退回装车只能补正记录，已记实发保留。',directDeliver:'确认直发送达时间，不重复记发货数量。',
  archive:'财务确认回单已收到并存档，可附扫描件。',directArchive:'财务核对直发回单并存档。'};
export function ShippingPanel(props){
  const {doc,navigate,values}=props;
  const stage=doc.permissionNode?.id;
  if(doc.canAct&&issueNodes.includes(stage))return <Picker {...props}/>;
  if(doc.canAct&&localLoad.includes(stage)&&!doc.shipping?.posted)return <LockPanel {...props}/>;
  const guide=doc.shipping?.posted&&['load','directLoad'].includes(stage)&&doc.canAct?
    '本次只补正装车信息，保留首次实发流水，不再扣减库存。':doc.canAct?tips[stage]:doc.phase==='done'?
    '本单流程已完成。':doc.shipping?.posted?'已计实发，后续补正不重复扣库。':doc.shipping?.held?'已占用订单余量，尚未记实发。':'当前没有占用订单余量。';
  return <section className="pp-panel"><div className="pp-row"><strong>{values.shipNo} · {routeNames[shipRoute(values)]}</strong>
    <button className="text-btn" onClick={()=>navigate('shipping/records')}>查看发货单 →</button></div>
    <p>{guide}</p></section>;
}
