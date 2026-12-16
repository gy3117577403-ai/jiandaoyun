import React, { useState, useEffect } from 'react';
import { Plus, ArrowLeft, Database, Search, RefreshCw } from 'lucide-react';
import { Control, Dialog, Issues, api, fmtDate } from './ui.jsx';
import DirectoryImport from './DirectoryImport.jsx';
import { directoryFields, directoryKinds, memberKeys } from '../shared/quote-directory.js';
import { hasRole } from '../shared/participants.js';

export default function QuoteDirectory({ unified, members, navigate, notify }) {
  const [rows,setRows] = useState([]), [kind,setKind] = useState('customers'), [text,setText] = useState(''),
    [status,setStatus] = useState(''), [draft,setDraft] = useState(), [error,setError] = useState(''),
    [busy,setBusy] = useState(false);
  async function reload() {
    setError('');
    try { setRows(await api('/quote-catalog')); }
    catch (e) { setRows([]); setError(e.message); }
  }
  useEffect(() => { reload(); },[]);
  function options(key) {
    if (memberKeys[key]) return members.filter(p => p.active && hasRole(p,memberKeys[key]))
      .map(p => [p.id,p.name + ' · ' + p.id]);
    if (['unit','cabinet'].includes(key)) return rows.filter(o => o.enabled && o.kind === key).map(o => [o.id,o.values.optionName]);
  }
  function label(key,v) {
    if (!v) return '—';
    if (memberKeys[key]) return members.find(p => p.id === v)?.name || v;
    if (['unit','cabinet'].includes(key)) return rows.find(o => o.id === v)?.values.optionName || '不可用';
    return v;
  }
  async function save(row) {
    setBusy(true); setError('');
    try {
      await api('/quote-catalog' + (row.id ? '/' + row.id : ''),row.id ? 'PUT':'POST',row);
      setDraft(null);
      notify(row.enabled ? '已保存报价资料' : '已停用，历史报价保留原值');
      await reload();
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const keys = Object.keys(directoryFields[kind]);
  const visible = rows.filter(r => r.kind === kind &&
    (!status || (status === 'issues' ? r.issues.length : r.enabled === (status === 'on'))) &&
    keys.some(k => (label(k,r.values[k]) + ' ' + (r.values[k] || '')).toLowerCase().includes(text.trim().toLowerCase())));
  const open = row => { setError(''); setDraft(row); };
  return <main className="quote-page">
    <div className="qd-title">
      <div>
        <button className="text-btn" onClick={() => navigate('quotes')}><ArrowLeft size={15}/> 返回报价工作台</button>
        <h1>{unified?'共用基础资料':'报价基础资料'}</h1>
        <p>{unified?'报价与合同共用客户、供方和产品资料。供方需填写合同编号代码。开票资料可在供需方档案中补齐。':'仅管理员维护。修改仅供报价使用，历史单据保留原值。联系人仅供报价管理。共用开票与联系人原档保持不变。'}</p>
      </div>
      <DirectoryImport key={kind} kind={kind} reload={reload} notify={notify}/>
      <button className="btn primary" onClick={() => open({kind,values:{},enabled:true})}><Plus size={15}/> 新增{directoryKinds[kind]}</button>
    </div>
    <div className="qd-surface">
      <nav className="qd-tabs" aria-label="基础资料类型">
        {Object.entries(directoryKinds).map(([k,title]) =>
          <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setText(''); setStatus(''); setError(''); }}>
            {title}<small>{rows.filter(r => r.kind === k && r.enabled).length}</small>
          </button>)}
      </nav>
      <div className="qd-catalog-filter">
        <div className="search"><Search size={15}/><input aria-label="搜索报价资料" placeholder="搜索名称、编码或人员" value={text} onChange={e => setText(e.target.value)}/></div>
        <select aria-label="资料状态" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">全部状态</option><option value="on">启用</option><option value="off">停用</option><option value="issues">需核对</option>
        </select>
        <button className="btn mini" onClick={reload}><RefreshCw size={14}/> 刷新</button>
        <small>筛选后 {visible.length} 项 · 页签数字为启用数</small>
      </div>
      {!draft && error && <Issues items={[error]}/>}
      <div className="qd-scroll">
        <table className="qd-table"><thead><tr>
          {keys.map(k => <th key={k}>{directoryFields[kind][k]}</th>)}<th>状态</th><th>来源 / 更新</th><th>操作</th>
        </tr></thead>
        <tbody>{visible.map(r => <tr key={r.id}>
          {keys.map(k => <td key={k}>{k === 'primary' && !r.values.primary ? r.values.personName || '—' : label(k,r.values[k])}</td>)}
          <td><span className={'qd-tag ' + (r.enabled ? 'good' : '')}>{r.enabled ? '启用':'停用'}</span>
            {r.issues.length > 0 && <small className="qd-danger">{r.issues.join('、')}</small>}</td>
          <td>{r.rev&&!unified ? '报价专用' : '共用资料'}<small>{r.rev ? fmtDate(r.stamp) + ' · ' + (members.find(m => m.id === r.actor)?.name || r.actor) : ''}</small></td>
          <td>{unified&&['customers','issuers'].includes(kind)&&r.enabled&&<button className="text-btn" onClick={()=>navigate('record/'+r.id)}>档案与开票</button>}<button className="text-btn" disabled={busy} onClick={() => open({...r,enabled:true})}>{r.enabled ? '编辑' : '编辑并启用'}</button>
            {r.enabled && <button className="text-btn muted" disabled={busy} onClick={() => open({...r,enabled:false})}>停用</button>}</td>
        </tr>)}</tbody></table>
      </div>
      {!visible.length && <div className="qd-empty"><Database size={26}/>暂无匹配资料</div>}
    </div>
    {draft && <Dialog title={(draft.enabled ? draft.id ? '编辑' : '新增' : '停用') + directoryKinds[kind]}
        onClose={() => !busy && open(null)} footer={<>
          <button className="btn" disabled={busy} onClick={() => open(null)}>取消</button>
          <button className="btn primary" disabled={busy} onClick={() => save(draft)}>{draft.enabled ? '保存并启用' : '确认停用'}</button>
        </>}>
      {error && <Issues items={[error]}/>}
      {draft.enabled ? <div className="admin-form">
        {keys.map(k => {
          const choices = options(k), value = draft.values[k] || '';
          const props = { value, onChange:e => setDraft({...draft,values:{...draft.values,[k]:e.target.value}}) };
          const optional = k==='delegate'||!unified&&k==='contractCode'||['customerCode','issuerCode','issuerShort','spec','cabinet','unit','contact','phone','email','address'].includes(k);
          return <Control key={k} label={directoryFields[kind][k] + (optional ? '（选填）' : ' *')}>
            {choices ? <select {...props}>
              <option value="">请选择</option>
              {value && !choices.some(([id]) => id === value) && <option value={value} disabled>原选择不可用，请重新选择</option>}
              {choices.map(([id,title]) => <option key={id} value={id}>{title}</option>)}
            </select> : <input {...props} maxLength={150} />}
          </Control>;
        })}
        {kind === 'salesRegistry' && <p className="muted">按指定批准人匹配。未配置备用人时只发给指定批准人，有两人时任一人办理即可。</p>}
      </div> : <p>停用「{label(keys[0],draft.values[keys[0]])}」后，{unified?'新报价和合同':'新报价'}不可再选用。已保存的内容及已分配的待办保持不变。</p>}
    </Dialog>}
  </main>;
}
