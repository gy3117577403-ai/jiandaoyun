import React,{useEffect,useState} from 'react';
import {api,Issues} from './ui.jsx';
import {selectedRows,designStateText} from '../shared/design-confirm.js';
import './design-work.css';

export default function DesignPicker({doc,values,change,route,busy,people}){
  const [list,setList]=useState([]),[error,fail]=useState(''),[refresh,reload]=useState(0),[waiting,wait]=useState(true);
  const [target,choose]=useState(values._design?.source||route.task||'');
  const selected=values.designLines||[],ids=new Set(selected.map(l=>l._row));
  const ref=values._design,rule=doc.schema.designSync;
  const order=list.find(o=>o.source===target);
  const stale=!!ref&&(!order||ref.rev!==order.rev);
  const eligible=order?.lines.filter(l=>l.eligible)||[];
  const keys=new Set(eligible.filter(l=>ids.has(l.id)).map(l=>l.key));
  const linked=order?.lines.filter(l=>rule.match==='group'&&keys.has(l.key)&&!ids.has(l.id))||[];
  const returned=doc.history?.findLast(h=>h.action==='手动回退');
  useEffect(()=>{
    let valid=true;
    wait(true);fail('');
    api('/design-orders?version='+doc.version).then(rows=>{if(valid)setList(rows);})
      .catch(e=>{if(valid)fail(e.message);}).finally(()=>{if(valid)wait(false);});
    return ()=>{valid=false;};
  },[doc.version,refresh]);
  function update(o,next,previous=selected){
    change({...values,...selectedRows(o,next,previous),_design:{source:o.source,rev:o.rev,ack:false}});
  }
  function switchOrder(e){
    const source=e.target.value;
    if(selected.length&&!window.confirm('切换订单将清空所选明细和未保存的图纸，继续？'))return;
    choose(source);
    const next=list.find(o=>o.source===source);
    if(next)update(next,[],[]);
  }
  return <section className="dc-pick">
    {returned&&<div className="dc-alert">主管退回 · {returned.comment}</div>}
    <div className="dc-strip"><strong>完成设计选择明细</strong>
      <button className="text-btn" disabled={busy||waiting} onClick={()=>reload(n=>n+1)}>刷新选单</button></div>
    <Issues items={error?[error]:[]}/>
    {waiting?<p role="status">核对指派与订单进度…</p>:!error&&<>
      <label className="dc-order">钣金订单编号
        <select value={target} disabled={busy||!!doc.id} onChange={switchOrder}>
          <option value="" disabled>选择待设计订单</option>
          {target&&!order&&<option value={target} disabled>{values.number||'原订单'} · 已不在可选范围</option>}
          {list.map(o=><option key={o.source} value={o.source}>{o.type} · {o.number}　{o.description} · {o.lines.filter(l=>l.eligible).length} 行可确认</option>)}
        </select></label>
      {!list.length&&<p>当前没有可确认的订单。请检查技术主管是否已提交分配，以及产品是否仍需设计。</p>}
      {stale&&<div className="dc-alert">选单或进度已变化，请重新核对。
        {order&&<button className="text-btn" disabled={busy} onClick={()=>{
          if(window.confirm('重新读取将清空本页明细输入，已保存的草稿不受影响。继续？'))update(order,[],[]);
        }}>按最新订单重选</button>}</div>}
      {order&&<>
        <p>指定技术负责人　{people.find(p=>p.id===order.owner)?.name||'—'}　　 要求完成　{order.due?.slice(0,10)||'未设日期'}
          {order.notes&&<span>　　 注意事项　{order.notes}</span>}</p>
        <div className="dc-scroll"><table className="pilot-table"><thead><tr><th>
          <input type="checkbox" aria-label="全选待设计行" disabled={busy||stale||!eligible.length}
            checked={!!eligible.length&&eligible.every(l=>ids.has(l.id))}
            onChange={e=>update(order,e.target.checked?eligible.map(l=>l.id):[])}/></th>
          <th>产品编码</th><th>名称 / 柜型</th><th>原规格</th><th>数量</th><th>计划日期</th><th>设计进度</th></tr></thead>
          <tbody>{order.lines.map(l=><tr key={l.id} className={ids.has(l.id)?'dc-chosen':linked.includes(l)?'dc-peer':''}>
            <td><input type="checkbox" aria-label={'选择 '+l.code} checked={ids.has(l.id)} disabled={busy||!l.eligible||stale}
              onChange={e=>update(order,e.target.checked?[...ids,l.id]:[...ids].filter(id=>id!==l.id))}/></td>
            <td>{l.code}</td><td>{l.name} · {l.cabinet}</td><td>{l.spec}</td><td>{l.qty} {l.unit}</td><td>{l.planned||'—'}</td>
            <td>{linked.includes(l)?'一同回写':designStateText[l.state]}</td></tr>)}</tbody>
        </table></div>
        <p>本次确认 <b>{ids.size}</b> 行，回写 <b>{ids.size+linked.length}</b> 行。{rule.requireDrawing?'每行必须上传图纸。':'图纸可选。'} 请在下方填写最终规格、备注和图纸。</p>
        {!!linked.length&&<div className="dc-alert">同一原组合键还匹配 {linked.map(l=>l.code).join('、')}。
          <label><input type="checkbox" checked={!!ref?.ack} disabled={stale||busy}
            onChange={e=>change({...values,_design:{...ref,ack:e.target.checked}})}/>
            已核对联动范围。未勾选的行也将更新规格、设计人和时间，本次不增加这些行的完成数。</label></div>}
      </>}
    </>}
  </section>;
}
