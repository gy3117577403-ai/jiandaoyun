import React,{useState,useEffect} from 'react';
import {CabinetSelection} from './AssemblyPanel.jsx';
import {KIT_PLAN,KIT_IN,KIT_SHIP,KIT_OUT,codeList,kitStages} from '../shared/kit.js';
import {api,Issues} from './ui.jsx';
import './production.css';
import './kit.css';

function setReceipt(v,r,prior){
  const keep=!r.assembly&&!prior?.assembly;
  return {...v,_kitRef:r.key,receipt:r.receipt,sheetOrder:r.sheetOrder,sheetProduct:r.sheetProduct,
    receivedAt:r.receivedAt,received:r.received,job:r.job,purchaseNo:r.purchaseNo,internalCode:r.internalCode,
    itemCode:r.itemCode,unit:r.unit,name:r.name,cabinet:r.cabinet,spec:r.spec,
    contract:keep?v.contract:r.contract||'',customer:keep?v.customer:r.assembly?r.customer:'',product:keep?v.product:r.product||'',
    quantity:r.assembly?String(r.codes.length):'',codes:r.assembly?r.codes.join('\n'):''};
}
const unique=values=>[...new Set(values)];
function manifest(rows){
  const products=unique(rows.map(c=>c.product));
  return products.map(k=>{
    const list=rows.filter(c=>c.product===k),first=list[0];
    return [k,first.name,first.cabinet,first.spec,list.length+' '+(first.unit||'台'),list.map(c=>c.code).join('、')].join(' · ');
  }).join('\n');
}
function setOutbound(v,s){
  return {...v,_kitRef:s.id,shipment:s.number,contract:s.contract,customer:s.customer,product:unique(s.rows.map(r=>r.product)).join('、'),
    warehouse:unique(s.rows.map(r=>r.warehouse)).join('、'),codes:'',quantity:''};
}
function Tags({items}){
  return <div className="kit-tags">{items.map((v,i)=><span key={v+i}>{v}</span>)}</div>;
}
function KitPicker({doc,values:v,change,route,busy}){
  const [rows,put]=useState(null),[err,fail]=useState(''),[query,search]=useState(''),[rev,refresh]=useState(0);
  const plan=doc.form===KIT_PLAN,out=doc.form===KIT_OUT,inbound=doc.form===KIT_IN;
  const ids=codeList(v.codes);
  const dup=ids.length!==unique(ids).length;
  useEffect(()=>{
    let live=true;put(null);fail('');
    api('/kit/options/'+doc.form).then(r=>{
      if(!live)return;put(r);
      if(!doc.id&&route.task&&!rev&&!v._kitRef&&(plan||out)){
        const hit=r.find(x=>(plan?x.key:x.id)===route.task);
        if(hit)change(plan?setReceipt(v,hit):setOutbound(v,hit));
        else fail('该来源已不再可选，请刷新列表。');
      }
    }).catch(e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[doc.id,doc.rev,doc.form,rev]);
  const list=rows||[];
  const source=list.find(r=>(plan?r.key:r.id)===v._kitRef);
  const options=out?(source?.rows||[]):list;
  const byCode=new Map(options.map(c=>[c.code,c]));
  const selected=unique(ids).map(k=>byCode.get(k)).filter(Boolean);
  useEffect(()=>{
    if(plan||!rows||busy||out&&!source)return;
    const next={quantity:selected.length?String(selected.length):''};
    if(!out){
      next.contract=selected[0]?.contract||'';
      next.customer=selected[0]?.customer||'';
      next.product=unique(selected.map(r=>r.product)).join('、');
      if(!inbound)next.manifest=manifest(selected);
    }
    if(Object.entries(next).some(([k,val])=>String(v[k]??'')!==val))change({...v,...next});
  },[rows,v.codes,v._kitRef,busy]);
  const problems=err?[err]:[];
  if(dup)problems.push('存在重复柜码，请逐台核对。');
  if(plan&&source&&Number(v.quantity)>Number(source.available))problems.push('本批超过转收剩余可下单数');
  if(plan&&source?.assembly&&ids.some(k=>!source.codes.includes(k)))problems.push('所选柜码已占用或不属于该 C3 批次，请核对。');
  if(plan&&v.quantity&&Number(v.quantity)!==ids.length)problems.push('下单数量与柜子编码数不一致');
  if(!plan&&rows&&ids.length){
    const bad=ids.filter(k=>!byCode.has(k));
    if(bad.length)problems.push('请核对不在当前清单中的柜码 '+bad.slice(0,6).join('、'));
    if(unique(selected.map(c=>c.contract)).length>1)problems.push('一张单据只能选择一个成套合同');
    if(out&&selected.length!==options.length)problems.push('请逐台扫码，尚未核对 '+(options.length-selected.length)+' 台');
  }
  const listRows=options.filter(c=>!plan&&[c.contract,c.planNo,c.product,c.name,c.spec,c.code,c.warehouse].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function selectRow(c,checked){
    const codes=checked?[...ids,c.code]:ids.filter(k=>k!==c.code);
    change({...v,codes:codes.join('\n')});
  }
  return <section className="pp-panel kit-pick">
    <div className="kit-pick-head"><strong>{plan?'选择钣金转收行':out?'按发货单核对成套出库':inbound?'已包装待入库':'从可用成套库存选柜'}</strong>
      <button className="text-btn" disabled={busy} onClick={()=>refresh(r=>r+1)}>刷新来源</button></div>
    <Issues items={problems}/>
    {!rows&&!err?<p>正在核对来源…</p>:!list.length?<p className="kit-warn">{plan?'暂无可投产转收行。请核对 C1 收货，或 A2 设计与 C3 收货确认。':out?'暂无待核对的发货单，请先完成物流安排。':inbound?'暂无已完成包装的柜子。':'当前无可用柜子。请先核对包装和成品入库。'}</p>:
      plan||out?<label>{plan?'转收单与产品编码':'成套发货单'}
        <select aria-label={plan?'选择钣金转收行':'选择成套发货单'} value={v._kitRef||''} disabled={busy||!!doc.id}
          onChange={e=>{const r=list.find(x=>(plan?x.key:x.id)===e.target.value);if(r)change(plan?setReceipt(v,r,source):setOutbound(v,r))}}>
          <option value="" disabled>请选择</option>
          {list.map(x=>plan?<option key={x.key} value={x.key} disabled={Number(x.available)<=0}>
            {x.assembly?'C3':'C1'} · {x.receipt} · {x.sheetProduct} · {x.name} · 剩余 {x.available} {x.unit}</option>:
            <option key={x.id} value={x.id}>{x.number} · {x.contract} · {x.rows.length} 台</option>)}
        </select>
      </label>:<input type="search" aria-label="筛选柜子" placeholder="合同号、产品、柜子编码" value={query} onChange={e=>search(e.target.value)}/>}
    {plan&&source&&<><p>{source.sheetOrder} · {source.sheetProduct} · {source.spec}　转收 {source.received}，已排 {source.planned}，可下单 {source.available} {source.unit}</p>
      <Tags items={source.lots.map(l=>l.number+' × '+l.quantity)}/>
      {source.assembly?<><p>成套设计及 C3 收货已完成。请按该批次的柜码下单，合同与产品须和来源一致。</p>
        <CabinetSelection codes={source.codes} selected={ids} disabled={busy}
          onChange={list=>change({...v,codes:list.join('\n'),quantity:String(list.length||'')})}/></>:
        <p>请核对成套合同、需方及产品信息。柜码逐台登记，当前已录入 {ids.length} 个。</p>}</>}
    {!plan&&!!options.length&&<>
      <p>{out?'请在下方「扫描出库」逐台输入，核对清单必须完整。':'按同一成套合同勾选，或在下方输入柜码。'} 已匹配 {selected.length} 台。</p>
      <div className="pp-scroller"><table className="pp-lines"><thead><tr>
        <th>{out?'核对':'选择'}</th><th>柜子编码</th><th>成套合同 / 产品</th><th>名称 / 规格</th><th>{inbound?'生产单':'成品仓库'}</th></tr></thead>
        <tbody>{listRows.map(c=>{
          const picked=ids.includes(c.code);
          return <tr key={c.code} className={picked?'selected':''}>
            <td>{out?(picked?'已核':'未核'):<input type="checkbox" aria-label={'选择柜子 '+c.code} checked={picked}
              disabled={busy||!picked&&!!selected.length&&selected[0].contract!==c.contract} onChange={e=>selectRow(c,e.target.checked)}/>}</td>
            <td>{c.code}</td><td>{c.contract} · {c.product}</td><td>{c.name} · {c.spec}</td><td>{inbound?c.planNo:c.warehouse}</td></tr>;
        })}</tbody>
      </table></div>
    </>}
    {doc.node==='revise'&&v.reason&&<p className="kit-warn">审批退回 · {v.reason}</p>}
  </section>;
}

export default function KitPanel(props){
  const {doc,values:v,navigate}=props;
  const stage=doc.permissionNode?.id;
  if(doc.canAct&&['start','revise'].includes(stage))return <KitPicker {...props}/>;
  return <section className="pp-panel kit-pick">
    <div className="kit-pick-head"><strong>{v.number} · {v.contract} · {v.quantity} 台</strong>
      <button className="text-btn" onClick={()=>navigate('kit/records')}>成套单据 →</button></div>
    <Tags items={codeList(v.codes)}/>
    {doc.form===KIT_PLAN&&<>
      {v.reworkNote&&<p className="kit-warn">最近退回 · {v.reworkNote}</p>}
      <p>{kitStages.map(([id,t])=>t+' '+(v[id+'At']?.replace('T',' ')||'未完成')).join('　/　')}</p>
    </>}
    {doc.form===KIT_SHIP&&doc.canAct&&stage==='load'&&<p className="kit-warn">{v.postedAt?'只补正装车信息，保留首次实发记录。':
      doc.kitGate==='ready'?'仓管已核对全部柜码，请核实本次装车清单。':'等待成套仓管确认出库核对。核对后刷新状态，装车时才扣成套库存。'}</p>}
    {doc.kitGate==='waiting'&&<button className="btn" type="button" onClick={props.refreshDoc}>刷新出库核对状态</button>}
    {doc.form===KIT_SHIP&&doc.canAct&&stage==='logistics'&&<p>安排完成后仓管按柜码核对。公司车辆还会同时派发司机待办。</p>}
    {doc.form===KIT_OUT&&<p>此步骤只确认出库清单。装车确认后才记实发，钣金库存不会重复扣减。</p>}
    {doc.form===KIT_IN&&<p>请核对仓库和所有柜码，确认后计入成套可用库存。</p>}
  </section>;
}
