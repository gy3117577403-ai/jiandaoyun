import React,{useEffect,useState} from 'react';
import {cutCodes} from '../shared/assembly.js';
import {CabinetSelection} from './AssemblyPanel.jsx';
import Decimal from 'decimal.js';
import {Dialog,Issues,api} from './ui.jsx';
import './stock.css';
const Qty=Decimal.clone({precision:80});

export function StockRule({schema,onChange,onClose}){
  const [rule,set]=useState(schema.receipt);
  return <Dialog title="成品入库规则" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" onClick={()=>{onChange({...schema,receipt:rule});onClose()}}>应用到设计稿</button>
  </>}>
    <div className="pp-settings">
      <h3>{schema.title} · V25</h3>
      {rule.internal&&<p>内部库存独立核算。仅可勾选本批包装柜码，实收必须是申请的子集。未收柜码回到原批次，已收柜码可由 C3 锁定并在成套收货时扣库。</p>}
      <label><input type="checkbox" checked={rule.enabled} onChange={e=>set({...rule,enabled:e.target.checked})}/>允许按已包装批次新建入库申请</label>
      <label><input type="checkbox" checked={rule.amend} onChange={e=>set({...rule,amend:e.target.checked})}/>仓库确认前允许原申请人修改数量并重新预占</label>
      <p>在发布权限中配置发起和查看岗位，在入库确认节点设置负责人及回退。选择产品编码后，按批次余量和编码订货余量双重校验。</p>
      <p>单号按 BJRK + 年月 + 三位序号生成。申请预占，退回释放。确认按实收记账并抄送商务负责人和销售服务中心总监。旧单沿用原版本。</p>
      <p>只启用有订单编号的入库路径。入库时间和确认人由本次实际办理记录生成。</p>
    </div>
  </Dialog>;
}

// Render the original subform columns with quantity and batch kept together.
// Only the columns passed by Runtime (after field permissions) may be shown.
export function StockLines({internal,cols,rows,editing,quantity}){
  const shortlist=['planNumber','product','productName','specification','unitName',...(internal?['requestedCodes','unitCodes']:[]),'requested','quantity','actual','unitPrice','lineTotal'];
  const main=shortlist.filter(k=>!editing||!['actual',...(editing==='start'?['requested','requestedCodes']:[])].includes(k))
    .map(k=>cols.find(c=>c.id===k)).filter(Boolean);
  const details=cols.filter(c=>!shortlist.includes(c.id)&&!['unitCodes','requestedCodes'].includes(c.id));
  if(!rows.length)return <p className="si-empty">从上方选择已包装批次和产品编码。</p>;
  return <div className="si-lines">{rows.map((r,i)=><section key={r._row}>
    <div className="si-fields">{main.map(f=><div key={f.id} className={f.id==='quantity'?'si-qty':''}>
      <small>{f.id==='quantity'&&editing==='receive'?'实收数量':f.label}</small>
      {f.id==='quantity'&&editing&&!internal?quantity(f,r,i):<span>{(['unitCodes','requestedCodes'].includes(f.id)?cutCodes(r[f.id]).join('、'):r[f.id])||'—'}</span>}
    </div>)}</div>
    {!!details.length&&<details><summary>第 {i+1} 行 · 工装、采购及其他明细</summary>
      <dl>{details.map(f=><div key={f.id}><dt>{f.label}</dt><dd>{r[f.id]||'—'}</dd></div>)}</dl></details>}
  </section>)}</div>;
}

function UnitList({values,change,busy,sources}){
  const rows=values.receiptItems||[];
  return rows.map((row,i)=>{
    const codes=sources?sources.get(row._row)?.unitCodes:cutCodes(row.requestedCodes);
    if(!codes)return null;
    const selected=cutCodes(row.unitCodes);
    return <div className="kit-pick" key={row._row}>
      <strong>{row.planNumber} · {sources?'申请入库':'本次实收'}</strong>
      <CabinetSelection codes={codes} selected={selected} disabled={busy} onChange={list=>change({...values,
        receiptItems:rows.map((r,j)=>i===j?{...r,unitCodes:list.join('\n'),quantity:String(list.length)}:r)})}/>
    </div>;
  });
}

function pick(values,items){
  const first=items[0],was=new Map((values.receiptItems||[]).map(row=>[row._row,row]));
  return {...values,orderNo:'',orderType:'',assemblyNumber:'',customer:'',businessOwner:'',brief:'',...first?.header,
    _stockRef:Object.fromEntries(items.map(o=>[o.key,o.stamp])),
    receiptItems:items.map(o=>{
      const old=was.get(o.key),item={...o.fields,_row:o.key,quantity:old?.quantity??''};
      if(!o.internal)return item;
      const codes=cutCodes(old?.unitCodes).filter(k=>o.unitCodes.includes(k));
      return {...item,quantity:String(codes.length||''),unitCodes:codes.join('\n')};
    })};
}
function StockPicker({doc,values,change,route,busy}){
  const [options,set]=useState(null),[order,choose]=useState(values.orderNo||'');
  const [error,fail]=useState(''),[revision,refresh]=useState(0);
  const rows=values.receiptItems||[];
  useEffect(()=>{
    let active=true;set(null);fail('');
    api('/stock/options'+(doc.id?'?doc='+doc.id:'')).then(list=>{
      if(!active)return;
      set(list);
      if(!doc.id&&!revision&&route.task&&!rows.length){
        const hit=list.find(o=>o.key===route.task);
        if(hit){choose(hit.header.orderNo);change(pick(values,[hit]))}
        else fail('该批次已无可用数量，请重新选单。');
      }
    }).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[doc.id,doc.rev,revision]);
  const all=options||[],available=all.filter(o=>o.header.orderNo===order);
  const byId=new Map(all.map(o=>[o.key,o])),ids=new Set(rows.map(l=>l._row));
  const current=rows.map(l=>byId.get(l._row)).filter(Boolean);
  const stale=!!options&&rows.some(l=>!byId.has(l._row)||byId.get(l._row).stamp!==values._stockRef?.[l._row]||
    cutCodes(l.unitCodes).some(c=>!byId.get(l._row).unitCodes?.includes(c)));
  const warning=[];
  const used=new Map();
  for(const row of rows){
    const item=byId.get(row._row);
    if(!item||!row.quantity)continue;
    try{
      for(const [k,title,limit] of [[item.batch,item.fields.planNumber,item.byBatch],[item.line,item.fields.product,item.byLine]]){
        const sum=(used.get(k)||new Qty(0)).plus(row.quantity);used.set(k,sum);
        if(sum.gt(limit))warning.push(title+' 所选合计 '+sum.toFixed()+'，可入库 '+limit+' '+item.fields.unitName);
      }
    }catch{warning.push('请核对入库数量')}
  }
  return <section className="pp-panel si-picker">
    <div className="pp-row"><strong>选择包装批次和产品编码</strong>
      <button className="text-btn" disabled={busy} onClick={()=>refresh(x=>x+1)}>刷新可入库量</button></div>
    <Issues items={[...(error?[error]:[]),...warning]}/>
    {options===null&&!error?<p>正在核对已包装数量及预占…</p>:!all.length?<p>暂无可入库批次。请先完成成品包装，或检查其他申请的占用。</p>:
      <div className="pp-select"><label>选择钣金订单<select aria-label="选择钣金订单" value={order} disabled={!!doc.id||busy}
        onChange={e=>{choose(e.target.value);change(pick(values,[]))}}>
        <option value="">请选择钣金订单</option>
        {[...new Set(all.map(o=>o.header.orderNo))].map(n=><option key={n} value={n}>{all.find(o=>o.header.orderNo===n).internal?'内部 · ':''}{n} · {all.find(o=>o.header.orderNo===n).header.customer}</option>)}
      </select></label></div>}
    {!!available.length&&<div className="pp-scroller"><table className="pp-lines">
      <thead><tr>{['选择','包装批次 / 产品编码','名称 / 规格','批次余量','编码余量','本行上限'].map(x=><th key={x}>{x}</th>)}</tr></thead>
      <tbody>{available.map(o=><tr key={o.key} className={ids.has(o.key)?'selected':''}>
        <td><input type="checkbox" aria-label={'选择 '+o.fields.planNumber+' '+o.fields.product} checked={ids.has(o.key)}
          disabled={busy||(!ids.has(o.key)&&!(Number(o.available)>0))} onChange={e=>change(pick(values,e.target.checked?[...current,o]:current.filter(v=>v.key!==o.key)))}/></td>
        <td>{o.fields.planNumber}<small>{o.fields.product}</small></td><td>{o.fields.productName}<small>{o.fields.specification}</small></td>
        <td>{o.byBatch} / {o.packed}</td><td>{o.byLine} / {o.fields.ordered}</td><td><b>{o.available} {o.fields.unitName}</b></td>
      </tr>)}</tbody></table></div>}
    {stale&&<div className="pp-notice" role="alert">来源已变化，请重新核对。<button className="text-btn" onClick={()=>change(pick(values,current))}>采用最新明细</button></div>}
    {values.orderType==='内部订单'?<>
      <p>勾选本批柜码，数量自动带入。提交后预占，退回释放。仓库实收后才可转序。</p>
      {!stale&&<UnitList {...{values,change,busy}} sources={byId}/>}
    </>:<p>同一批次的编码共享包装余量。同一编码跨批的入库总量不能超过订货量。已选 {rows.length} 行，请在入库明细填数量。提交后预占，退回释放。</p>}
  </section>;
}
export function StockPanel(props){
  const {doc,navigate,values}=props;
  const internal=values.orderType==='内部订单';
  if(doc.canAct&&doc.permissionNode?.id==='start')return <StockPicker {...props}/>;
  const done=doc.phase==='done',pending=doc.phase==='active'&&doc.node==='receive';
  const notice=doc.phase==='draft'?['入库申请未提交','当前没有预占，提交申请后再核对可入库量。']:
    pending?['等待仓库确认','申请量已预占，尚未记库存。文员可从入库单列表查看允许修改的单据。']:
    ['入库单','请在入库单列表查看可用操作。'];
  return <section className="pp-panel">
    <div className="pp-row"><strong>{done?'已确认入库':doc.canAct?'核对实收数量':notice[0]}</strong>
      <button className="text-btn" onClick={()=>navigate('stock/records')}>查看入库单 →</button></div>
    {doc.canAct&&internal&&<UnitList {...props}/>}
    <p>{done&&internal?'实收柜码已记入内部库存，可在 C3 申请转序。':doc.canAct&&internal?
      '仅保留实收的柜码，取消勾选的柜码将释放。整单未到请退回。切换至「入库确认」勾选确认后提交。':done?'已按各行实收数量记入库存，同组数量不重复相加。':doc.canAct?
      '在「入库申请」核对各行，按实收修改数量。部分到货可将未收行填 0，整单未到请退回。切换至「入库确认」勾选确认后提交。如需更换批次或编码，请退回申请。':
      notice[1]}</p>
  </section>;
}
