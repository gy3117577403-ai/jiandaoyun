import React, { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, Plus, Search } from 'lucide-react';
import { api, Control, Dialog, Issues } from './ui.jsx';
import { people, roles } from '../shared/model.js';
import { actionLabels, scopeLabels, fieldModes, quoteRoles, quoteActions, reservedActions } from '../shared/rights.js';

export function ChangePassword({close,notify}){
  const [error,set]=useState(''),[busy,lock]=useState(false);
  async function save(e){
    e.preventDefault();
    const {prior,next,repeat}=Object.fromEntries(new FormData(e.currentTarget));
    if(next!==repeat){set('新密码两次输入不一致');return}
    lock(true);
    try{
      await api('/auth/password','POST',{prior,next});
      close();notify('密码已更新，其他会话已退出');
    }catch(e){set(e.message);lock(false)}
  }
  return <Dialog title="修改我的密码" onClose={close}>
    <form className="admin-form" onSubmit={save}>
      {error&&<Issues items={[error]}/>}
      <Control label="当前密码"><input name="prior" autoComplete="current-password" type="password" required/></Control>
      <Control label="新密码（至少 8 位）"><input name="next" type="password" autoComplete="new-password" minLength={8} maxLength={200} required/></Control>
      <Control label="确认新密码"><input name="repeat" autoComplete="new-password" type="password" required/></Control>
      <button className="btn primary" disabled={busy}>保存并退出其他会话</button>
    </form>
  </Dialog>
}

export function Login({ onLogin }) {
  const [unified,setUnified]=useState(false);
  const [pilot,setPilot]=useState(false),[kitPreview,setKitPreview]=useState(false),[assemblyPreview,setAssemblyPreview]=useState(false),[internalPreview,setInternalPreview]=useState(false);
  const [setup, setSetup] = useState(null),
    [id, setId] = useState(''),
    [password, setPassword] = useState(''),
    [again, setAgain] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/auth/status')
      .then((r) => {setUnified(!!r.unified);setPilot(r.pilot);setKitPreview(!!r.kitPreview);setAssemblyPreview(!!r.assemblyPreview);setInternalPreview(!!r.internalPreview);setSetup(r.setup);})
      .catch((e) => setError(e.message));
  }, []);
  async function submit(e) {
    e.preventDefault();
    if (setup && password !== again) {
      setError('两次密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(setup ? '/auth/setup' : '/auth/login', 'POST', {
        id: setup ? 'admin' : id.trim(),
        password,
      });
      await onLogin();
    } catch (e) {
      setError(e.message);
      if (e.status === 409) setSetup(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-brand">
          <img src="/studio.svg" alt="" />
          <strong>{unified?'订单管理中心 · 1F-3':internalPreview?'内部钣金 · 1F-2L 模拟库':assemblyPreview?'成套订单 · 1F-2K 模拟库':kitPreview?'成套履约 · 1F-2J 模拟库':pilot?'表单工作室 · 1E-9 隔离试用':'表单工作室'}</strong>
        </div>
        <h1>{setup ? '初始化管理员' : '工作空间登录'}</h1>
        <p>
          {unified?'本机持久试测库 · 仅录入已获授权的测试数据。请使用本人岗位账号登录。':(kitPreview||assemblyPreview||internalPreview)?'仅供模拟，服务停止后数据清空。请使用本次演示账号，勿填写真实业务资料。':setup
            ? '为本机工作室设置管理员密码。登录后可为各岗位启用独立试用账号。'
            : '使用管理员分配的账号登录独立工作空间。'}
        </p>
        <form onSubmit={submit}>
          <Control label="登录账号">
            <input
              aria-label="登录账号"
              autoComplete="username"
              required
              value={setup ? 'admin' : id}
              disabled={!!setup}
              onChange={(e) => setId(e.target.value)}
            />
          </Control>
          <Control label={setup ? '管理员密码' : '密码'}>
            <input
              aria-label={setup ? '管理员密码' : '密码'}
              type="password"
              autoComplete={setup ? 'new-password' : 'current-password'}
              required
              minLength={setup ? 8 : 1}
              placeholder={setup ? '至少 8 个字符' : ''}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Control>
          {setup && (
            <Control label="确认密码">
              <input
                aria-label="确认密码"
                type="password"
                autoComplete="new-password"
                required
                value={again}
                onChange={(e) => setAgain(e.target.value)}
              />
            </Control>
          )}
          {error && <Issues items={[error]} />}
          <button className="btn primary" disabled={setup === null || busy}>
            {setup ? '创建管理员会话' : '登录'}
            <ArrowRight size={16} />
          </button>
        </form>
      </section>
    </main>
  );
}
function Checks({ label, items, value, change }) {
  return (
    <fieldset className="grant-checks">
      <legend>{label}</legend>
      {items.map(([k, l]) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={value.includes(k)}
            onChange={(e) =>
              change(e.target.checked ? [...value, k] : value.filter((x) => x !== k))
            }
          />
          {l}
        </label>
      ))}
    </fieldset>
  );
}
export function Members({ refresh, notify }) {
  const [rows, setRows] = useState([]),
    [query, setQuery] = useState(''),
    [draft, setDraft] = useState(null),
    [batch, setBatch] = useState(null),
    [trial, setTrial] = useState(false),
    [reveal, setReveal] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const load = async () => setRows(await api('/members'));
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  const [impact,setImpact]=useState(null);
  useEffect(()=>{
    let live=true;
    setImpact(null);
    if(draft?.rev) api('/members/'+draft.id+'/quote-impact').then(r=>{if(live)setImpact(r.tasks);}).catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[draft?.id]);
  const update = (k, v) => setDraft({ ...draft, [k]: v });
  function open(member) {
    setError('');
    setDraft(
      member
        ? { ...member, password: '' }
        : { id: '', name: '', department: '', roles: ['sales'], active: true, password: '' },
    );
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/members' + (draft.rev ? '/' + draft.id : ''), draft.rev ? 'PUT' : 'POST', draft);
      setDraft(null);
      await load();
      await refresh();
      notify('成员设置已保存');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function enableExamples(quoteOnly) {
    setBusy(true);
    setError('');
    try {
      const r = await api(quoteOnly ? '/members/quote-trial' : '/members/enable-examples', 'POST', {});
      setTrial(false);
      setReveal(!quoteOnly);
      setBatch(r);
      await load();
      if (quoteOnly) await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const trialIds = people.filter((person) => person.id !== 'admin').map((person) => person.id);
  const ready = rows.filter((p) => trialIds.includes(p.id) && p.ready && p.active).length;
  const list = rows.filter((p) =>
    [p.id, p.name, p.company, p.department, p.roles.map((r) => roles[r]).join(' ')].join(' ').includes(query),
  );
  return (
    <main className="home-page staff-page">
      <header className="home-intro">
        <div>
          <h1>成员与岗位</h1>
          <p>管理独立登录账号、部门及兼任岗位。</p>
        </div>
        <div className="actions">
          {rows.some((p) => p.active && !p.ready) && (
            <button className="btn" onClick={() => enableExamples(false)} disabled={busy}>
              <KeyRound size={16} />
              启用全部试用账号
            </button>
          )}
          <button className="btn primary" onClick={() => open(null)}>
            <Plus size={16} />
            新增成员
          </button>
        </div>
      </header>
      <section className="quote-trial">
        <div>
          <strong>报价试用</strong>
          <span>{ready} / {trialIds.length} 个账号可登录</span>
          <p>业务员发起及跟踪，核算员填报成本，审核人与批准人依次办理。</p>
        </div>
        <button className="btn" disabled={busy || !rows.length} onClick={() => { setError(''); setTrial(true); }}>
          <KeyRound size={15} />配置报价试用
        </button>
      </section>
      {!draft && error && <Issues items={[error]} />}
      <div className="list-bar">
        <h2>
          成员 <small>{rows.length}</small>
        </h2>
        <label className="search">
          <Search size={15} />
          <input
            aria-label="搜索成员"
            placeholder="姓名、账号或部门"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="staff-table">
        <table>
          <thead>
            <tr>
              {['姓名 / 账号', '部门', '岗位', '登录状态', ''].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td>
                  <b>{p.name}</b>
                  <small>{p.id}</small>
                </td>
                <td>{p.department || '—'}{p.company && <small>{p.company}</small>}</td>
                <td>
                  {p.roles.map((r) => (
                    <span className="role-chip" key={r}>
                      {roles[r]}
                    </span>
                  ))}
                </td>
                <td>{p.active ? (p.ready ? '已启用' : '待设密码') : '已停用'}</td>
                <td>
                  <button className="text-btn" onClick={() => open(p)}>
                    编辑
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="empty-state">没有符合条件的成员</p>}
      </div>
      {draft && (
        <Dialog title={draft.rev ? '编辑成员' : '新增成员'} onClose={() => setDraft(null)}>
          <form className="admin-form" onSubmit={save}>
            <Control label="登录账号">
              <input
                required
                value={draft.id}
                disabled={!!draft.rev}
                onChange={(e) => update('id', e.target.value)}
              />
            </Control>
            <Control label="姓名">
              <input required value={draft.name} onChange={(e) => update('name', e.target.value)} />
            </Control>
            <Control label="所属公司">
              <input list="staff-companies" maxLength={100} value={draft.company||''} onChange={e=>update('company',e.target.value)}/>
              <datalist id="staff-companies">{[...new Set(rows.map(p=>p.company).filter(Boolean))].map(c=><option value={c} key={c}/>)}</datalist>
            </Control>
            <Control label="部门">
              <input
                list="staff-departments"
                value={draft.department}
                onChange={(e) => update('department', e.target.value)}
              />
              <datalist id="staff-departments">
                {[...new Set(rows.map((p) => p.department).filter(Boolean))].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </datalist>
            </Control>
            <Checks
              label="担任岗位"
              items={Object.entries({ ...roles, ...quoteRoles })}
              value={draft.roles}
              change={(v) => update('roles', v)}
            />
            {impact?.length>0 && <div className="pilot-block">
              <strong>关联 {impact.length} 张未结报价</strong>
              <p>停用或换岗前请先在报价工作台交接或改派，并核对客户和备用人登记。此处保存不会转移历史记录。</p>
              {impact.slice(0,8).map(t=><p key={t.id}><a href={'#/record/'+t.id}>{t.number||t.project}</a>　{t.reasons.join(' · ')}</p>)}
              <a href="#/quotes">到报价工作台处理</a>
            </div>}
            <Control label={draft.rev ? '设置或重置密码' : '初始密码'}>
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required={!draft.rev}
                value={draft.password}
                placeholder={draft.rev ? '保留现有密码时留空' : '至少 8 个字符'}
                onChange={(e) => update('password', e.target.value)}
              />
            </Control>
            <label>
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => update('active', e.target.checked)}
              />{' '}
              启用成员
            </label>
            {error && <Issues items={[error]} />}
            <button className="btn primary" disabled={busy}>
              保存成员
            </button>
          </form>
        </Dialog>
      )}
      {trial && (
        <Dialog title="配置报价试用" onClose={() => !busy && setTrial(false)}>
          <p>仅为以下未改动、尚未设置密码的内置报价成员生成独立密码。保留现有密码、停用状态和其他岗位。</p>
          <p className="trial-ids">{trialIds.join(' · ')}</p>
          <p>更新内置客户档案和公司开票资料，补充示例编码、联系人及开票资料。已修改的档案或自定义设计将跳过。不会创建报价。</p>
          <p>初始密码仅在下一步显示，请及时保存。</p>
          {error && <Issues items={[error]} />}
          <button className="btn primary" onClick={() => enableExamples(true)} disabled={busy}>
            {busy ? '正在配置…' : '启用报价账号并补充资料'}
          </button>
        </Dialog>
      )}
      {batch && (
        <Dialog wide title={batch.catalogs ? '报价试用配置结果' : '试用账号已启用'} onClose={() => setBatch(null)}>
          {batch.catalogs?.map((c) => (
            <p key={c.form}>{c.form === 'customers' ? '客户档案' : '公司开票资料'} · {c.status}，本次补充 {c.updated} 条示例</p>
          ))}
          {batch.accounts.length === 0 ? <p>没有新增登录账号，已有密码保持不变。</p> : <>
          <p>本次启用 {batch.accounts.length} 个账号。关闭窗口后将无法再次查看初始密码，可在成员设置中重置。</p>
          <div className="staff-table trial-table">
            <table>
              <thead>
                <tr>
                  <th>成员</th>
                  <th>岗位</th>
                  <th>账号</th>
                  <th>
                    <button className="text-btn" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
                      {reveal ? '隐藏初始密码' : '显示初始密码'}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {batch.accounts.map((p) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td>{rows.find((row) => row.id === p.id)?.roles.map((role) => roles[role]).join('、')}</td>
                    <td>{p.id}</td>
                    <td>
                      <code>{reveal ? p.password : '••••••••'}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>}
          <button className="btn" onClick={() => setBatch(null)}>
            关闭
          </button>
        </Dialog>
      )}
    </main>
  );
}
function MemberPreview({ members }) {
  const active = members.filter(p => p.active);
  const [member, setMember] = useState(active.find(p => p.id === 'sales')?.id || active[0]?.id),
    [record, setRecord] = useState(''), [rows, setRows] = useState([]),
    [result, setResult] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    api('/quote-work?picker=1').then(d => setRows(d.rows)).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    let live = true;
    setResult(null);
    setError('');
    api('/forms/quote/rights/preview?' + new URLSearchParams({ member, record }))
      .then(d => live && setResult(d)).catch(e => live && setError(e.message));
    return () => { live = false; };
  }, [member, record]);
  const edit = result?.fields.filter(f => f.editable) || [];
  return <section className="admin-form">
    <p className="muted">按已保存的权限和单据绑定版本计算。新建备案展示身份匹配组，选择已有单据后再按数据范围筛选。</p>
    <div className="preview-controls">
      <Control label="预览成员">
        <select value={member} onChange={e => setMember(e.target.value)}>
          {active.map(p => <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}
        </select>
      </Control>
      <Control label="预览单据">
        <select value={record} onChange={e => setRecord(e.target.value)}>
          <option value="">新建备案</option>
          {rows.map(r => <option key={r.id} value={r.id}>{r.number || '草稿'} · {r.project || r.id}</option>)}
        </select>
      </Control>
    </div>
    {error && <Issues items={[error]} />}
    {result && <>
      <b>{result.canStart ? '可发起' : '不可发起'}　·　{result.stage}　·　{result.handle ? '可办理' : result.readable ? '仅查看' : '不可见'}</b>
      <div>匹配权限组　{result.groups.join('、') || '无'}</div>
        {!!record && <div>当前管理操作　{result.actions.map(a => quoteActions[a]).join('、') || '无'}</div>}
      {[['可编辑', edit],['可见',result.fields]].map(([title, fields]) =>
        <div key={title}><p><b>{title} {fields.length} 项</b></p>
          {fields.map(f => <span className="role-chip" key={f.id}>{f.label}</span>)}</div>)}
    </>}
  </section>;
}
export function FormRights({ form, members, onClose, onSaved }) {
  const quote = form === 'quote';
  const [preview, setPreview] = useState(false);
  const [doc, setDoc] = useState(null),
    [index, setIndex] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api('/forms/' + form + '/rights')
      .then((d) => live && setDoc(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [form]);
  const g = doc?.groups[index],
    change = (p) =>
      setDoc({
        ...doc,
        groups: doc.groups.map((row, i) => (i === index ? { ...row, ...p } : row)),
      });
  const add = () => {
    setIndex(doc.groups.length);
    setDoc({
      ...doc,
      groups: [
        ...doc.groups,
        {
          id: 'group_' + crypto.randomUUID(),
          name: '新权限组',
          scope: 'own',
          roles: [],
          members: [],
          departments: [],
          everyone: false,
          actions: ['read'],
          fieldMode: 'node',
          fields: [],
        },
      ],
    });
  };
  async function save() {
    setBusy(true);
    setError('');
    try {
      await api('/forms/' + form + '/rights', 'PUT', { rev: doc.rev, groups: doc.groups });
      await onSaved();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      wide
      title="表单发布 · 权限"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!doc || busy || preview} onClick={save}>
            保存权限
          </button>
        </>
      }
    >
      {error && <Issues items={[error]} />}
      {quote && <div className="preview-controls">
        <button className={'btn mini' + (!preview ? ' primary' : '')} onClick={() => setPreview(false)}>配置权限组</button>
        <button className={'btn mini' + (preview ? ' primary' : '')} onClick={() => setPreview(true)}>成员权限预览</button>
      </div>}
      {preview && <MemberPreview members={members} />}
      {doc && !preview && (
        <div className="rights-layout">
          <nav aria-label="权限组">
            <strong>{doc.title}</strong>
            {doc.groups.map((row, i) => (
              <button
                key={row.id}
                className={i === index ? 'chosen' : ''}
                onClick={() => setIndex(i)}
              >
                {row.name}
              </button>
            ))}
            <button onClick={add}>
              <Plus size={14} /> 添加权限组
            </button>
          </nav>
          {g && (
            <div className="admin-form">
              <Control label="权限组名称">
                <input value={g.name} onChange={(e) => change({ name: e.target.value })} />
              </Control>
              <label>
                <input
                  type="checkbox"
                  checked={g.everyone}
                  onChange={(e) => change({ everyone: e.target.checked })}
                />{' '}
                所有启用成员
              </label>
              {!g.everyone && (
                <>
                  <Checks
                    label="匹配岗位"
                    items={Object.entries(quote ? { ...roles, ...quoteRoles } : roles)}
                    value={g.roles}
                    change={(roles) => change({ roles })}
                  />
                  <details>
                    <summary>指定成员及部门</summary>
                    <Checks
                      label="指定成员"
                      items={members.map((p) => [p.id, p.name + ' · ' + p.id + (p.active ? '' : '（停用）')])}
                      value={g.members}
                      change={(members) => change({ members })}
                    />
                    <Checks
                      label="指定部门"
                      items={[
                        ...new Set(
                          [...members.map((p) => p.department), ...g.departments].filter(Boolean),
                        ),
                      ].map((d) => [d, d])}
                      value={g.departments}
                      change={(departments) => change({ departments })}
                    />
                  </details>
                </>
              )}
              <Checks
                label="操作权限"
                items={quote ? Object.entries(quoteActions).filter(([k]) => !reservedActions[k]) : Object.entries(actionLabels)}
                value={g.actions}
                change={(actions) => change({ actions })}
              />
              {quote && <Checks label="原始记录管理权限（仅登记，功能尚未开放）" items={Object.entries(reservedActions)}
                value={g.actions} change={actions => change({ actions })} />}
              <Control label="数据范围">
                <select value={g.scope} onChange={(e) => change({ scope: e.target.value })}>
                  {Object.entries(scopeLabels).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Control>
              <Control label="字段范围">
                <select value={g.fieldMode} onChange={(e) => change({ fieldMode: e.target.value,
                  ...(e.target.value === 'list' && g.editFields && { editFields:g.editFields.filter(k => g.fields.includes(k)) }) })}>
                  {Object.entries(fieldModes).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Control>
              {g.fieldMode === 'list' && (
                <Checks
                  label={'可见字段 · ' + g.fields.length + ' 项'}
                  items={doc.fields.map((f) => [f.id, f.label])}
                  value={g.fields}
                  change={(fields) => change({ fields, ...(g.editFields && { editFields:g.editFields.filter(k => fields.includes(k)) }) })}
                />
              )}
              {quote && <>
                <label><input type="checkbox" checked={g.editFields != null}
                  onChange={e => change({ editFields: e.target.checked ? [] : null })} /> 单独限制可编辑字段</label>
                {g.editFields && <Checks label={'可编辑字段 · ' + g.editFields.length + ' 项'}
                  items={doc.fields.filter(f => f.type && f.type !== 'heading' &&
                    (g.fieldMode !== 'list' || g.fields.includes(f.id))).map(f => [f.id, f.label])}
                  value={g.editFields} change={editFields => change({ editFields })} />}
                <small className="muted">勾选后留空表示只读。办理时还需发起或办理授权、节点可编辑及上级子表权限。原始记录的编辑清单不授予流程改价权限。</small>
              </>}
              <p className="muted">同一人的多组授权按操作、单据和字段合并。保存后立即生效。</p>
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setDoc({ ...doc, groups: doc.groups.filter((_, i) => i !== index) });
                  setIndex(Math.max(0, index - 1));
                }}
              >
                移除此权限组
              </button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
