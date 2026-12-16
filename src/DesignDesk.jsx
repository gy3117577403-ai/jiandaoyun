import React,{useEffect,useState} from 'react';
import {api,Dialog,Issues,fmtDate} from './ui.jsx';
import {DESIGN} from '../shared/design-confirm.js';
import './design-work.css';

export default function DesignDesk({form,boot,admin,navigate,rev,refresh}){
  const [queue,loadQueue]=useState([]),[docs,loadDocs]=useState([]),[error,fail]=useState(''),[loading,wait]=useState(true);
  const [query,search]=useState(''),[target,setTarget]=useState(null),[reason,setReason]=useState(''),[busy,lock]=useState(false);
  const [issue,setIssue]=useState(''),[message,notice]=useState('');
  useEffect(()=>{
    let valid=true;wait(true);fail('');
    Promise.allSettled([api('/design-confirmations'),form.canStart?api('/design-orders'):Promise.resolve([])]).then(([results,orders])=>{
      if(!valid)return;
      loadDocs(results.value||[]);loadQueue(orders.value||[]);
      fail(results.reason?.message||orders.reason?.message||'');wait(false);
    });
    return ()=>{valid=false;};
  },[form.canStart,rev]);
  const person=id=>boot.people.find(p=>p.id===id)?.name||'—';
  const matches=(...vs)=>vs.some(v=>v?.toLowerCase().includes(query.trim().toLowerCase()));
  const pending=queue.filter(o=>matches(o.number,o.type,o.description,person(o.owner),...o.lines.map(l=>l.code)));
  const records=docs.filter(d=>matches(d.number,person(d.designer)));
  const cancel=()=>{setTarget(null);setReason('');setIssue('');};
  async function undo(){
    lock(true);setIssue('');
    try{
      const r=await api('/design-confirmations/'+target.id+'/return','POST',{rev:target.rev,reason});
      notice(target.number+' 已退回，恢复 '+r.restored+' 条订单明细，原确认人可重新提交。');
      cancel();refresh();
    }catch(e){setIssue(e.message);}
    finally{lock(false);}
  }
  return <div className="dc-desk">
    <div className="dc-toolbar">
      <input type="search" aria-label="搜索设计任务" placeholder="钣金订单号、项目、产品编码或人员" value={query} onChange={e=>search(e.target.value)}/>
      {admin&&<button className="btn" onClick={()=>navigate('design/'+DESIGN)}>确认单设计</button>}
      {form.canStart&&<button className="btn primary" onClick={()=>navigate('fill/'+DESIGN)}>新建设计确认</button>}
    </div>
    {message&&<p className="dc-success" role="status">{message}</p>}
    {error&&<Issues items={[error]}/>}
    {loading?<div role="status" className="order-empty">正在核对订单进度…</div>:<>
      {form.canStart&&<>
        <h3>待设计订单 <small>{pending.length}</small></h3>
        {pending.length?<div className="order-scroll"><table className="pilot-table">
          <thead><tr><th>钣金订单号</th><th>订单简述</th><th>技术负责人</th><th>要求完成日期</th><th>可确认</th><th>操作</th></tr></thead>
          <tbody>{pending.map(o=><tr key={o.source}>
            <td><button className="text-btn" onClick={()=>navigate('record/'+o.source)}>{o.number}</button><small>{o.type}</small></td>
            <td className="dc-description">{o.description}</td><td>{person(o.owner)}</td><td>{o.due?.slice(0,10)||'—'}</td>
            <td>{o.lines.filter(l=>l.eligible).length} 行</td><td><button className="text-btn" onClick={()=>navigate('fill/'+DESIGN+'/'+o.source)}>选择产品</button></td>
          </tr>)}</tbody></table></div>:<p className="dc-empty">暂无匹配的待设计订单。主管提交分配后，待设计的有效产品会出现在这里。</p>}
      </>}
      <h3>设计确认记录 <small>{records.length}</small></h3>
      {!records.length?<p className="dc-empty">暂无符合条件的确认记录。</p>:<div className="order-scroll"><table className="pilot-table">
        <thead><tr><th>钣金订单号</th><th>设计人</th><th>确认行数</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody>{records.map(d=><tr key={d.id}><td>{d.number}</td><td>{person(d.designer)}</td><td>{d.count}</td>
          <td><span className={'order-state '+(d.phase==='stored'?'done':d.returned?'dc-peer':'active')}>
            {d.phase==='stored'?'已确认':d.returned?'已退回':'草稿'}</span>{d.reason&&<small className="dc-description">{d.reason}</small>}</td>
          <td>{fmtDate(d.stamp)}</td>
          <td><button className="text-btn" onClick={()=>navigate('record/'+d.id)}>{d.phase==='draft'&&d.designer===boot.user.id?'继续填写':'查看确认单'}</button>
            {d.canReturn&&<button className="text-btn dc-back" onClick={()=>setTarget(d)}>退回修改</button>}</td>
        </tr>)}</tbody></table></div>}
    </>}
    {target&&<Dialog title={'退回设计确认 · '+target.number} onClose={busy?undefined:cancel} footer={<>
      <button className="btn" onClick={cancel} disabled={busy}>取消</button>
      <button className="btn primary" onClick={undo} disabled={!reason.trim()||busy}>确认退回</button></>}>
      <p>撤销本次 {target.count} 行的确认，恢复关联行的设计字段，并通知原确认人。其他审批待办保持不变。</p>
      <label>退回原因<textarea rows={4} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      {issue&&<Issues items={[issue]}/>}
    </Dialog>}
  </div>;
}
