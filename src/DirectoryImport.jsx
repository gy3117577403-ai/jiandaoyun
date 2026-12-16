import React,{useState} from 'react';
import { api, Dialog, Issues } from './ui.jsx';
import { directoryKinds,directoryFields } from '../shared/quote-directory.js';

export default function DirectoryImport({kind,notify,reload}){
  const [open,setOpen]=useState(false),[file,setFile]=useState(''),[plan,setPlan]=useState(null);
  const [busy,setBusy]=useState(false), [errors,setErrors]=useState([]);
  const path='/quote-import/'+kind;
  function read(f){
    setFile('');setPlan(null);setErrors([]);
    if(!f) return;
    if(!/\.xlsx$/i.test(f.name)||f.size>2097152) return setErrors(['请使用 2 MB 以内的 xlsx 模板']);
    const reader=new FileReader();
    setBusy(true);
    reader.onerror=()=>{setErrors(['读取失败']);setBusy(false);};
    reader.onload=()=>{setFile(reader.result.split(',')[1]);setBusy(false);};
    reader.readAsDataURL(f);
  }
  async function run(){
    setBusy(true);setErrors([]);
    try{
      const r=await api(path,'POST',{file,commit:plan?.key});
      if(!plan) setPlan(r);
      else {setOpen(false);notify('已新增 '+r.count+' 条'+directoryKinds[kind]);await reload();}
    }catch(e){setPlan(null);setErrors([e.message,...(e.issues||[])]);}finally{setBusy(false);}
  }
  return <>
    <button className="btn" onClick={()=>{read();setOpen(true);}}>导入 Excel</button>
    {open && <Dialog wide title={'导入'+directoryKinds[kind]} onClose={()=>!busy && setOpen(false)} footer={
      <button className="btn primary" disabled={!file||busy} onClick={run}>{busy?'处理中…':plan?'确认新增 '+plan.count+' 条':'预检文件'}</button>}>
      <p><a href={'/api'+path} download>下载空白模板</a>　仅新增，不覆盖已有资料。单表最多 500 行。</p>
      <p className="field-help">人员填登录账号或唯一姓名。柜型、单位须先建档。保留表头顺序，手机号、邮箱和编码使用纯文本。任何异常都会阻止整批写入。</p>
      <input type="file" aria-label="选择导入模板" disabled={busy} accept=".xlsx" onChange={e=>read(e.target.files[0])}/>
      <Issues items={errors}/>
      {plan && <><p>已通过预检，以下显示前 5 行。</p><div className="price-scroll"><table className="pilot-table">
        <thead><tr>{Object.values(directoryFields[kind]).map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{plan.sample.map((r,i)=><tr key={i}>{Object.keys(directoryFields[kind]).map(k=><td key={k}>{r[k]||'—'}</td>)}</tr>)}</tbody>
      </table></div></>}
    </Dialog>}
  </>;
}
