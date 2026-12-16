import {ShippingLines,previewShipment} from './ShippingForm.jsx';
import {StockLines} from './StockForm.jsx';
import { hasRole } from '../shared/participants.js';
import { people } from './directory.js';
import React, { useState, useEffect, useId, useRef } from 'react';
import Decimal from 'decimal.js';
import {
  Plus,
  Trash2,
  UploadCloud,
  Paperclip,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Link2,
  Calculator,
  FileText,
  LockKeyhole,
} from 'lucide-react';
import {
  calculate,
  sumColumn,
  numberTargets,
  roundInput,
  defaultValues,
  access,
  fieldShown,
  empty,
  lookupChange,
  displayValue,
  uid,
} from '../shared/model.js';
import { deriveValues } from '../shared/derived.js';
import { amountIssues } from '../shared/quote-amounts.js';
import { IconBtn, Issues } from './ui.jsx';
import { orderPreview } from '../shared/order-preview.js';
import { candidate } from '../shared/registration.js';
import { PriceBatch, PriceHistory } from './Pricing.jsx';
import TableCopy from './TableCopy.jsx';

export function payload(schema, node, data) {
  const generated = numberTargets(schema);
  function collect(fields, input, parent) {
    const out = {};
    for (const f of fields) {
      if (
        access(schema, node, f, parent) !== 'edit' ||
        !fieldShown(f, input) ||
        f.derive ||
        f.system ||
        generated.has(f.id) ||
        ['serial', 'heading'].includes(f.type)
      )
        continue;
      if (f.type === 'formula') {
        if (f.allowOverride && Object.hasOwn(input._manual || {}, f.id))
          (out._manual ||= {})[f.id] = input._manual[f.id];
      } else if (Object.hasOwn(input, f.id)) {
        out[f.id] =
          f.type === 'table'
            ? (input[f.id] || []).map((r) => ({ ...collect(f.columns, r, f), _row: r._row }))
            : input[f.id];
      }
    }
    return out;
  }
  return collect(schema.fields, data);
}
export function changedPayload(schema, node, before, after) {
  const previous = payload(schema, node, before);
  const current = payload(schema, node, after);
  const result = Object.fromEntries(Object.entries(current).filter(([key, value]) =>
    key !== '_manual' && JSON.stringify(previous[key]) !== JSON.stringify(value)));
  for (const [key, value] of Object.entries(current._manual || {}))
    if (previous._manual?.[key] !== value) (result._manual ||= {})[key] = value;
  for (const key of Object.keys(previous._manual || {}))
    if (!Object.hasOwn(current._manual || {}, key)) (result._manual ||= {})[key] = '';
  return result;
}
async function uploadFile(file, f, record) {
  const url =
    '/api/files/content?' +
    new URLSearchParams({
      form: record.form,
      ver: String(record.version),
      field: f.id,
      ...(record.id ? { record: record.id } : {}),
      ...(record.taskId ? { task: record.taskId } : {}),
    });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: file,
  });
  if (!res.ok) throw Error((await res.json()).message || '附件上传失败');
  return res.json();
}
function ValueControl({
  f,
  v,
  values,
  sources,
  disabled,
  onChange,
  manual,
  aria,
  preview,
  onError,
  uid: htmlId,
  record,
  onIssue,
  onUploadBusy,
}) {
  const name = aria || f.label,
    common = {
      id: htmlId,
      'aria-label': name,
      disabled,
      value: v ?? '',
      onChange: (e) => onChange(e.target.value),
    };
  const [uploading, setUploading] = useState(false),
    [focused, setFocused] = useState(false);
  const uploadingNow = useRef(false),
    fileInput = useRef(null);
  if (f.type === 'serial')
    return (
      <div className="serial-control">
        <output aria-label={name}>{v || '待生成'}</output>
        {onIssue && !disabled && (
          <button type="button" className="text-btn" onClick={() => onIssue(f)}>
            {v ? '刷新编号' : '生成编号'}
          </button>
        )}
      </div>
    );
  if (f.type === 'heading') return <hr className="section-line" />;
  if (f.type === 'file') {
    const list = Array.isArray(v) ? v : [];
    const add = async (selected) => {
      if (!selected.length || disabled || uploadingNow.current) return;
      const limit = f.maxFiles || 12,
        maximum = f.maxMB || 5;
      if (list.length + selected.length > limit) {
        onError('每个字段最多 ' + limit + ' 个附件');
        return;
      }
      if (f.imagesOnly && selected.some(file=>!(/\.(jpe?g|png|gif|webp|bmp)$/i.test(file.name)))) {
        onError('请选择 JPG、PNG、WebP、GIF 或 BMP 图片');
        return;
      }
      if (selected.some((file) => file.size > maximum * 1048576)) {
        onError('单个附件上限 ' + maximum + ' MB');
        return;
      }
      uploadingNow.current = true;
      setUploading(true);
      onUploadBusy?.(1);
      onError('');
      const received = [];
      try {
        for (const file of selected)
          received.push(
            preview
              ? { id: uid('preview'), name: file.name, size: file.size }
              : await uploadFile(file, f, record),
          );
      } catch (e) {
        onError(e.message);
      } finally {
        if (received.length) onChange([...list, ...received]);
        uploadingNow.current = false;
        setUploading(false);
        onUploadBusy?.(-1);
      }
    };
    return (
      <div className="file-control">
        {list.map((a, i) => (
          <div className="file-chip" key={a.id}>
            <Paperclip size={14} />
            {preview ? (
              <span>{a.name}</span>
            ) : (
              <a href={'/api/files/' + encodeURIComponent(a.id)} download>
                {a.name}
              </a>
            )}
            {!disabled && (
              <IconBtn
                label={'移除 ' + a.name}
                disabled={uploading}
                onClick={() => onChange(list.filter((_, j) => i !== j))}
              >
                ×
              </IconBtn>
            )}
          </div>
        ))}
        {!disabled && (
          <label
            className="file-drop"
            tabIndex={uploading ? -1 : 0}
            title="选择、拖入或粘贴文件"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              add(Array.from(e.dataTransfer.files));
            }}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                add(Array.from(e.clipboardData.files));
              }
            }}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && ['Enter', ' '].includes(e.key)) {
                e.preventDefault();
                fileInput.current?.click();
              }
            }}
          >
            <UploadCloud size={17} />
            {uploading ? '正在上传…' : f.imagesOnly ? '选择图片' : '选择附件'}
            <input
              ref={fileInput}
              aria-label={name}
              type="file"
              accept={f.imagesOnly?'.jpg,.jpeg,.png,.webp,.gif,.bmp':undefined}
              multiple
              disabled={uploading}
              onChange={(e) => {
                const chosen = Array.from(e.target.files);
                e.target.value = '';
                add(chosen);
              }}
            />
            <small>
              单个文件 ≤ {f.maxMB || 5} MB · 最多 {f.maxFiles || 12} 个
            </small>
          </label>
        )}
        {disabled && !list.length && <span className="muted">—</span>}
      </div>
    );
  }
  if (f.type === 'formula') {
    const tableSum = f.rule?.op === 'sum' && f.rule.manualWhenEmpty;
    const linked = tableSum && values[f.rule.table]?.length > 0;
    return (
      <div className="formula-output">
        <Calculator size={14} />
        <output aria-label={name}>{empty(v) ? '—' : v}</output>
        {f.unit && <small>{f.unit}</small>}
        {linked && !disabled && <small>明细汇总</small>}
        {f.allowOverride && !disabled && !linked && (
          <input
            aria-label={name + (tableSum ? '手填总额' : '手工覆写')}
            placeholder={tableSum ? '手填总额' : '手工覆写'}
            type="number"
            step="any"
            value={manual.value ?? ''}
            onChange={(e) => manual.change(e.target.value)}
            onBlur={(e) => {
              const value = e.target.value,
                rounded = roundInput(f, value);
              if (rounded !== value) manual.change(rounded);
            }}
          />
        )}
      </div>
    );
  }
  if (f.type === 'memo')
    return <textarea {...common} placeholder={f.placeholder || '请输入' + f.label} rows="3" />;
  if (f.type === 'radio')
    return (
      <div className="radio-line" role="radiogroup" aria-label={name}>
        {(f.options || []).map((o) => (
          <label key={o.id}>
            <input
              type="radio"
              disabled={disabled}
              checked={v === o.id}
              onChange={() => onChange(o.id)}
              name={htmlId}
            />
            {o.label}
          </label>
        ))}
        {!disabled && !f.required && f.options?.length === 1 && v && (
          <button type="button" className="text-btn" onClick={() => onChange('')}>
            清除选择
          </button>
        )}
      </div>
    );
  if (['member', 'lookup', 'select'].includes(f.type)) {
    let options = f.options || [];
    if (f.type === 'member')
      options = people
        .filter((p) => p.active && (!f.memberRole || hasRole(p, f.memberRole)) &&
          (!f.designOwner || hasRole(p,'tech') || hasRole(p,'a1DesignLead')))
        .map((p) => ({ id: p.id, label: people.some(o => o.id !== p.id && o.name === p.name) ? p.name + ' · ' + p.id : p.name }));
    if (f.type === 'lookup')
      options = (sources[f.source]?.rows || [])
        .filter((r) => candidate(f, r))
        .map((r) => ({
          id: r.id,
          label: r.id === v && values._labels?.[f.id] || r.values[f.display] || r.id,
        }));
    if (
      f.type === 'lookup' &&
      (sources[f.source]?.schema.flow?.enabled || values._refs?.[f.id] || values._refStatus?.[f.id])
    ) {
      const source = sources[f.source],
        selected = source?.rows.find((r) => r.id === v);
      const saved = values._refs?.[f.id];
      const snapshot = saved && saved.record === v ? saved : null;
      const data = snapshot || selected;
      return (
        <div>
          {disabled ? (
            <div className="readonly-value">
              {snapshot?.label || selected?.values?.[f.display] || '—'}
            </div>
          ) : (
            <div className="select-wrap">
              <select {...common}>
                <option value="">{f.placeholder || '请选择' + f.label}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {snapshot?.record === o.id ? snapshot.label : o.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </div>
          )}
          {values._refStatus?.[f.id] && (
            <div className="field-help">
              {values._refStatus[f.id]}。
              {!disabled && (
                <button className="text-btn" onClick={() => onChange('')}>
                  清除原引用
                </button>
              )}
            </div>
          )}
          {data && (
            <div className="ref-preview">
              <strong>关联信息</strong>
              <dl>
                {(f.referenceFields || [])
                  .filter((id) => Object.hasOwn(data.values, id))
                  .map((id) => {
                    const value = data.values[id],
                      field = source?.schema.fields.find((c) => c.id === id);
                    return (
                      <React.Fragment key={id}>
                        <dt>{field?.label || id}</dt>
                        <dd>
                          {Array.isArray(value)
                            ? value.length
                              ? value.map((a) => (
                                  <a
                                    key={a.id}
                                    href={'/api/files/' + encodeURIComponent(a.id)}
                                    download
                                  >
                                    {a.name}
                                  </a>
                                ))
                              : '—'
                            : empty(value)
                              ? '—'
                              : displayValue(field || { type: 'text' }, value)}
                        </dd>
                      </React.Fragment>
                    );
                  })}
              </dl>
              <small>
                {snapshot ? '登记快照' : '当前单据'} · v{data.version} / 修订 {data.revision}
              </small>
              {!preview && (
                <>
                  　
                  <a href={'#/record/' + encodeURIComponent(v)} target="_blank" rel="noreferrer">
                    查看原单
                  </a>
                </>
              )}
            </div>
          )}
        </div>
      );
    }
    if (disabled && f.type === 'lookup' && values._labels?.[f.id])
      return (
        <div className="readonly-value">
          <Link2 size={14} />
          {values._labels[f.id]}
        </div>
      );
    return (
      <div className="select-wrap">
        <select {...common}>
          <option value="">{f.placeholder || '请选择' + f.label}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {v && !options.some((option) => option.id === v) && values._labels?.[f.id] && (
            <option value={v}>{values._labels[f.id]}（历史值）</option>
          )}
          {v && f.type === 'member' && !options.some(o => o.id === v) &&
            <option value={v} disabled>{people.find(p => p.id === v)?.name || v}（历史值）</option>}
        </select>
        <ChevronDown size={14} />
      </div>
    );
  }
  const isNum = ['money', 'number'].includes(f.type);
  return (
    <div className="input-wrap">
      <input
        {...common}
        type={isNum ? 'number' : f.type === 'date' ? (f.dateOnly?'date':'datetime-local') : 'text'}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          const input = e.target.value,
            rounded = roundInput(f, input);
          if (isNum && rounded !== input) onChange(rounded);
        }}
        value={
          isNum && f.displayPrecisionOnly && !focused && !empty(v) && Number.isFinite(Number(v))
            ? new Decimal(v).toFixed(f.precision ?? 0)
            : common.value
        }
        step={isNum ? 'any' : f.seconds ? 1 : undefined}
        min={f.min ?? undefined}
        max={f.max ?? undefined}
        placeholder={f.placeholder || (isNum ? '0' : '请输入' + f.label)}
      />
      {f.unit && <small>{f.unit}</small>}
    </div>
  );
}
function TableViewport({ children, tools, detail, columnCount }) {
  const area = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    if (!detail) return;
    const el = area.current;
    const check = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
      setEdges((old) => old.left === left && old.right === right ? old : { left, right });
    };
    const resize = new ResizeObserver(check);
    resize.observe(el);
    resize.observe(el.firstElementChild);
    el.addEventListener('scroll', check);
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', check);
    };
  }, [detail]);
  const move = (direction) => area.current.scrollBy({ left: direction * area.current.clientWidth * 0.8 });
  const overflow = detail && (edges.left || edges.right);
  return <>
    {(tools || overflow) && <div className="table-actions">
      {tools}
      {overflow && <div className="detail-scroll-tools">
        <span>共 {columnCount} 列</span>
        <button className="text-btn" type="button" disabled={!edges.left} onClick={() => move(-1)}>
          <ChevronLeft size={14} /> 向左查看
        </button>
        <button className="text-btn" type="button" disabled={!edges.right} onClick={() => move(1)}>
          向右查看 <ChevronRight size={14} />
        </button>
      </div>}
    </div>}
    <div className="table-scroll" ref={area}>{children}</div>
  </>;
}

export function Runtime({
  schema,
  node,
  values,
  onChange,
  sources = {},
  readOnly = false,
  preview = false,
  record,
  onIssue,
  onUploadBusy,
  actor,
}) {
  const [checked,setChecked]=useState([]);
  useEffect(()=>setChecked([]),[record?.id,node?.id]);
  const instance = useId(),
    generated = numberTargets(schema),
    visibility = preview && node?.id === 'all-preview' ? undefined : { schema, node },
    calculated = calculate(
      schema.fields,
      orderPreview(schema,node,values || {},record?.values),
      visibility,
    );
  let data = schema.shipping&&record?.canAct&&['start','revise'].includes(node?.id)?previewShipment(calculated.values):calculated.values;
  if (!readOnly || preview) {
    try {
      data = deriveValues(schema, data, record?.values, sources, {
        actor,
        node: node?.id,
        members: people,
        visible: preview && node?.id === 'all-preview' ? undefined : (field, parent) => access(schema, node, field, parent) !== 'hide',
      });
    } catch (e) {
      calculated.errors.push(e.message);
    }
  }
  const live = useRef(values);
  live.current = values;
  const allowed = schema.fields.filter(
    (f) =>
      access(schema, node, f) !== 'hide' &&
      !(record?.form==='sheet-design'&&record.canAct&&f.id==='selection') && fieldShown(f, data),
  );
  const tabs = schema.tabs.filter((t) => allowed.some((f) => f.tab === t.id));
  const preferred = (schema.shipping||schema.kit)&&node?.id==='approve'?allowed.find(f=>f.id==='decision')?.tab:schema.materialRule&&['materials','purchase','purchasePrint','powder'].includes(node?.id)&&
    tabs.some(t=>t.id==='procurement')?'procurement':allowed.find(
    (f) => access(schema, node, f) === 'edit' && f.type !== 'formula',
  )?.tab;
  const [tab, setTab] = useState(preferred || tabs[0]?.id),
    [error, setError] = useState('');
  useEffect(() => {
    setTab(preferred || tabs[0]?.id);
    setError('');
  }, [node?.id, schema.title]);
  const shown = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;
  const set = (next) => {
    if (next._manual && allowed.some((f) => !empty(next._manual[f.id]) &&
      (f.rule?.manualWhenEmpty || f.rule?.resetOnChange))) {
      const retained = calculate(schema.fields, next, visibility, data).values._manual;
      // Send explicit clears so saving after deleting the last row cannot revive an old amount.
      const manual = { ...next._manual };
      for (const key of Object.keys(manual)) if (!Object.hasOwn(retained, key)) manual[key] = '';
      next = { ...next, _manual: manual };
    }
    live.current = next;
    onChange?.(next);
  };
  function change(f, v) {
    const next =
      f.type === 'lookup'
        ? lookupChange(f, v, live.current, sources)
        : { ...live.current, [f.id]: v };
    if (f.type === 'lookup') {
      next._labels = {
        ...next._labels,
        [f.id]: sources[f.source]?.rows.find((r) => r.id === v)?.values[f.display] || '',
      };
      if (next._refStatus) {
        next._refStatus = { ...next._refStatus };
        delete next._refStatus[f.id];
      }
    }
    for (const linked of schema.fields.filter(
      (d) => d.enabledWhen?.field === f.id && d.enabledWhen.value !== v,
    )) {
      Object.assign(next, lookupChange(linked, '', next, sources));
      next._labels = { ...next._labels, [linked.id]: '' };
      if (next._refs) {
        next._refs = { ...next._refs };
        delete next._refs[linked.id];
      }
      if (next._refStatus) {
        next._refStatus = { ...next._refStatus };
        delete next._refStatus[linked.id];
      }
    }
    set(next);
    const serial = schema.fields.find((x) => x.type === 'serial' && x.serial?.trigger === f.id);
    if (serial && v === serial.serial.refreshValue) onIssue?.(serial, next);
  }
  const ctrl = (f, scope, disabled, setVal, manual, aria, key) => (
    <ValueControl
      f={f}
      v={scope[f.id]}
      values={scope}
      sources={sources}
      disabled={disabled}
      onChange={setVal}
      manual={manual}
      aria={aria}
      preview={preview}
      onError={setError}
      uid={key}
      record={record}
      onIssue={onIssue}
      onUploadBusy={onUploadBusy}
    />
  );
  const policy = record?.form === 'quote' ? schema.flow.amountRules : null;
  const missingPrice = policy?.missingCost === 'block' ? '提交前须补齐单价' :
    policy?.missingCost === 'reason' ? '留空按 0 计算，须在该行备注说明' : '';
  function fieldHelp(f) {
    if (!policy) return f.help;
    if (f.id === 'lines') {
      const zero = policy.zeroCost === 'reason' ? '零单价须在该行备注说明。' :
        policy.zeroCost === 'block' ? '单价不能为 0。' : '';
      const help = missingPrice ? (f.help || '').replace('，成本单价留空按 0 计算。', '。') : f.help || '';
      return [help, missingPrice && '成本明细' + missingPrice + '。', zero].filter(Boolean).join(' ');
    }
    if (f.id === 'deal' && data.result === 'lost') {
      if (policy.lostDeal === 'zero') return '丢标时请填写 0。';
      if (policy.lostDeal === 'reason') return '成交价格不能小于 0。非零金额须在丢标原因中说明。';
    }
    return f.help;
  }
  function table(f, disabled) {
    const rows = data[f.id] || [],
      rawRows = values[f.id] || [],
      cols = (f.columns || []).filter((c) => access(schema, node, c, f) !== 'hide');
    if(record?.form==='sheet-shipping'&&f.id==='dispatchItems'){
      return <ShippingLines rows={rows} cols={cols} render={(col,r,i)=>!disabled&&access(schema,node,col,f)==='edit'?
        ctrl(col,r,false,v=>change(f,rawRows.map((l,j)=>j===i?{...l,[col.id]:v}:l)),{},
          '第 '+(i+1)+' 行 '+col.label,instance+r._row+col.id):<span>{r[col.id]||'—'}</span>}/>;
    }
    if(record?.form==='sheet-stock'&&f.id==='receiptItems'){
      const editing=!disabled&&cols.some(c=>c.id==='quantity'&&access(schema,node,c,f)==='edit')&&node.id;
      return <StockLines internal={data.orderType==='内部订单'} cols={cols} rows={rows} editing={editing}
        quantity={(col,r,i)=>ctrl(col,r,false,v=>change(f,rawRows.map((l,j)=>j===i?{...l,quantity:v}:l)),{},
          '第 '+(i+1)+' 行 '+(node.id==='receive'?'实收数量':col.label),instance+r._row+col.id)}/>;
    }
    const canChangeRows = !disabled && !node?.fixedRows?.includes(f.id) &&
      !(record?.form==='sheet-design'&&f.id==='designLines');
    const sum = allowed.find((field) => field.rule?.op === 'sum' && field.rule.manualWhenEmpty &&
      field.rule.table === f.id && cols.some((c) => c.id === field.rule.column && c.type === 'formula'));
    const subtotal = cols.find((c) => c.id === sum?.rule.column);
    const price = subtotal?.rule?.op === 'multiply' && subtotal.rule.emptyAsZero &&
      cols.find((c) => c.id === subtotal.rule.b && !c.required);
    const missing = price && rows.flatMap((row, i) => empty(row[price.id]) ? [i + 1] : []);
    const editable = (c) => access(schema, node, c, f) === 'edit' && !c.system && !c.derive;
    const copied = (f.copyColumns || []).flatMap((id) => {
      const column = cols.find((c) => c.id === id);
      return column && !['file', 'formula'].includes(column.type) && (disabled || editable(column)) ? [column] : [];
    });
    const pricing = canChangeRows && f.id==='offerLines' && record?.form==='quote' && cols.some(c=>c.id==='offerPrice' && editable(c));
    const useLines = pricing && ['offerItem','offerSpec','offerQty','offerUnit','offerPrice'].every(k=>cols.some(c=>c.id===k && editable(c)));
    const selected=new Set(rows.map(r=>r._row).filter(k=>checked.includes(k)));
    const products = sources.quoteProducts?.[f.id] || [];
    const add = (count, preset = {}) => {
      if (!Number.isInteger(count) || count < 1 || rawRows.length + count > 500) {
        setError('可追加 1–500 行，子表合计不能超过 500 行');
        return;
      }
      setError('');
      const labels = Object.fromEntries(cols.filter(c => c.type === 'lookup' && preset[c.id]).map(c =>
        [c.id, sources[c.source]?.rows.find(r => r.id === preset[c.id])?.values[c.display] || '']));
      change(f, [...rawRows, ...Array.from({ length: count }, () => ({ ...defaultValues(f.columns),
        ...preset, ...(Object.keys(labels).length && { _labels:labels }), _row: uid('row') }))]);
    };
    const nextCell=e=>{
      if(!sum || !canChangeRows || e.key!=='Enter' || e.nativeEvent.isComposing || e.shiftKey ||
        !e.target.matches('input:not([type=checkbox]):not([type=file]),select')) return;
      e.preventDefault();
      const el=e.currentTarget;
      const fields=()=>Array.from(el.querySelectorAll('tbody input:not([type=checkbox]):not([type=file]):not(:disabled):not([readonly]),tbody select:not(:disabled)'));
      const cells=fields(), i=cells.indexOf(e.target);
      if(i<0) return;
      if(i===cells.length-1) add(1);
      requestAnimationFrame(()=>fields()[i+1]?.focus());
    };
    return (
      <div className={'runtime-table' + (sum ? ' detail-table' : '')}>
        <TableViewport detail={!!sum} columnCount={cols.length} tools={copied.length > 0 && <>
          {pricing && <PriceBatch schema={schema} node={node} table={f} data={useLines?data:{}} rows={rawRows} selected={selected}
            reset={()=>setChecked([])} apply={v=>change(f,v)}/>}
          {useLines && <PriceHistory doc={record} values={data} append={v=>add(1,v)}/>}
          <TableCopy key={copied.map((c) => c.id).join(',')} table={f} rows={rows} columns={copied} sources={sources}
            onAppend={canChangeRows ? (added) => change(f, [...rawRows, ...added]) : undefined} />
        </>}>
          <table onKeyDown={nextCell}>
            <thead>
              <tr>
                <th>{pricing && rows.length>0 ? <input className="pilot-check" aria-label="全选报价明细" type="checkbox" checked={selected.size===rows.length}
                    onChange={e=>setChecked(e.target.checked?rows.map(r=>r._row):[])}/>: '#'}</th>
                {cols.map((c) => (
                  <th key={c.id}>
                    {c.label}
                    {(c.required || (f.id === 'lines' && c.id === 'price' && policy?.missingCost === 'block')) &&
                      <b className="req"> *</b>}
                  </th>
                ))}
                {canChangeRows && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r._row}>
                  <td>{pricing && <input type="checkbox" className="pilot-check" aria-label={'选择第 '+(i+1)+' 行'} checked={selected.has(r._row)}
                    onChange={e=>setChecked(e.target.checked?[...selected,r._row]:[...selected].filter(x=>x!==r._row))}/>}{i + 1}</td>
                  {cols.map((c) => {
                    const editRow = (transform) => change(f, rawRows.map((row, j) => j === i ? transform(row) : row));
                    const setRow = (patch) => editRow((row) => ({ ...row, ...patch }));
                    const cellDisabled = disabled || !editable(c);
                    return (
                      <td key={c.id}>
                        {fieldShown(c, r) && ctrl(
                          c,
                          r,
                          cellDisabled,
                          (v) => {
                            if (c.type !== 'lookup') return setRow({ [c.id]: v });
                            editRow((row) => ({
                              ...lookupChange(c, v, row, sources),
                              _labels: { ...row._labels, [c.id]: sources[c.source]?.rows.find((r) => r.id === v)?.values[c.display] || '' },
                            }));
                          },
                          {
                            value: r._manual?.[c.id],
                            change: (v) =>
                              setRow({ _manual: { ...rawRows[i]._manual, [c.id]: v } }),
                          },
                          '第 ' + (i + 1) + ' 行 ' + c.label,
                          instance + r._row + c.id,
                        )}
                      </td>
                    );
                  })}
                  {canChangeRows && (
                    <td>
                      <IconBtn
                        label={'删除第 ' + (i + 1) + ' 行'}
                        onClick={() =>
                          change(
                            f,
                            rawRows.filter((_, j) => j !== i),
                          )
                        }
                      >
                        <Trash2 size={14} />
                      </IconBtn>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableViewport>
        {!rows.length && <div className="empty-row">暂无明细</div>}
        {sum && rows.length > 0 && <div className="detail-summary" role="status">
          <span>共 {rows.length} 行{canChangeRows?' · 回车到下一格，末格回车加行':''}</span>
          {missing?.length > 0 && <span className="detail-warning">
            第 {missing.slice(0, 5).join('、')}{missing.length > 5 ? ' 等' : ''} 行{price.label}为空，{(f.id === 'lines' && missingPrice) || '按 0 计算'}
          </span>}
          <strong>明细合计　{sumColumn(rows, subtotal.id).toFixed()}</strong>
        </div>}
        {canChangeRows && <div className="table-actions">
          {products.length > 0 && <select aria-label={f.label + '从产品资料添加'} value=""
            onChange={e => {
              const product = products.find(p => p.id === e.target.value);
              if (product) add(1,product.values);
            }}>
            <option value="">从产品资料添加…</option>
            {products.map(({id,values:v}) => <option key={id} value={id}>
              {[v.code || v.offerCode,v.item || v.offerItem,v.spec || v.offerSpec].filter(Boolean).join(' · ')}
            </option>)}
          </select>}
          <button
            type="button"
            className="text-btn add-row"
            onClick={() => add(1)}
          >
            <Plus size={15} />
            添加明细行
          </button>
          {f.batchFrom && !empty(data[f.batchFrom]) && (
            <button type="button" className="text-btn add-row" onClick={() => add(Number(data[f.batchFrom]))}>批量添加 {data[f.batchFrom]} 行</button>
          )}
        </div>}
      </div>
    );
  }
  const amounts = !readOnly && record?.canAct ? amountIssues(schema, record.node, data) : [];
  return (
    <div className="runtime">
      <div className="runtime-tabs">
        {tabs.map((t) => (
          <button
            type="button"
            className={shown === t.id ? 'current' : ''}
            key={t.id}
            onClick={() => setTab(t.id)}
          >
            {t.title}
          </button>
        ))}
      </div>
      {['commercial','audit'].includes(shown) && allowed.some(f=>f.id==='publicProject') && <div className="pilot-block">
        <strong>对客项目名称　{data.publicProject?.trim()||data.project||'—'}</strong>
        <p className="field-help">请核对项目名称、产品、规格与条款，这些文字将原样出现在客户文件中。内部说明请写在报价说明或审批意见中。</p>
        {/成本|利润|核价|退回|复批|中标|丢标|内部|竞争|底价/.test([data.publicProject?.trim()||data.project,data.payTerm,data.leadTime,...(data.offerLines||[]).flatMap(r=>[r.offerItem,r.offerSpec])].join(' ')) &&
          <span className="pilot-urgent">对客内容可能含有内部用语，请在批准前核实。</span>}
      </div>}
      {shown==='commercial' && allowed.some(f=>f.id==='netMargin') && <div className="pilot-bar pilot-result" role="status">
        {[['offer','报价','元'],['calcGain','毛利','元'],['netMargin','标准毛利率','%'],['costMarkup','成本加价率','%']].map(([k,title,u])=>
          allowed.some(f=>f.id===k) && <span key={k}>{title} <strong>{empty(data[k])||!Number.isFinite(Number(data[k]))?'—':new Decimal(data[k]).toDecimalPlaces(2).toFixed()+u}</strong></span>)}
      </div>}
      <Issues items={[...(error ? [error] : []), ...calculated.errors]} />
      {amounts.length > 0 && <Issues items={['提交前请处理以下金额问题，可先暂存', ...amounts]} />}
      <div className="runtime-grid">
        {allowed
          .filter((f) => f.tab === shown)
          .map((f) => {
            const disabled =
              readOnly ||
              (record?.form==='sheet-production'&&data.orderType==='内部订单'&&f.id==='quantity') ||
              access(schema, node, f) !== 'edit' ||
              !!f.derive ||
              !!f.system ||
              generated.has(f.id);
            const hid = instance + f.id;
            const help = fieldHelp(f);
            const needsReason = f.id === 'lossReason' && data.result === 'lost' &&
              (policy?.requireLossReason || (policy?.lostDeal === 'reason' && Number(data.deal) > 0));
            if (f.headingStyle === 'section' && f.type === 'heading')
              return (
                <h3 key={f.id} className="runtime-section span-2">
                  {f.label}
                </h3>
              );
            return (
              <div key={f.id} className={'run-field span-' + (f.span || 1)}>
                <label className="run-label" htmlFor={hid}>
                  {f.label}
                  {(f.required || needsReason) && !disabled && <b className="req"> *</b>}
                  {disabled && <LockKeyhole size={11} />}
                </label>
                {f.type === 'table'
                  ? table(f, disabled)
                  : ctrl(
                      f.id==='technicalOwner'&&schema.orderSync?.enabled?{...f,designOwner:true}:f,
                      data,
                      disabled,
                      (v) => change(f, v),
                      {
                        value: values._manual?.[f.id],
                        change: (v) =>
                          set({ ...values, _manual: { ...values._manual, [f.id]: v } }),
                      },
                      f.label,
                      hid,
                    )}
                {help && <small className="field-help">{help}</small>}
              </div>
            );
          })}
        {!allowed.length && (
          <div className="empty-state">
            <FileText size={26} />
            当前没有可见字段
          </div>
        )}
      </div>
    </div>
  );
}
