import {assemblyForms,assemblyButtons,A2,C3} from '../shared/assembly.js';
import {AssemblyPicker} from './AssemblyPanel.jsx';
import KitPanel from './KitPanel.jsx';
import {kitForms,kitActions,KIT_SHIP} from '../shared/kit.js';
import {ShippingPanel,shipButtons} from './ShippingForm.jsx';
import {localLoad} from '../shared/shipping.js';
import { people } from './directory.js';
import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  ArrowUpRight,
  ChevronRight,
  ArrowLeft,
  Inbox,
  FileText,
  Clock3,
  CheckCircle2,
  UserRound,
  History,
  CornerDownLeft,
  Save,
  Send,
  LayoutGrid,
  FolderOpen,
} from 'lucide-react';
import { flushSync } from 'react-dom';
import { RecordTools, PrintDocument } from './RecordTools.jsx';
import CustomerQuotation from './CustomerQuotation.jsx';
import { roles, defaultValues, uid, access, activeNode, roundInput } from '../shared/model.js';
import { reviewId, variance } from '../shared/quote-control.js';
import { DealPanel } from './QuoteReview.jsx';
import QuoteLog from './QuoteLog.jsx';
import QuoteTrace, { TraceEvent } from './QuoteTrace.jsx';
import { api, Issues, fmtDate, FormGlyph } from './ui.jsx';
import {MaterialGuide} from './MaterialPaper.jsx';
import {materialNodes} from '../shared/materials.js';
const DesignPicker=React.lazy(()=>import('./DesignPicker.jsx'));
const ContractQuote=React.lazy(()=>import('./ContractQuote.jsx'));
import { PriceHistory } from './Pricing.jsx';
import {ProductionGuide,ProductionPicker} from './ProductionPlan.jsx';
import {StockPanel} from './StockForm.jsx';
import { Runtime, changedPayload, payload } from './Runtime.jsx';
const phases = {
  draft: '草稿',
  active: '办理中',
  stored: '已登记',
  stopped: '已结束',
  done: '已完成',
};
const person = (id) => people.find((p) => p.id === id)?.name || id;
const who = (a) =>
  a?.startsWith('role:')
    ? roles[a.slice(5)]
    : a?.startsWith('user:')
      ? person(a.slice(5))
      : a?.startsWith('users:')
        ? a.slice(6).split(',').map(person).join('、')
        : '—';

export function FormsHome({ forms, onOpen, onCreate, admin }) {
  const [query, setQuery] = useState('');
  const available = forms.filter((f) => admin || f.canStart);
  const show = available.filter((f) => f.title.includes(query));
  return (
    <main className="home-page">
      <div className="home-intro">
        <div>
          <div className="eyeline">
            <LayoutGrid size={14} />
            工作空间
          </div>
          <h1>我的表单</h1>
          <p>查看表单设计和已发布的填报入口。</p>
        </div>
        {admin && (
          <button className="btn primary" onClick={onCreate}>
            <Plus size={16} />
            新建空白表单
          </button>
        )}
      </div>
      <div className="list-bar">
        <h2>
          全部表单 <small>{available.length}</small>
        </h2>
        <div className="search">
          <Search size={15} />
          <input
            aria-label="查找表单"
            placeholder="查找表单"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="form-cards">
        {show.map((f) => (
          <button key={f.id} className="form-card" onClick={() => onOpen(f.id)}>
            <div className="card-top">
              <span className={'card-icon ' + (f.catalog ? 'green' : !f.workflow ? 'amber' : '')}>
                <FormGlyph form={f} />
              </span>
              <ArrowUpRight size={16} />
            </div>
            <h3>{f.title}</h3>
            <p>{f.description || '暂无表单说明'}</p>
            <footer>
              <span>{f.catalog ? '关联资料表' : f.workflow ? '流程表单' : '普通表单'}</span>
              <span className={'status ' + (f.published ? 'live' : 'draft')}>
                {f.published ? '已发布 v' + f.published : '设计草稿'}
              </span>
            </footer>
          </button>
        ))}
      </div>
      {!show.length && (
        <div className="empty-state">
          <FolderOpen />
          没有匹配的表单
        </div>
      )}
    </main>
  );
}
export function WorkList({ boot, navigate }) {
  const [records, setRecords] = useState([]),
    [tab, setTab] = useState('all'),
    [form, setForm] = useState(''),
    [query, setQ] = useState(''),
    [issues, setIssues] = useState([]),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    const load = () => api('/records')
      .then((r) => {
        if (current) {
          setRecords(r);
          setIssues([]);
        }
      })
      .catch((e) => current && setIssues([e.message]))
      .finally(() => current && setLoading(false));
    load();
    const refresh = setInterval(load, 5000);
    window.addEventListener('focus', load);
    return () => {
      current = false;
      clearInterval(refresh);
      window.removeEventListener('focus', load);
    };
  }, [boot.user.id]);
  const ownTasks = (r) => (r.pendingTasks || []).filter((task) => task.canAct && (r.phase === 'active' || task.returned)),
    pending = (r) => r.pendingTasks ? ownTasks(r).length > 0 : r.canAct && (r.phase === 'active' || r.returned),
    mine = (r) => r.owner === boot.user.id;
  const filtered = records.filter(
    (r) =>
      ({ all: true, todo: pending(r), mine: mine(r), processed: r.processed, copied: r.copied })[
        tab
      ] &&
      (!form || r.form === form) &&
      [r.name, r.title].some((x) => x.includes(query)),
  );
  return (
    <main className="home-page work-list">
      <div className="home-intro">
        <div>
          <div className="eyeline">
            <Inbox size={14} />
            业务工作台
          </div>
          <h1>记录与待办</h1>
          <p>
            {person(boot.user.id)} · {boot.user.roles.map((r) => roles[r]).join('、')}
          </p>
        </div>
      </div>
      <h2 className="area-title">发起填报</h2>
      <div className="launch-list">
        {boot.forms
          .filter((f) => f.published > 0 && f.canStart)
          .map((f) => (
            <button key={f.id} onClick={() => navigate('fill/' + f.id)}>
              <span className={'card-icon ' + (f.catalog ? 'green' : !f.workflow ? 'amber' : '')}>
                <FormGlyph form={f} size={19} />
              </span>
              <div>
                <b>{f.title}</b>
                <small>已发布 v{f.published}</small>
              </div>
              <ChevronRight size={15} />
            </button>
          ))}
      </div>
      <div className="data-box">
        <div className="list-bar">
          <div className="work-tabs">
            {[
              ['all', '全部记录', records.length],
              ['todo', '待我办理', records.reduce((n, r) => n + (r.pendingTasks ? ownTasks(r).length : Number(pending(r))), 0)],
              ['mine', '我发起的', records.filter(mine).length],
              ['processed', '我处理的', records.filter((r) => r.processed).length],
              ['copied', '抄送我的', records.filter((r) => r.copied).length],
            ].map(([k, t, n]) => (
              <button className={tab === k ? 'active' : ''} key={k} onClick={() => setTab(k)}>
                {t}
                <small>{n}</small>
              </button>
            ))}
          </div>
          <div className="list-filters">
            <select aria-label="筛选表单" value={form} onChange={(e) => setForm(e.target.value)}>
              <option value="">全部表单</option>
              {boot.forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
            <div className="search">
              <Search size={14} />
              <input
                aria-label="搜索记录"
                placeholder="搜索记录"
                value={query}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>
        </div>
        <Issues items={issues} />
        <div className="table-scroll">
          <table className="records-table">
            <thead>
              <tr>
                {['记录名称', '所属表单', '状态 / 节点', '办理人', '更新时间', ''].map((x, i) => (
                  <th key={i}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button className="record-link" onClick={() => navigate('record/' + r.id)}>
                      {r.name}
                    </button>
                  </td>
                  <td>
                    {r.title} <small>v{r.version}</small>
                  </td>
                  <td>
                    <span className={'pill phase-' + r.phase}>
                      {r.returned
                        ? '已回到发起节点'
                        : (r.pendingTasks?.length > 1)
                          ? r.pendingTasks.length + ' 项并行在办'
                        : r.phase === 'active'
                          ? r.node
                          : r.form==='sheet-production'&&r.phase==='done'?(r.workshop?'包装完工':'首道结束'):phases[r.phase]}
                    </span>
                  </td>
                  <td>{r.pendingTasks?.length > 1 ? '' : who(r.assigned)}</td>
                  <td>{fmtDate(r.updated)}</td>
                  <td>
                    {ownTasks(r).length ? <div className="record-task-actions">
                      {ownTasks(r).map((task) => <button className="text-btn" key={task.id} onClick={() => navigate('record/' + r.id + '/' + task.id)}>
                        {task.returned ? '重办' : '办理'} · {task.label}<ChevronRight size={12} />
                      </button>)}
                    </div> : <button className="text-btn" onClick={() => navigate('record/' + r.id)}>
                      {pending(r) ? '办理' : '查看'}<ChevronRight size={12} />
                    </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <div className="empty-state">
            <Inbox size={26} />
            {loading ? '载入中…' : '这里还没有记录'}
          </div>
        )}
      </div>
    </main>
  );
}
export function RecordPage({ route, boot, navigate, notify, onDirty, refresh }) {
  const [doc, setDoc] = useState(null),
    [values, setValues] = useState({}),
    [issues, setIssues] = useState([]),
    [busy, setBusy] = useState(false),
    [uploads, setUploads] = useState(0),
    [numberBusy, setNumberBusy] = useState(false),
    [comment, setComment] = useState(''),
    [reason, setReason] = useState(''),
    [snapshot, setSnapshot] = useState(null);
  const [retry,setRetry]=useState(null);
  const [auto,setAuto]=useState(true), [saved,setSaved]=useState('');
  const tickets = useRef({}),
    latestValues = useRef(values),
    issueRequest = useRef(null),
    numberLock = useRef(false),
    pageKey = useRef('');
  pageKey.current = [route.page, route.id, route.task, boot.user.id].join('/');
  const lock = useRef(false),
    request = useRef(null),
    dirtyRef = useRef(false);
  const change = (v) => {
    for (const f of doc?.schema.fields || []) {
      const rule = f.serial;
      if (rule?.period === 'month' && [rule.prefixLookup, rule.dateField].some((id) => latestValues.current[id] !== v[id])) {
        delete tickets.current[f.id];
        v = { ...v, [f.id]: '' };
      }
    }
    latestValues.current = v;
    setRetry(null);
    setValues(v);
    setIssues([]);
    dirtyRef.current = true;
    setSaved('');
    onDirty(true);
    request.current = null;
  };
  const reset = (d) => {
    setDoc(d);
    latestValues.current = d.values || defaultValues(d.schema.fields);
    if(d.assemblyRef)latestValues.current={...latestValues.current,_assemblyRef:d.assemblyRef};
    if(d.kitRef)latestValues.current={...latestValues.current,_kitRef:d.kitRef};
    if(d.shippingRef)latestValues.current={...latestValues.current,_shippingRef:d.shippingRef};
    if(d.stockRef)latestValues.current={...latestValues.current,_stockRef:d.stockRef};
    if (d.productionRef) latestValues.current = {...latestValues.current, _production:d.productionRef};
    if (d.designRef) latestValues.current = {...latestValues.current, _design:d.designRef};
    setValues(latestValues.current);
    dirtyRef.current = false;
    onDirty(false);
    request.current = null;
    setRetry(null);
    setComment('');
    setReason('');
    tickets.current = {};
    issueRequest.current = null;
  };
  useEffect(() => {
    let valid = true;
    setIssues([]);
    setDoc(null);
    setUploads(0);
    setNumberBusy(false);
    numberLock.current = false;
    onDirty(false);
    (async () => {
      try {
        if (route.page === 'fill') {
          const live = await api('/forms/' + route.id + '/live');
          if (!valid) return;
          const d = {
            form: live.id,
            version: live.version,
            schema: live.schema,
            sources: live.sources,
            permissionNode: live.permissionNode,
            canAct: live.canStart,
            owner: boot.user.id,
            phase: 'new',
            history: [],
          };
          const initial = live.initialValues || defaultValues(d.schema.fields),
            gathered = {};
          for (const f of d.schema.fields.filter(
            (f) =>
              d.canAct && f.type === 'serial' && f.serial.period !== 'month' && access(d.schema, d.permissionNode, f) !== 'hide',
          )) {
            const receipt = await api('/numbers', 'POST', {
              form: d.form,
              version: d.version,
              field: f.id,
              requestId: uid('number'),
            });
            Object.assign(initial, receipt.values);
            gathered[f.id] = receipt.ticket;
          }
          if (valid) {
            reset({ ...d, values: initial });
            tickets.current = gathered;
          }
        } else {
          const d = await api('/records/' + route.id + (route.task ? '?task=' + encodeURIComponent(route.task) : ''));
          if (valid) reset(d);
        }
      } catch (e) {
        if (valid) setIssues([e.message]);
      }
    })();
    return () => {
      valid = false;
    };
  }, [route.page, route.id, route.task, boot.user.id]);
  async function issue(f, valuesOnChange) {
    if (!doc || numberLock.current || lock.current) return;
    const key = pageKey.current;
    const rule = f.serial;
    const numberValues = valuesOnChange || latestValues.current;
    const monthly = rule.period === 'month';
    const lookupValue = monthly ? (numberValues[rule.prefixLookup] || '') : undefined;
    const dateValue = monthly ? numberValues[rule.dateField] : undefined;
    const intent = JSON.stringify([key, doc.rev, f.id, lookupValue, dateValue]);
    if (issueRequest.current?.intent !== intent) issueRequest.current = { intent, id: uid('number') };
    setIssues([]);
    numberLock.current = true;
    setNumberBusy(true);
    try {
      const r = await api('/numbers', 'POST', {
        form: doc.form,
        version: doc.version,
        record: doc.id,
        task: doc.taskId,
        rev: doc.rev,
        field: f.id,
        requestId: issueRequest.current.id,
        lookupValue,
        dateValue,
      });
      if (key !== pageKey.current) return;
      issueRequest.current = null;
      if (monthly && ((latestValues.current[rule.prefixLookup] || '') !== lookupValue || latestValues.current[rule.dateField] !== dateValue)) return;
      tickets.current[f.id] = r.ticket;
      latestValues.current = { ...latestValues.current, ...r.values };
      setValues(latestValues.current);
      request.current = null;
      dirtyRef.current = true;
      onDirty(true);
    } catch (e) {
      if (key === pageKey.current) setIssues([e.message]);
    } finally {
      if (key === pageKey.current) {
        numberLock.current = false;
        setNumberBusy(false);
      }
    }
  }
  const [stale,setStale]=useState(false);
  useEffect(()=>{
    setStale(false);
    if(!doc?.id||doc.form!=='quote'||!doc.canAct) return;
    let active=true;
    const check=async()=>{
      if(document.hidden||lock.current) return;
      try{
        const fresh=await api('/records/'+doc.id+'/revision');
        if(active && !lock.current && (fresh.rev!==doc.rev || !fresh.canAct)) setStale(true);
      }catch(e){if(active && [403,404].includes(e.status)){setDoc(null);setIssues([e.message]);onDirty(false);}}
    };
    window.addEventListener('focus',check);
    const timer=setInterval(check,6000);
    return ()=>{active=false;window.removeEventListener('focus',check);clearInterval(timer);};
  },[doc]);
  const mayAuto=!stale && doc?.form==='quote' && doc.canAct && doc.permissionNode?.actions?.save!==false &&
    ['new','draft','active'].includes(doc.phase) && (!doc.node || ['start','cost','business','track'].includes(doc.node)) &&
    doc.schema.fields.some(f=>f.id==='competitorPrice');
  useEffect(()=>{
    if(!mayAuto || !auto || busy || uploads || numberBusy || issues.length || !dirtyRef.current || comment || reason) return;
    const timer=setTimeout(()=>action('save',{},true),6000);
    return ()=>clearTimeout(timer);
  },[auto,mayAuto,busy,uploads,numberBusy,issues,doc,values,comment,reason]);
  async function action(mode, opts = {}, background=false) {
    if (!doc || lock.current || uploads || numberLock.current || stale) return;
    lock.current = true;
    setBusy(true);
    setRetry(null);
    setIssues([]);
    const key=pageKey.current;
    const regular = ['save', 'submit', 'back', 'transfer'].includes(mode);
    if (
      !regular &&
      dirtyRef.current &&
      !window.confirm('此操作将放弃当前未保存的表单修改，继续办理？')
    ) {
      lock.current = false;
      setBusy(false);
      return;
    }
    const extra = {
      ...opts,
      ...(doc.permissionNode?.actions?.comment && comment.trim() && regular
        ? { comment: comment.trim() }
        : {}),
    };
    const intent = JSON.stringify([mode, extra]);
    const token = request.current?.intent === intent ? request.current.id : uid('request');
    request.current = { intent, id: token };
    try {
      const valuesToWrite = opts.shippingLock||mode==='back'&&assemblyForms.includes(doc.form)?{}:regular && (doc.schema.flow.parallel && doc.id
        ? changedPayload(doc.schema, doc.permissionNode, doc.values, values)
        : payload(doc.schema, doc.permissionNode, values));
      const body = {
        form: doc.form,
        version: doc.version,
        rev: doc.rev,
        requestId: token,
        task: doc.taskId,
        taskRev: doc.taskRev,
        ...(doc.form==='sheet-design'?{designRef:values._design}:{}),
        ...(assemblyForms.includes(doc.form)&&values._assemblyRef&&{assemblyRef:values._assemblyRef}),
        ...(kitForms.includes(doc.form)&&values._kitRef&&{kitRef:values._kitRef}),
        ...(doc.form==='sheet-shipping'&&values._shippingRef&&{shippingRef:values._shippingRef}),
        ...(doc.form==='sheet-stock'&&values._stockRef&&{stockRef:values._stockRef}),
        ...(doc.form==='sheet-production'&&values._production&&{productionRef:values._production}),
        action: mode,
        ...extra,
        ...(regular
          ? { values: valuesToWrite, tickets: tickets.current }
          : {}),
      };
      const r = await api(
        doc.id ? '/records/' + doc.id : '/records',
        doc.id ? 'PATCH' : 'POST',
        body,
      );
      if(pageKey.current!==key) return;
      if (r.receiptOnly) {
        dirtyRef.current = false;
        onDirty(false);
        if(assemblyForms.includes(doc.form)){
          notify(mode==='back'?'已退回上一步':'成套单据已办理');navigate('assembly/mine',true);return;
        }
        if(kitForms.includes(doc.form)){
          notify(mode==='back'?'已退回上一步':'成套业务单已办理');navigate('kit/mine',true);return;
        }
        if(doc.form==='sheet-shipping'){
          notify(mode==='back'?'已退回上一步':'发货单已办理');
          navigate('shipping/mine',true);return;
        }
        const returned=doc.form==='sheet-stock'&&mode==='back';
        notify(returned?'已退回文员，预占已释放':'已保存。本账号的授权范围仅包含提交。');
        navigate(returned?'stock/mine':'work', true);
        return;
      }
      if (opts.print) {
        flushSync(() => setSnapshot({ doc, values, sources: doc.sources || {}, comment }));
        window.print();
        setSnapshot(null);
      }
      reset(r);
      setSaved(background?'已自动暂存 '+new Date().toLocaleTimeString():'');
      if (!background) notify(
        mode === 'save'
          ? opts.shippingLock?'已按实际入库批次锁定库存，请核对后提交':'记录已保存'
          : mode !== 'submit'
            ? {
                back: doc.form==='sheet-shipping'?(r.shipping?.posted?'已退回补正，原实发流水不变':r.shipping?.held?'已退回上一步，订单仍占用':'已退回，订单占用已释放'):doc.form==='sheet-stock'?'已退回文员，预占已释放':doc.schema.production?.workshop?'已退回返工，完成后须复检':'已回退',
                transfer: '已转交',
                reassign: '已调整当前办理人',
                withdraw: '已撤回',
                terminate: '流程已结束',
                reactivate: '流程已激活',
                handover: opts.target === '' ? '已取消交接' : '已指定交接人',
                acceptDeal: '复批通过，已中标结案',
                returnDeal: '已退回项目跟踪',
              }[mode]
            : assemblyForms.includes(r.form)?(r.phase==='done'?'全部待办已完成':doc.node==='review'?'评审通过，成套订单已入账':'提交成功，待办已更新')
            : kitForms.includes(r.form)?(r.phase==='done'?'本单已完成':r.node==='revise'?'已退回成套文员修改':'已提交，成套进度已更新')
            : r.form==='sheet-shipping'
              ? (r.phase==='done'?'发货流程已完成':r.node==='revise'?'已退回修改并释放订单占用':r.shipping?.posted?'办理完成，实发已记账':'办理完成，待办已更新')
            : r.form==='sheet-stock'
              ? (r.phase==='done'?'已按实收数量入库，订单进度已更新':'已预占申请数量，等待仓库确认')
            : r.form==='sheet-production'
              ? r.schema.production.workshop
                ? r.phase==='done'?'已确认包装，本批已计入完工':planning?'已下单，车间待办已派发':
                  '工序已提交'+(r.pendingTasks?.length?'，待办理：'+r.pendingTasks.map(t=>t.label).join('、'):'')
                : (r.phase==='done'?'本批首道任务已办结，后续生产尚未计完工':planning?'已下单，首道任务已派发':'已提交，其他首道任务待办理')
            : r.schema.flow.parallel
              ? (r.phase === 'done' ? '全部待办已完成，合同流程结束' : '已提交当前节点')
            : r.phase === 'active'
              ? '已流转到「' + activeNode(r.schema, r.node)?.label + '」'
              : '记录已提交',
      );
      if (route.page === 'fill') navigate('record/' + r.id, true);
      else if (route.task && route.task !== r.taskId && ['submit', 'back', 'withdraw', 'terminate'].includes(mode))
        navigate('record/' + r.id, true);
      if (r.schema.catalog) await refresh();
    } catch (e) {
      if (pageKey.current!==key) return;
      setIssues(e.issues?.length ? e.issues : [e.message]);
      if(e.orderRolledBack && e.status===503)setRetry({mode,opts,key});
      else if (e.status) request.current = null;
      if(background) {setSaved('暂存失败，请检查提示后重试');setAuto(false);}
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!doc)
    return (
      <main className="home-page">
        <Issues items={issues} />
        {!issues.length && '正在载入表单…'}
        <button className="text-btn" onClick={() => navigate('work')}>
          返回工作台
        </button>
      </main>
    );
  const viewKey=pageKey.current,assembly=assemblyForms.includes(doc.form),kit=kitForms.includes(doc.form);
  const shipping=doc.form==='sheet-shipping',mustLock=doc.kitGate==='waiting'||shipping&&doc.canAct&&localLoad.includes(doc.node)&&!doc.shipping?.posted&&!doc.shipping?.locked;
  const stock=doc.form==='sheet-stock',production=doc.form==='sheet-production',
    planning=production&&doc.canAct&&['start','planReview'].includes(doc.permissionNode?.id);
  const active = doc.schema.flow.enabled,
    current = activeNode(doc.schema, doc.node),
    reviewing = doc.form === 'quote' && doc.node === reviewId,
    diff = doc.form === 'quote' && doc.node === 'track' && doc.canAct && values.result === 'won'
      ? variance(doc.schema.flow.dealReview, doc.quotation?.total ?? values.offer,
          roundInput(doc.schema.fields.find(f => f.id === 'deal'), values.deal)) : null;
  return (
    <main className="record-page">
      <PrintDocument snapshot={snapshot} />
      <div className="record-top">
        <button className="text-btn muted" onClick={() => navigate(assembly?'assembly':kit?'kit':shipping?'shipping':stock?'stock':production?'production':doc.form === 'quote' ? 'quotes' : doc.form==='a1-contract'?'orders':doc.form==='sheet-design'?'orders/design':'work')}>
          <ArrowLeft size={15} />
          {assembly?'成套订单':kit?'成套工作台':shipping?'发货工作台':stock?'入库工作台':production?'生产工作台':doc.form === 'quote' ? '报价工作台' : doc.form==='a1-contract'?'合同与订单':doc.form==='sheet-design'?'设计确认':'记录与待办'}
        </button>
        <div className="record-heading">
          <div>
            <div className="title-line">
              <h1>{doc.schema.title}</h1>
              <span className="status live">v{doc.version}</span>
            </div>
            <p>{doc.schema.description}</p>
          </div>
          <div className="actions">
            {boot.unified&&doc.id&&['quote','a1-contract',A2,'a2-internal'].includes(doc.form)&&<button className="btn" onClick={()=>navigate('life/'+(doc.form==='quote'?'q-':'')+doc.id)}>{doc.form==='quote'?'查看关联合同':'履约详情'}</button>}
            {mayAuto && <label title="停止编辑 6 秒后保存到服务器，协作人可以看到。审批、意见与复批原因不自动保存。" className="pilot-auto">
              <input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>自动暂存 {saved}</label>}
            {doc.canAct && !reviewing && !stale && (
              <>
                {doc.permissionNode?.actions?.save !== false && <button
                  className="btn"
                  disabled={busy || !!uploads || numberBusy}
                  onClick={() => action('save')}
                >
                  <Save size={15} />
                  {doc.phase === 'new' || doc.phase === 'draft' ? '保存草稿' : '暂存修改'}
                </button>}
                <button
                  className="btn primary"
                  disabled={busy || !!uploads || numberBusy || mustLock}
                  onClick={() => action('submit', diff?.needsReview ? {dealReason:reason} : {})}
                >
                  <Send size={15} />
                  {assembly?(doc.form===C3&&doc.node==='receive'&&values.received==='wrong'?'退回原交货人重送':assemblyButtons[doc.node]||assemblyButtons[doc.form]):kit?(doc.form===KIT_SHIP&&doc.node==='load'&&doc.values.postedAt?'提交装车补正':kitActions[doc.node]||doc.schema.kit.submitLabel):shipping?(doc.shipping?.posted&&['load','directLoad'].includes(doc.node)?'提交装车补正':shipButtons[doc.node||'start']||'提交办理'):stock?(doc.node==='receive'?'确认入库':'提交入库申请'):planning?'确认生产下单':production?(doc.schema.production.workshop?(doc.node==='pack'?'确认包装完工':'提交工序'):'提交首道任务'):diff?.needsReview ? '提交成交复批' : active ? '提交办理' : doc.form==='sheet-design'?'提交设计确认':'提交登记'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      <Issues items={issues} />
      {retry?.key===pageKey.current&&<div className="info-banner">当前输入已保留。故障排除后可继续办理。
        <button className="text-btn" disabled={busy||stale||!!uploads||numberBusy} onClick={()=>action(retry.mode,retry.opts)}>重试本次操作</button></div>}
      {stale && <div className="info-banner" role="alert">该报价已被其他人办理或授权变化。已停止自动保存，当前输入未覆盖服务器。请先复制需要保留的内容再刷新。
        <button className="text-btn" onClick={()=>window.location.reload()}>重新打开</button></div>}
      {(doc.form==='a1-contract'&&doc.schema.source?.flowVersion==='V26'||boot.unified&&doc.form===A2)&&doc.canAct&&doc.phase==='new'&&doc.sources.quote&&
        <React.Suspense fallback={null}><ContractQuote {...{doc,values,change}} busy={busy||numberBusy}/></React.Suspense>}
      {doc.form==='quote' && doc.canAct && doc.phase==='new' && <div className="pilot-bar">
        <PriceHistory doc={doc} values={values} change={change}/><span>重新取号，仅复用获授权的备案资料</span></div>}
      {doc.form==='quote' && doc.node==='approve' && doc.canAct && <p className="info-banner">原「不同意」分支引用已删除字段。请填写意见后用手动回退选择目标节点。</p>}
      {doc.routing && <QuoteTrace key={'trace:'+doc.id+':'+doc.rev} doc={doc} person={person}
        refresh={async () => {
          if (busy || uploads || numberBusy) return;
          if (dirtyRef.current && !window.confirm('刷新将放弃本页未保存的修改，确认继续？')) return;
          const key = pageKey.current;
          setBusy(true);
          try {
            const latest = await api('/records/' + doc.id);
            if (pageKey.current === key) { reset(latest); setIssues([]); notify('已刷新流程状态'); }
          } catch(e) {
            if (pageKey.current === key) {
              if ([403,404].includes(e.status)) { setDoc(null); onDirty(false); }
              setIssues([e.message]);
            }
          } finally { setBusy(false); }
        }} busy={busy || !!uploads || numberBusy}/>}
      {doc.taskUnavailable && <div className="info-banner">此待办已关闭或已从当前账号移交。<button className="text-btn" onClick={() => navigate('record/' + doc.id)}>查看当前状态</button></div>}
      {!doc.canAct && doc.phase === 'new' && (
        <div className="info-banner">当前身份不在发起范围，可在右上角切换本地试用身份。</div>
      )}
      {doc.quotation && <CustomerQuotation key={'paper:' + doc.id + ':' + doc.quotation.edition}
        record={doc.id} quote={doc.quotation} />}
      {doc.quoteLog && <QuoteLog key={'history:' + doc.id + ':' + doc.rev} doc={doc} person={person}/>}
      {doc.schema.flow.dealReview?.enabled && <DealPanel key={'review:' + doc.id + ':' + doc.rev} doc={doc}
        diff={diff} values={values} reason={reason} setReason={setReason} action={action} busy={busy} />}
      <div className="record-columns">
        <section className="record-paper" inert={busy}>
          {doc.schema.materialRule&&doc.canAct&&materialNodes.includes(doc.node)&&<MaterialGuide key={doc.taskId} {...{doc,values}}/>}
          {assembly&&doc.form!==A2&&doc.canAct&&(!doc.node||doc.node==='start')&&<AssemblyPicker key={doc.taskId||doc.id||doc.form} {...{doc,values,change,route,busy}}/>}
          {doc.form===C3&&doc.canAct&&doc.node==='receive'&&<div className="info-banner">确认已送达时填写送达时间。未收到或发错会退回原交货人重送，保留整批柜码，不计入收货。</div>}
          {doc.form===C3&&doc.canAct&&doc.node==='send'&&doc.pendingTasks?.some(t=>t.returned)&&<div className="info-banner">本批需重新送货，请核对收货说明和原柜码。</div>}
          {doc.form===A2&&doc.canAct&&<div className="info-banner">{doc.node==='internalDone'?'请逐柜核对，全部内部单办结后确认。':doc.node==='designed'?'设计完成后，已通过 C3 确认收货的柜码可投产。':'评审入账，柜码留空自动生成。总经理审批仅限原站指定的已离职提交人，普通单跳过该支路。关联报价不回写。'} <button className="text-btn" onClick={()=>navigate('assembly/lines')}>成套订单台账</button></div>}
          {kit&&<KitPanel refreshDoc={()=>api('/records/'+doc.id+'?task='+encodeURIComponent(doc.taskId)).then(d=>{
            if(pageKey.current===viewKey&&doc.id===d.id){reset(d);setIssues([]);}
          }).catch(e=>setIssues([e.message]))} key={doc.taskId||doc.id||'new'} {...{doc,values,change,route,navigate,busy,boot}}/>}
          {shipping&&<ShippingPanel key={doc.taskId||doc.id||'new'} {...{doc,values,change,route,navigate,busy,action}}/>}
          {stock&&<StockPanel key={doc.taskId||doc.id||'new'} {...{doc,values,change,route,navigate,busy}}/>}
          {planning?<ProductionPicker key={doc.id||'new'} {...{doc,values,change,route}} busy={busy||!!uploads||numberBusy}/>:
            production&&<ProductionGuide {...{doc,navigate}}/>}
          {doc.form==='sheet-design'&&doc.canAct&&<React.Suspense fallback={<div role="status">正在读取设计任务…</div>}>
            <DesignPicker key={doc.id||'new'} {...{doc,values,change,route}} busy={busy||!!uploads} people={boot.people}/>
          </React.Suspense>}
          {doc.form==='sheet-design'&&doc.phase==='stored'&&<div className="info-banner">设计已确认并更新订单进度。 {boot.internalPreview||boot.unified?<button className="text-btn" onClick={()=>navigate('orders/design')}>查看设计任务</button>:<button className="text-btn" onClick={()=>navigate('orders/lines')}>查看订单明细</button>}</div>}
          <Runtime
            schema={doc.schema}
            node={doc.permissionNode}
            values={values}
            onChange={change}
            readOnly={!doc.canAct||mustLock}
            sources={doc.sources || {}}
            actor={boot.user.id}
            record={doc}
            onUploadBusy={(delta) => setUploads((n) => n + delta)}
            onIssue={
              doc.canAct && ['new', 'draft'].includes(doc.phase) && !numberBusy ? issue : undefined
            }
          />
          {!reviewing && <RecordTools
            doc={doc}
            values={values}
            action={action}
            busy={busy || !!uploads || numberBusy}
            comment={comment}
            setComment={(v) => {
              setComment(v);
              setRetry(null);
              onDirty(true);
              dirtyRef.current = true;
              request.current = null;
            }}
          />}
        </section>
        <aside className="record-aside">
          <h3>
            <History size={16} />
            办理记录
          </h3>
          <dl>
            <dt>当前状态</dt>
            <dd>{doc.phase === 'new' ? '待填报' : production&&doc.phase==='done'?(doc.schema.production.workshop?'包装完工':'首道结束'):phases[doc.phase]}</dd>
            {active && (doc.taskId || !doc.schema.flow.parallel) && (
              <>
                <dt>当前节点</dt>
                <dd>
                  {current?.label || (doc.routing ? '—' : doc.schema.flow.nodes.find((n) => n.kind === 'start')?.label)}
                </dd>
                <dt>办理人</dt>
                <dd>{doc.routing?.current?.length ? doc.routing.current.map(person).join('、') : who(doc.assigned) || '—'}</dd>
              </>
            )}
            {doc.deadline && (
              <>
                <dt>办理截止</dt>
                <dd>{fmtDate(doc.deadline)}</dd>
              </>
            )}
            <dt>表单版本</dt>
            <dd>v{doc.version}</dd>
          </dl>
          {doc.pendingTasks?.length > 0 && <section className="record-live-tasks">
            <h4>在办任务（{doc.pendingTasks.length}）</h4>
            {doc.pendingTasks.map((task) => <div className="record-live-task" key={task.id}>
              <div><strong>{task.label}</strong><small>{who(task.assigned) || '—'}{task.returned ? ' · 回退重办' : ''}</small></div>
              {task.id === doc.taskId ? <span className="pill phase-active">当前</span> :
                (task.canAct || doc.canManageTasks) && <button className="text-btn" onClick={() => navigate('record/' + doc.id + '/' + task.id)}>打开待办</button>}
            </div>)}
          </section>}
          {doc.routing ? <div className="qt-aside">
            {!doc.routing.canTrace ? <small>当前权限或流程设置未开放流程动态</small> :
              [...doc.history].reverse().map((h,i) => <TraceEvent compact key={i} h={h} person={person}/>)}
          </div> : <div className="timeline">
            {[...(doc.history || [])].reverse().map((h, i) => (
              <div key={i}>
                <i />
                <section>
                  <strong>
                    {person(h.actor)} · {h.action}
                  </strong>
                  <p>
                    {h.fromLabel}
                    {h.from !== h.to && h.toLabel ? ' → ' + h.toLabel : ''}
                  </p>
                  {h.decision && <small>{h.decision}</small>}
                  {h.cancelled?.length > 0 && <p>已关闭待办　{h.cancelled.join('、')}</p>}
                  {h.finished && <p>全部待办已完成</p>}
                  {h.comment && <p>操作意见　{h.comment}</p>}
                  {h.copied?.length > 0 && <p>抄送　{h.copied.map(person).join('、')}</p>}
                  {h.changes?.map((c) => (
                    <p key={c.field}>
                      {c.label}{c.amount || (c.number ? '' : '覆写')}　{c.from ?? (c.amount ? '—' : c.number ? '未取号' : '公式值')} → {c.to ?? '—'}
                    </p>
                  ))}
                  {h.print && <small>已请求打印</small>}
                  <time>{fmtDate(h.at)}</time>
                </section>
              </div>
            ))}
            {!doc.history?.length && <small>保存或提交后显示办理记录</small>}
          </div>}
        </aside>
      </div>
    </main>
  );
}
