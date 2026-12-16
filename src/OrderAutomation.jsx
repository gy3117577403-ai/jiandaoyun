import React,{useState} from 'react';
import {ArrowRight} from 'lucide-react';
import {Dialog,Issues} from './ui.jsx';
import {jFields,sourceField,fromHeader,J_TITLE,defaultOrderRule,groups,triggers,filters,checkOrderRule} from '../shared/order-rule.js';
import './order-ledger.css';

export function FieldTabs({group,onChange}){
  return <div className="j-tabs">{groups.map(g=>
    <button type="button" aria-pressed={g===group} key={g} onClick={()=>onChange(g)}>{g==='表外字段'?'历史标记':g}
      <span>{jFields.filter(f=>f.group===g).length}</span></button>)}</div>;
}
export default function OrderAutomation({schema,draft,onChange,onClose}){
  const [group,setGroup]=useState(groups[0]);
  const [rule,set]=useState(()=>schema.orderSync||{...defaultOrderRule(),enabled:false});
  const patch=values=>set({...rule,...values});
  const mappings=rule.mappings||{};
  const mapped=Object.values(mappings).filter(Boolean);
  const next={...schema,orderSync:rule};
  const issues=checkOrderRule(next,draft.id);
  const select=(k,items)=><select value={rule[k]} onChange={e=>patch({[k]:e.target.value})}>
    {Object.entries(items).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select>;
  function edit(f,from,update){
    const values={...mappings};
    if(!from)delete values[f.id];
    else values[f.id]={from,update};
    patch({mappings:values});
  }
  return <Dialog wide title="订单同步规则" onClose={onClose} footer={<>
    <span className="j-foot">已发布 v{draft.published} · 同步{draft.publishedOrders?'已开启':'未开启'}　发布后对新合同生效，存量合同沿用原版本。</span>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" disabled={!!issues.length} onClick={()=>{onChange(next);onClose();}}>应用到设计稿</button>
  </>}>
    <div className="j-panel">
      <div className="j-route"><strong>A1 · 订货明细</strong><ArrowRight size={17}/><strong>{J_TITLE}</strong>
        <label className="j-right"><input type="checkbox" checked={rule.enabled} onChange={e=>patch({enabled:e.target.checked})}/>启用同步</label>
      </div>
      <div className="j-config">
        <label>触发时点{select('event',triggers)}</label>
        <label>合同筛选{select('filter',filters)}</label>
        <label><input type="checkbox" checked={rule.dateFallback} onChange={e=>patch({dateFallback:e.target.checked})}/>首次设计计划为空时取计划交货日前 3 天</label>
      </div>
      <p className="j-note">{!rule.enabled?'停用后，新版合同不再生成或展示订单行。':'评审提交「是」才可入账，暂存不触发。'}
        优先识别原订货行，同一合同内按产品编码核对。移除或失效时保留历史，支持恢复。此规则不修改关联报价。</p>
      <Issues items={issues}/>
      <div className="j-row"><strong>字段映射</strong>
        <span>新增 {mapped.length} 项　更新 {mapped.filter(m=>m.update).length} 项　共 {jFields.length} 项</span>
        <button className="text-btn j-right" onClick={()=>{
          if(window.confirm('将字段来源、更新方式恢复为简道云核对版本，保留当前触发设置？'))patch({mappings:defaultOrderRule().mappings});
        }}>恢复原映射</button></div>
      <FieldTabs group={group} onChange={setGroup}/>
      <div className="j-scroll"><table className="pilot-table j-table">
        <thead><tr><th>J 表字段</th><th>类型 / 原表属性</th><th>A1 新增来源</th><th>同步更新</th></tr></thead>
        <tbody>{jFields.filter(f=>f.group===group).map(f=>{
          const m=mappings[f.id];
          return <tr key={f.id}><td>{f.required&&<em>* </em>}{f.label}</td><td>{f.type}{f.access!=='可编辑'&&<span className="j-muted"> · {f.access}</span>}</td>
            <td>{!f.source?<span className="j-muted">预留，保留已有值</span>:
              <select aria-label={f.label+'来源'} value={m?.from||''} disabled={f.fixed&&f.sources.length===1}
                onChange={e=>edit(f,e.target.value,m?.update??f.update)}>
                {!f.fixed&&<option value="">不写入</option>}
                {f.sources.map(k=><option key={k} value={k}>{fromHeader(k)?'主表':'订货明细'} · {sourceField(schema,k)?.label||'来源已删除'}</option>)}
              </select>}</td>
            <td>{!m?'—':f.fixed?(m.update?'更新':'仅新增'):
              <label><input type="checkbox" checked={m.update} aria-label={f.label+'同步更新'} onChange={e=>edit(f,m.from,e.target.checked)}/>{m.update?'更新':'仅新增'}</label>}</td>
          </tr>;
        })}</tbody></table></div>
      <p className="j-note">星号为 J 表必填项。编号、数量和金额等关键字段锁定映射。规格按来源原文传递，请注意两表尺寸标注顺序不同。</p>
    </div>
  </Dialog>;
}
