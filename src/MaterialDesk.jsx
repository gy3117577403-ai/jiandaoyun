import React,{useState} from 'react';
import {materialLabels as labels,materialNodes} from '../shared/materials.js';
import {Issues} from './ui.jsx';
import './materials.css';

function Stage({value}){
  return value?<span className={'ma-stage '+value}>{labels[value]||'—'}</span>:'—';
}
export default function MaterialDesk({rows,navigate,admin,loading,error}){
  const [filter,set]=useState(''),[query,search]=useState(''),[page,setPage]=useState(1);
  const list=rows.filter(r=>r.supply||r.tasks.some(t=>materialNodes.includes(t.node)));
  const own=r=>r.tasks.filter(t=>materialNodes.includes(t.node)&&t.canAct);
  const controls=[['','全部订单',()=>true],['mine','我的待办',r=>own(r).length>0],
    ['back','待补正',r=>r.supply?.stage==='rework'],['purchase','待采购确认',r=>r.supply?.purchase==='pending'],
    ['powder','待塑粉确认',r=>r.supply?.powder==='powderPending']];
  const subset=list.filter(controls.find(([k])=>k===filter)[2])
    .filter(r=>[r.number,r.buyer,...r.tasks.map(t=>t.label)].some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())));
  const pages=Math.max(1,Math.ceil(subset.length/25)),idx=Math.min(page,pages);
  const open=(r,t)=>navigate('record/'+r.id+(t?'/'+t.id:''));
  return <div className="ma-desk">
    <div className="ma-tools">
      <input type="search" placeholder="合同号、需方或待办名称" aria-label="搜索物料申购" value={query} onChange={e=>{search(e.target.value);setPage(1);}}/>
      {admin&&<button className="btn" onClick={()=>navigate('flow/a1-contract')}>配置物料协同</button>}
    </div>
    <div className="ma-filters">{controls.map(([id,title,test])=><button key={id} aria-pressed={id===filter} onClick={()=>{set(id);setPage(1);}}>
      {title} <b>{list.filter(test).length}</b></button>)}</div>
    <div className="order-info">进度按合同统计。只显示有权限的分支和字段。早期未启用物料协同的合同不补写历史状态。</div>
    <Issues items={error?[error]:[]}/>
    {loading?<div className="order-empty" role="status">正在读取物料任务…</div>:!subset.length?
      <div className="order-empty">{list.length?'没有匹配的物料任务':'暂无物料申购记录。新版 A1 合同评审通过并入账后，可在这里跟踪。'}</div>:
      <div className="order-scroll"><table className="pilot-table"><thead><tr>
        <th>合同编号 / 需方</th><th>物料申报</th><th>需求日期</th><th>提前采购</th><th>非标塑粉</th><th>我的办理入口</th>
      </tr></thead><tbody>{subset.slice((idx-1)*25,idx*25).map(r=><tr key={r.id}>
        <td><button className="text-btn" onClick={()=>open(r)}>{r.number||'查看合同'}</button><small>{r.buyer}</small></td>
        <td><Stage value={r.supply?.stage}/></td>
        <td>{r.supply?.due||'—'}</td>
        <td><Stage value={r.supply?.purchase}/>{r.supply?.count>0&&<small>{r.supply.count} 项物料</small>}</td>
        <td><Stage value={r.supply?.powder}/></td>
        <td>{own(r).length?own(r).map(t=><button className="text-btn" key={t.id} onClick={()=>open(r,t)}>{t.label} →</button>):'—'}</td>
      </tr>)}</tbody></table></div>}
    <div className="order-pages"><span>共 {subset.length} 份合同</span>
      <button className="btn mini" disabled={idx===1} onClick={()=>setPage(idx-1)}>上一页</button>
      {idx} / {pages}<button className="btn mini" disabled={idx===pages} onClick={()=>setPage(idx+1)}>下一页</button>
    </div>
  </div>;
}
