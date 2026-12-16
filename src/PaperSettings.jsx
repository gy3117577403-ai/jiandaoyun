import React,{useState} from 'react';
import {Dialog,Issues} from './ui.jsx';
import {blankProfile,profileIssue} from '../shared/quote-paper.js';

export function PaperSettings({schema,onChange}){
  const [profiles,set]=useState(null),[idx,select]=useState(0),[error,setError]=useState('');
  const v=profiles?.[idx],issue=profiles && profileIssue(profiles);
  const update=patch=>{setError('');set(old=>old.map((p,i)=>i===idx?{...p,...patch}:p));};
  async function logo(file){
    if(!file) return;
    try{
      if(file.size>204800 || file.type!=='image/png') throw Error('请使用 200 KB 以内的 PNG 文件');
      const src=await new Promise((done,fail)=>{const reader=new FileReader(); reader.onload=()=>done(reader.result);reader.onerror=fail;reader.readAsDataURL(file);});
      const issue=profileIssue([{...blankProfile(),logo:src}]);
      if(issue) throw Error(issue);
      const img=new Image(); img.src=src; await img.decode();
      update({logo:src});
    }catch(e){setError(e.message||'图片读取失败');}
  }
  return <>
    <button className="btn" onClick={()=>{set(schema.paperProfiles?.length?schema.paperProfiles:[blankProfile()]);select(0);setError('');}}>报价单模板</button>
    {profiles && <Dialog wide title="对客报价单模板" onClose={()=>set(null)} footer={
      <button className="btn primary" disabled={!!issue||!!error} onClick={()=>{onChange({...schema,paperProfiles:profiles});set(null);}}>应用到草稿</button>}>
      <p>按报价单位全称匹配。留空适用于所有未单独设置的单位。公司名称从每张报价自动带出，税别、有效期和条款在商务报价时填写。</p>
      <div className="pilot-bar">
        <select aria-label="选择模板" value={idx} onChange={e=>{select(+e.target.value);setError('');}}>
          {profiles.map((p,i)=><option value={i} key={i}>{p.issuer||'通用模板'} · {p.title}</option>)}
        </select>
        <button className="btn" disabled={profiles.length>=8} onClick={()=>{select(profiles.length);set([...profiles,blankProfile()]);setError('');}}>新增模板</button>
        <button className="text-btn" onClick={()=>{set(profiles.filter((p,i)=>idx!==i));select(0);setError('');}}>移除当前模板</button>
      </div>
      {v?<><div className="pilot-fields" key={idx}>
        {[['issuer','报价单位全称',150],['title','单据标题',18],['contact','对客联系信息',80]].map(([key,title,len])=>
          <label key={key}>{title}<input maxLength={len} value={v[key]} onChange={e=>update({[key]:e.target.value})}/></label>)}
        <label>公司标志（PNG）<input type="file" accept="image/png" onChange={e=>logo(e.target.files[0])}/></label>
      </div>
      <div className="pilot-block"><div className="pilot-row">{v.logo && <img style={{maxWidth:90,maxHeight:42}} src={v.logo} alt="公司标志"/>}
        <h2>{v.title}</h2></div><p>{v.issuer||'报价单位自动带出'}</p>{v.contact}
        {v.logo && <button className="text-btn" onClick={()=>update({logo:''})}>移除标志</button>}</div></>:<p>将使用系统默认模板。</p>}
      <Issues items={[issue,error].filter(Boolean)}/>
      <p className="field-help">请仅录入对外公开内容。模板随表单发布，对新发起的报价生效。审批通过时保留当版内容。</p>
    </Dialog>}
  </>;
}
