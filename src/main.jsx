import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BriefcaseBusiness as HomeDesk,
  LayoutGrid,
  ClipboardList,
  Factory,
  Warehouse,
  Truck,
  Boxes,
  PanelsTopLeft,
  Workflow,
  Inbox,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronRight,
  Plus,
  Eye,
  Save,
  Send,
  Check,
  CheckCircle2,
  Monitor,
  UserRound,
  Database,
  FileText,
  Globe,
  ExternalLink,
  Copy,
  ArrowUpRight,
  Layers,
  SlidersHorizontal,
  ChevronLeft,
  UsersRound,
  PanelTop,
  Zap,
} from 'lucide-react';
import Designer from './Designer.jsx';
const Boards=React.lazy(()=>import('./Boards.jsx'));
import InboxPage, { QuoteUnread } from './Inbox.jsx';
import { recipients, dateCode, hasRole } from '../shared/participants.js';
import { FormsHome, WorkList, RecordPage } from './Workspace.jsx';
const MaterialRule=React.lazy(()=>import('./MaterialRule.jsx'));
const DesignRule=React.lazy(()=>import('./DesignRule.jsx'));
const OrderAutomation=React.lazy(()=>import('./OrderAutomation.jsx'));
import {ShippingRule} from './ShippingForm.jsx';
import {assemblyForms} from '../shared/assembly.js';
import {AssemblyRule} from './AssemblyPanel.jsx';
const Lifecycle=React.lazy(()=>import('./Lifecycle.jsx'));
const AssemblyDesk=React.lazy(()=>import('./AssemblyDesk.jsx'));
import KitRule from './KitRule.jsx';
import {kitForms} from '../shared/kit.js';
const KitDesk=React.lazy(()=>import('./KitDesk.jsx'));
const ShippingDesk=React.lazy(()=>import('./ShippingDesk.jsx'));
import {StockRule} from './StockForm.jsx';
const StockDesk=React.lazy(()=>import('./StockDesk.jsx'));
import {ProductionRule} from './ProductionPlan.jsx';
const ProductionDesk=React.lazy(()=>import('./ProductionDesk.jsx'));
const OrderDesk=React.lazy(()=>import('./OrderDesk.jsx'));
const QuoteDesk=React.lazy(()=>import('./QuoteDesk.jsx'));
import { Runtime } from './Runtime.jsx';
import { api, Issues, Dialog, Control, Notice, IconBtn, FormGlyph, fmtDate } from './ui.jsx';
import { people, setDirectory } from './directory.js';
import { Login, Members, FormRights, ChangePassword } from './Access.jsx';
import WritebackSettings from './WritebackSettings.jsx';
import './access.css';
import { roles, allFields, defaultValues } from '../shared/model.js';
import { numberContext } from '../shared/registration.js';
import { checkSchema } from '../shared/validation.js';
import { PaperSettings } from './PaperSettings.jsx';
import { canPilot, pilotSchema } from '../shared/quote-pilot.js';
import './pilot.css';
import { canAddQuoteDetails, addQuoteDetails } from '../shared/quote-details.js';
import './style.css';
import './views.css';
import './center.css';
const FlowEditor = React.lazy(() => import('./FlowEditor.jsx'));

function getRoute(hash) {
  const [page, id, task] = String(hash || 'design/quote')
    .replace(/^#\/?/, '')
    .split('/');
  return {
    page: [
      'forms',
      'design',
      'flow',
      'work',
      'quotes',
      'orders',
      'production',
      'stock',
      'shipping',
      'kit',
      'assembly',
      'life',
      'fill',
      'record',
      'boards',
      'notices',
      'members',
    ].includes(page)
      ? page
      : 'forms',
    id: id || (['design', 'flow'].includes(page) ? 'quote' : ''),
    task: page === 'record' || page === 'production' || (page==='kit'&&id==='receipts') || (page === 'fill' && ['sheet-production','sheet-design','sheet-stock','sheet-shipping',...kitForms,...assemblyForms].includes(id)) ? task : undefined,
  };
}
const isEditor = (p) => p === 'design' || p === 'flow';
const routes = [
  ['life','履约',HomeDesk],
  ['forms', '表单库', LayoutGrid],
  ['design', '设计器', PanelsTopLeft],
  ['flow', '流程', Workflow],
  ['work', '工作台', Inbox],
  ['quotes', '报价', FileText],
  ['orders', '订单', ClipboardList],
  ['production', '生产', Factory],
  ['stock', '入库', Warehouse],
  ['shipping', '发货', Truck],
  ['assembly', '成套订单', Layers],
  ['kit', '成套', Boxes],
  ['boards', '看板', BarChart3],
  ['notices', '通知', Bell],
  ['members', '成员', UsersRound],
];
function Preview({ schema, sources, onClose }) {
  const [values, setValues] = useState(() => defaultValues(schema.fields, { actor: 'sales', stamp: new Date() })),
    [simulate, setSimulate] = useState('all'),
    [actor, setActor] = useState('sales'),
    [mobile, setMobile] = useState(false);
  const serialCounter = useRef(0);
  const node =
    simulate === 'all'
      ? { id: 'all-preview', kind: 'start', permissions: Object.fromEntries(allFields(schema).map((f) => [f.id, f.visibility === 'read' ? 'read' : 'edit'])) }
      : schema.flow.nodes.find((n) => n.id === simulate);
  const member = people.find((u) => u.id === actor);
  const permitted =
    simulate === 'all' ||
    (!['end', 'cc'].includes(node?.kind) &&
      (node?.assign.mode === 'any' ||
        (node?.assign.mode === 'role' && hasRole(member, node.assign.value)) ||
        (node?.assign.mode === 'creator' && actor === 'sales') ||
        (node?.assign.mode === 'anyOf' &&
          recipients(node.assign.targets, 'sales', values, people).includes(actor)) ||
        (node?.assign.mode === 'field' && values[node.assign.value] === actor)));
  const s = schema.flow.enabled ? schema : { ...schema, flow: { ...schema.flow, enabled: false } };
  return (
    <Dialog
      wide
      title="表单预览"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={onClose}>
          返回设计
        </button>
      }
    >
      <div className="preview-controls">
        {s.flow.enabled && (
          <>
            <Control label="预览节点">
              <select value={simulate} onChange={(e) => setSimulate(e.target.value)}>
                <option value="all">设计视角 · 全部字段</option>
                {s.flow.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            </Control>
            {simulate !== 'all' && (
              <Control label="模拟成员">
                <select value={actor} onChange={(e) => setActor(e.target.value)}>
                  {people
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.roles.map((r) => roles[r]).join('、')}
                      </option>
                    ))}
                </select>
              </Control>
            )}
          </>
        )}
        <button className="btn mini" onClick={() => setMobile(!mobile)}>
          {mobile ? '桌面宽度' : '窄屏宽度'}
        </button>
      </div>
      {!permitted && <p className="info-banner">模拟成员在此节点为只读。</p>}
      <div className={'preview-paper ' + (mobile ? 'narrow' : '')}>
        <h2>{schema.title}</h2>
        <Runtime
          schema={s}
          node={node}
          values={values}
          onChange={setValues}
          sources={sources}
          readOnly={!permitted}
          actor={actor}
          onIssue={
            permitted && (simulate === 'all' || node.kind === 'start')
              ? (f) => {
                  const day = dateCode(new Date()),
                    n = ++serialCounter.current,
                    r = f.serial;
                  setValues((v) => {
                    const monthly = r.period === 'month';
                    const binding = monthly && numberContext(r, v);
                    if (monthly && (!binding.period || !binding.prefix)) return v;
                    const period = monthly ? binding.period.slice(2).replace('-', '') : day;
                    return {
                      ...v,
                      [f.id]: (monthly ? binding.prefix + '-' : r.prefix) + period + String(n).padStart(r.digits, '0').slice(-r.digits),
                      ...Object.fromEntries([[r.sequence, String(n)], [r.date, period], [r.reset, period],
                        [r.key, period + String(n)]].filter(([id]) => id)),
                    };
                  });
                }
              : undefined
          }
          preview
        />
      </div>
    </Dialog>
  );
}
function App() {
  const quoteMemory = useRef(null);
  const [route, setRoute] = useState(() => getRoute(location.hash)),
    [boot, setBoot] = useState(null),
    [bootError, setBootError] = useState(''),
    [draft, setDraft] = useState(null),
    [schema, setSchema] = useState(null),
    [notice, setNotice] = useState(null),
    [popup, setPopup] = useState(null),
    [name, setName] = useState(''),
    [errors, setErrors] = useState([]),
    [saving, setSaving] = useState(false),
    [menu, setMenu] = useState(''),
    [bizDirty, setBizDirty] = useState(false);
  const toastTimer = useRef(null),
    skipHash = useRef(''),
    routeRef = useRef(route),
    guardRef = useRef(() => true),
    lastForm = useRef('quote'),
    saveLock = useRef(false);
  const dirty = !!draft && !!schema && JSON.stringify(draft.schema) !== JSON.stringify(schema);
  const actor = boot?.user,
    admin = hasRole(actor, 'admin'),
    editing = isEditor(route.page);
  useEffect(() => { if (!actor) quoteMemory.current = null; },[actor?.id]);
  const refresh = useCallback(async () => {
    const data = await api('/bootstrap');
    document.title=data.unified?'订单管理中心 · 本机试测':'表单工作室';
    setDirectory(data.people);
    setBootError('');
    setBoot(data);
    return data;
  }, []);
  const notify = useCallback((msg, error = false) => {
    setNotice({ text: msg, error });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(null), 3800);
  }, []);
  useEffect(() => {
    const expired = () => {
      setBoot(null);
      setBootError('auth');
      setDirectory([]);
      setDraft(null);
      setSchema(null);
      setBizDirty(false);
      setPopup(null);
      setMenu('');
      setNotice(null);
    };
    window.addEventListener('studio-session-ended', expired);
    refresh().catch((e) => (e.status === 401 ? expired() : setBootError(e.message)));
    return () => window.removeEventListener('studio-session-ended', expired);
  }, []);
  const confirmLeave = (to) => {
    const r = routeRef.current;
    if (isEditor(r.page) && isEditor(to.page) && to.id === r.id) return true;
    if (dirty && isEditor(r.page))
      return window.confirm('设计草稿还有未保存修改，离开并放弃这些修改？');
    if (bizDirty && ['record', 'fill'].includes(r.page))
      return window.confirm('当前记录尚未保存，确认离开？');
    return true;
  };
  guardRef.current = confirmLeave;
  routeRef.current = route;
  function navigate(path, force = false) {
    const next = getRoute(path);
    if (!force && !confirmLeave(next)) return false;
    const hash = '#/' + path;
    if (location.hash === hash) return true;
    skipHash.current = hash;
    location.hash = hash;
    return true;
  }
  useEffect(() => {
    const change = () => {
      const next = getRoute(location.hash);
      if (skipHash.current !== location.hash && !guardRef.current(next)) {
        const r = routeRef.current;
        history.replaceState(null, '', '#/' + [r.page, r.id, r.task].filter(Boolean).join('/'));
        return;
      }
      skipHash.current = '';
      setMenu('');
      setPopup(null);
      setErrors([]);
      setBizDirty(false);
      setRoute(next);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    const before = (e) => {
      if ((dirty && editing) || bizDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [dirty, bizDirty, editing]);
  useEffect(() => {
    if (!boot) return;
    if(boot.unified&&!location.hash){navigate('life',true);return}
    if (!admin && (editing || route.page === 'members')) navigate('work', true);
    if(boot.internalPreview&&!admin){
      // A new shift may log in on the previous operator's workbench.
      const desks={assembly:assemblyForms,production:['sheet-production'],stock:['sheet-stock'],
        kit:kitForms,orders:['a1-contract'],shipping:['sheet-shipping']};
      const visible=page=>boot.forms.some(f=>desks[page].includes(f.id));
      if(Object.hasOwn(desks,route.page)&&!visible(route.page)){
        const landing=['stock','assembly','production','kit','orders','shipping'].find(visible);
        navigate(landing||'work',true);
      }
    }
  }, [actor?.id, route.page]);
  const desired = admin && editing ? route.id : null;
  useEffect(() => {
    if (!desired) return;
    let active = true;
    lastForm.current = desired;
    setDraft(null);
    setSchema(null);
    api('/forms/' + desired + '/draft')
      .then((d) => {
        if (active) {
          setDraft(d);
          setSchema(d.schema);
        }
      })
      .catch((e) => {
        if (active) setErrors([e.message]);
      });
    return () => {
      active = false;
    };
  }, [desired, actor?.id]);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => {
      if (!e.target.closest('[data-menu]')) setMenu('');
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  async function signOut() {
    if ((dirty || bizDirty) && !window.confirm('还有未保存的修改，确认退出？')) return;
    try {
      await api('/auth/logout', 'POST', {});
      window.dispatchEvent(new Event('studio-session-ended'));
    } catch (e) {
      notify(e.message, true);
    }
  }
  function openNew() {
    setName('');
    setErrors([]);
    setMenu('');
    setPopup('new');
  }
  async function create() {
    if (!name.trim() || saveLock.current) return;
    if (!confirmLeave({ page: 'forms', id: '' })) return;
    saveLock.current = true;
    setSaving(true);
    try {
      const d = await api('/forms', 'POST', { title: name.trim() });
      await refresh();
      setPopup(null);
      navigate('design/' + d.id, true);
      notify('已创建空白表单');
    } catch (e) {
      setErrors(e.issues?.length ? e.issues : [e.message]);
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }
  async function save(publish) {
    if (!schema || saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setErrors([]);
    try {
      const d = await api(
        '/forms/' + draft.id + (publish ? '/publish' : '/draft'),
        publish ? 'POST' : 'PUT',
        { schema, rev: draft.rev },
      );
      setDraft(d);
      setSchema(d.schema);
      await refresh();
      setPopup(publish ? 'published' : null);
      notify(publish ? '已发布 v' + d.published : '设计草稿已保存');
    } catch (e) {
      setErrors(e.issues?.length ? e.issues : [e.message]);
      if (!publish) setPopup('issues');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }
  function publishDialog() {
    setErrors(checkSchema(schema, boot.sources, boot.people, draft.id));
    setPopup('publish');
  }
  async function copyEntry() {
    try {
      await navigator.clipboard.writeText(location.origin + '/#/fill/' + draft.id);
      notify('已复制填报地址');
    } catch {
      notify('可从填报入口的地址栏复制链接', true);
    }
  }
  if (!boot && bootError === 'auth') return <Login onLogin={refresh} />;
  if (!boot)
    return (
      <div className="loading-screen">
        <img src="/studio.svg" alt="" />
        <h2>表单工作室</h2>
        <p>{bootError || '正在打开工作空间…'}</p>
        {bootError && (
          <button className="btn" onClick={() => location.reload()}>
            重新连接
          </button>
        )}
      </div>
    );
  const work = ['work', 'fill', 'record'].includes(route.page),
    title = {
      design: '表单设计',
      flow: '流程设定',
      forms: '表单库',
      work: '业务工作台',
      quotes: route.id === 'catalog' ? (boot.unified?'共用基础资料':'报价基础资料') : '报价管理',
      orders: '合同与订单',
      production: '钣金生产计划',
      stock: '成品入库与库存',
      shipping: '发货与出库',
      life: '订单履约中心',
      assembly: '成套订单',
      kit: '成套履约',
      fill: '发起填报',
      record: '业务记录',
      boards: '报价看板',
      notices: '站内通知',
      members: '成员与岗位',
    }[route.page];
  const newVersion = (draft?.published || 0) + 1,
    willPublish = dirty || draft?.changed || !draft?.published;
  return (
    <div className="app-shell">
      <aside className="rail">
        <button className="brand" aria-label="表单工作室首页" onClick={() => navigate('forms')}>
          <img src="/studio.svg" alt="" />
        </button>
        <div className="rail-rule" />
        <nav>
          {routes
            .filter(
              ([k]) =>
                (k !== 'life' || boot.unified) &&
                (k !== 'boards' || boot.canSeeBoards) &&
                (k !== 'assembly' || boot.forms.some(f=>assemblyForms.includes(f.id))) &&
                (k !== 'kit' || boot.forms.some(f=>kitForms.includes(f.id))) &&
                (k !== 'shipping' || boot.forms.some(f=>f.id==='sheet-shipping')) &&
                (k !== 'stock' || boot.forms.some(f=>f.id==='sheet-stock')) &&
                (k !== 'production' || boot.forms.some(f=>f.id==='sheet-production')) &&
                (k !== 'orders' || boot.forms.some(f=>f.id==='a1-contract')) &&
                (k !== 'quotes' || boot.forms.some(f => f.id === 'quote')) &&
                (admin || (!isEditor(k) && k !== 'members')),
            )
            .map(([k, txt, I]) => (
              <button
                key={k}
                aria-label={txt}
                title={txt}
                className={route.page === k || (k === 'work' && work) ? 'active' : ''}
                onClick={() => navigate(isEditor(k) ? k + '/' + lastForm.current : k)}
              >
                <I size={21} strokeWidth={1.65} />
                <span>{txt}</span>
                  {k==='notices' && <QuoteUnread key={actor.id} actor={actor.id} page={route.page}/>}
              </button>
            ))}
        </nav>
        <div className="rail-bottom">
          <i />
          <Monitor size={18} />
          <small>本机</small>
        </div>
      </aside>
      <div className="app-body">
        <header className="global">
          <div className="product-title">{boot.unified?'订单中心 · 本机试测':boot.internalPreview?'内部钣金模拟 · 停服清空':boot.assemblyPreview?'成套订单模拟 · 停服清空':boot.kitPreview?'成套模拟 · 停服清空':boot.pilot?'隔离试用 · 1E-9':'表单工作室'}</div>
          <span className="global-divider" />
          <div className="breadcrumbs">
            工作空间 <ChevronRight size={13} />
            <span>{title}</span>
          </div>
          <div className="user-menu" data-menu>
            <button
              className="user-btn"
              aria-label="当前账号"
              onClick={() => setMenu(menu === 'user' ? '' : 'user')}
            >
              <span className="avatar">{actor.role === 'admin' ? '管' : actor.name.slice(-1)}</span>
              <span>{actor.name}</span>
              <ChevronDown size={13} />
            </button>
            {menu === 'user' && (
              <div className="dropdown user-dropdown">
                <strong>
                  {actor.name} · {actor.id}
                </strong>
                <p>
                  {actor.department}　{actor.roles.map((r) => roles[r]).join('、')}
                </p>
                {boot.unified&&<button onClick={()=>{setMenu('');setPopup('password')}}>修改我的密码</button>}
                <button onClick={signOut}>退出登录</button>
              </div>
            )}
          </div>
        </header>
        {editing && admin && (
          <>
            <header className="editor-head">
              <div className="editor-ident">
                <span className="editor-glyph">
                  <FormGlyph form={schema} />
                </span>
                <div>
                  <div className="switch-name" data-menu>
                    <button
                      aria-label="切换当前表单"
                      onClick={() => setMenu(menu === 'form' ? '' : 'form')}
                    >
                      <h1>{schema?.title || '加载表单…'}</h1>
                      <ChevronDown size={16} />
                    </button>
                    {menu === 'form' && (
                      <div className="dropdown forms-drop">
                        <strong>工作空间中的表单</strong>
                        {boot.forms.map((f) => (
                          <button key={f.id} onClick={() => navigate(route.page + '/' + f.id)}>
                            <FormGlyph form={f} size={15} />
                            <span>{f.title}</span>
                            {f.id === route.id && <Check size={14} />}
                          </button>
                        ))}
                        <button className="new-menu" onClick={openNew}>
                          <Plus size={15} />
                          新建空白表单
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="doc-meta">
                    <span className={'status ' + (draft?.published ? 'live' : 'draft')}>
                      {draft?.published ? '已发布 v' + draft.published : '未发布'}
                    </span>
                    <i />{' '}
                    <span>
                      {dirty
                        ? '有未保存修改'
                        : draft?.changed
                          ? '已保存草稿'
                          : schema?.flow.enabled
                            ? '流程表单'
                            : '普通表单'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="actions">
                {route.page === 'design' && route.id === 'quote' && schema && <PaperSettings schema={schema} onChange={setSchema}/>}
                {route.page === 'design' && route.id === 'quote' && schema && canPilot(schema) &&
                  <button className="btn" disabled={saving} onClick={()=>{
                    setSchema(pilotSchema(schema));
                    notify('经营字段已加入草稿，成本明细权限沿用原设置。请核对后发布');
                  }}>载入经营字段</button>}
                {route.page === 'design' && route.id === 'quote' && draft?.published === 2 &&
                  !dirty && !draft.changed && canAddQuoteDetails(schema) && (
                  <button className="btn" disabled={saving} onClick={() => {
                    setSchema(addQuoteDetails(schema));
                    notify('已载入成本与商务明细，请检查并发布新版本');
                  }}>
                    <Plus size={15} /> 载入报价明细
                  </button>
                )}
                {assemblyForms.includes(draft?.id)&&schema&&<button className="btn" disabled={saving} onClick={()=>setPopup('assembly-rule')}>成套订单规则</button>}
                {kitForms.includes(draft?.id)&&schema&&<button className="btn" disabled={saving} onClick={()=>setPopup('kit-rule')}>成套规则</button>}
                {draft?.id==='sheet-shipping'&&schema&&<button className="btn" disabled={saving} onClick={()=>setPopup('ship-rule')}>发货规则</button>}
                {draft?.id==='sheet-stock'&&schema&&<button className="btn" disabled={saving} onClick={()=>setPopup('stock-rule')}>入库规则</button>}
                {draft?.id==='sheet-production' && schema && (
                  <button className="btn" disabled={saving} onClick={()=>setPopup('production-rule')}>生产下单规则</button>
                )}
                {draft?.id==='sheet-design' && schema && (
                  <button className="btn" disabled={saving} onClick={()=>setPopup('design-rule')}>设计回写</button>
                )}
                {draft?.id==='a1-contract'&&schema?.source?.flowVersion==='V26'&&
                  <button className="btn" disabled={saving} onClick={()=>setPopup('material-rule')}>物料协同</button>}
                {draft?.id==='a1-contract' && schema && (
                  <button className="btn" disabled={saving} onClick={()=>setPopup('order-sync')}>订单同步</button>
                )}
                {schema?.flow.enabled && (schema.writeback || schema.fields.some((f) => f.type === 'lookup' && boot.sources[f.source]?.schema.flow.enabled)) && (
                  <button className="btn" onClick={() => setPopup('writeback')}>
                    <Zap size={15} /> 业务事件
                  </button>
                )}
                <button className="btn" disabled={!schema} onClick={() => setPopup('rights')}>
                  <UsersRound size={15} />
                  发布权限
                </button>
                <button
                  className="btn"
                  disabled={!schema || saving}
                  onClick={() => {
                    setErrors([]);
                    setPopup('preview');
                  }}
                >
                  <Eye size={16} />
                  预览
                </button>
                <button
                  className="btn save-draft"
                  disabled={!schema || saving}
                  onClick={() => save(false)}
                >
                  <Save size={15} />
                  保存草稿
                </button>
                <button
                  className="btn primary"
                  disabled={!schema || saving}
                  onClick={publishDialog}
                >
                  <Send size={15} />
                  发布
                </button>
              </div>
            </header>
            {schema ? (
              route.page === 'design' ? (
                <Designer
                  key={draft.id}
                  schema={schema}
                  onChange={setSchema}
                  sources={boot.sources}
                />
              ) : (
                <React.Suspense fallback={<div className="loading-pane">载入流程画布…</div>}>
                  <FlowEditor
                    key={draft.id}
                    schema={schema}
                    onChange={setSchema}
                    sources={boot.sources}
                  />
                </React.Suspense>
              )
            ) : (
              <div className="loading-pane">
                <Issues items={errors} />
                {!errors.length && '载入设计稿…'}
              </div>
            )}
          </>
        )}
        {route.page === 'forms' && (
          <FormsHome
            forms={boot.forms}
            admin={admin}
            onCreate={openNew}
            onOpen={(id) => navigate((admin ? 'design/' : 'fill/') + id)}
          />
        )}
        {route.page === 'boards' && (
          <React.Suspense fallback={<p role="status">正在读取看板…</p>}><Boards key={actor.id} page={route.id} actor={actor.id} navigate={navigate} /></React.Suspense>
        )}
        {route.page === 'notices' && (
          <InboxPage key={actor.id+':'+route.id} actor={actor.id} navigate={navigate} quotes={route.id==='quotes'} />
        )}
        {route.page === 'members' && admin && <Members refresh={refresh} notify={notify} />}
        {route.page === 'work' && <WorkList boot={boot} navigate={navigate} />}
        {route.page==='life'&&boot.unified&&<React.Suspense fallback={<p role="status">正在核对履约数据…</p>}><Lifecycle key={actor.id} {...{boot,navigate,route,admin,notify}}/></React.Suspense>}
        {route.page==='assembly'&&<React.Suspense fallback={<p role="status">正在读取成套订单…</p>}><AssemblyDesk key={actor.id} {...{boot,navigate,route,admin}}/></React.Suspense>}
        {route.page==='kit'&&<React.Suspense fallback={<p role="status">正在核对成套订单…</p>}><KitDesk key={actor.id} {...{boot,navigate,route,admin}}/></React.Suspense>}
        {route.page==='shipping'&&<React.Suspense fallback={<p role="status">正在核对发货进度…</p>}><ShippingDesk key={actor.id} {...{boot,navigate,route,admin}}/></React.Suspense>}
        {route.page === 'stock' && <React.Suspense fallback={<p role="status">正在读取成品入库…</p>}><StockDesk key={actor.id} {...{boot,navigate,route,admin,notify}}/></React.Suspense>}
        {route.page === 'production' && <React.Suspense fallback={<p role="status">正在读取生产计划…</p>}><ProductionDesk key={actor.id} {...{navigate,route,admin}}/></React.Suspense>}
        {route.page === 'orders' && <React.Suspense fallback={<p role="status">正在读取合同…</p>}><OrderDesk key={actor.id} {...{boot,navigate,route,admin}}/></React.Suspense>}
        {route.page === 'quotes' && <React.Suspense fallback={<p role="status">正在读取报价…</p>}><QuoteDesk key={actor.id} {...{ boot,route,navigate,admin,notify,refresh }} memory={quoteMemory}/></React.Suspense>}
        {route.page === 'fill' && !boot.forms.some(f => f.id === route.id && f.canStart) ?
          <main className="home-page"><Issues items={['当前岗位无权发起此表单']} /></main> : ['fill', 'record'].includes(route.page) && (
          <RecordPage
            route={route}
            boot={boot}
            navigate={navigate}
            notify={notify}
            refresh={refresh}
            onDirty={setBizDirty}
          />
        )}
      </div>
      {popup==='assembly-rule'&&schema?.assembly&&<AssemblyRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/>}
      {popup==='kit-rule'&&schema?.kit&&<KitRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/>}
      {popup==='ship-rule'&&draft?.id==='sheet-shipping'&&schema&&<ShippingRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/>}
      {popup==='password'&&boot.unified&&<ChangePassword close={()=>setPopup(null)} notify={notify}/>}
      {popup==='stock-rule'&&draft?.id==='sheet-stock'&&schema&&<StockRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/>}
      {popup==='production-rule'&&draft?.id==='sheet-production'&&schema&&(
        <ProductionRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/>
      )}
      {popup==='material-rule'&&draft?.id==='a1-contract'&&schema&&(
        <React.Suspense fallback={null}><MaterialRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/></React.Suspense>
      )}
      {popup === 'design-rule' && draft?.id==='sheet-design' && schema && (
        <React.Suspense fallback={null}><DesignRule schema={schema} onChange={setSchema} onClose={()=>setPopup(null)}/></React.Suspense>
      )}
      {popup === 'order-sync' && draft?.id==='a1-contract' && schema && (
        <React.Suspense fallback={null}><OrderAutomation schema={schema} draft={draft} onChange={setSchema} onClose={()=>setPopup(null)}/></React.Suspense>
      )}
      {popup === 'writeback' && draft && schema && (
        <WritebackSettings form={draft.id} schema={schema} draft={draft} sources={boot.sources}
          onChange={setSchema} onClose={() => setPopup(null)} onOpenRecord={(id) => navigate('record/' + id)} />
      )}
      {popup === 'rights' && draft && (
        <FormRights
          form={draft.id}
          members={boot.people}
          onClose={() => setPopup(null)}
          onSaved={async () => {
            await refresh();
            notify('发布权限已保存');
          }}
        />
      )}
      {popup === 'new' && (
        <Dialog
          title="新建空白表单"
          onClose={() => setPopup(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPopup(null)}>
                取消
              </button>
              <button className="btn primary" disabled={!name.trim() || saving} onClick={create}>
                创建设计稿
              </button>
            </>
          }
        >
          <Control label="表单名称">
            <input
              autoFocus
              maxLength="100"
              placeholder="例如：文件备案"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') create();
              }}
            />
          </Control>
          <Issues items={errors} />
        </Dialog>
      )}
      {popup === 'preview' && schema && (
        <Preview schema={schema} sources={boot.sources} onClose={() => setPopup(null)} />
      )}
      {popup === 'issues' && (
        <Dialog title="保存提示" onClose={() => setPopup(null)}>
          <Issues items={errors} />
          {errors.some((x) => x.includes('载入')) && (
            <button
              className="btn"
              onClick={() => {
                if (window.confirm('放弃本地修改，载入最新草稿？')) location.reload();
              }}
            >
              重新载入
            </button>
          )}
        </Dialog>
      )}
      {popup === 'publish' && schema && (
        <Dialog
          title="发布表单"
          onClose={() => setPopup(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPopup(null)}>
                返回设计
              </button>
              {willPublish && (
                <button
                  className="btn primary"
                  disabled={saving || !!errors.length}
                  onClick={() => save(true)}
                >
                  确认发布 v{newVersion}
                </button>
              )}
              {!willPublish && (
                <button className="btn primary" onClick={() => navigate('fill/' + draft.id, true)}>
                  打开填报入口
                </button>
              )}
            </>
          }
        >
          <div className="publish-title">
            <span className="card-icon">
              <FormGlyph form={schema} />
            </span>
            <div>
              <h3>{schema.title}</h3>
              <p>
                {schema.fields.length} 个字段 · {schema.tabs.length} 个页签
                {schema.flow.enabled ? ' · ' + schema.flow.nodes.length + ' 个流程节点' : ''}
              </p>
            </div>
          </div>
          <Issues items={errors} />
          {!errors.length && (
            <div className="success-line">
              <CheckCircle2 size={17} />
              {willPublish ? '字段引用与流程结构检查通过' : '当前设计已发布为 v' + draft.published}
            </div>
          )}
          {draft.id==='a1-contract'&&schema.orderSync&&<p className="explain">订单同步将随版本{schema.orderSync.enabled?'启用':'停用'}。关联报价回写{schema.writeback?.enabled?'已开启':'未开启'}。</p>}
          <p className="explain">发布版本将用于新建记录。在途单据继续使用发起时的表单和流程。</p>
        </Dialog>
      )}
      {popup === 'published' && (
        <Dialog
          title="表单已发布"
          onClose={() => setPopup(null)}
          footer={
            <>
              <button className="btn" onClick={copyEntry}>
                <Copy size={14} />
                复制填报地址
              </button>
              <button className="btn primary" onClick={() => navigate('fill/' + draft.id, true)}>
                打开填报入口
                <ArrowUpRight size={14} />
              </button>
            </>
          }
        >
          <div className="success-line">
            <CheckCircle2 size={18} />
            {schema.title} · v{draft.published} 已可填报
          </div>
        </Dialog>
      )}
      <Notice notice={notice} />
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
