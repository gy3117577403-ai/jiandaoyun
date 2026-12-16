import { hasRole } from '../shared/participants.js';
import { people } from './directory.js';
import React, { useState, useRef } from 'react';
import {
  Search,
  Plus,
  GripVertical,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Monitor,
  Smartphone,
  PanelTop,
  Layers,
  MoveUp,
  MoveDown,
  Trash2,
  Copy,
  SlidersHorizontal,
  Settings2,
  LayoutGrid,
  SquareDashed,
  FileText,
  Table2,
  Link2,
  Calculator,
  CalendarDays,
  UserRound,
  Paperclip,
  Check,
  ArrowLeft,
  Columns2,
  LayoutPanelTop,
  PanelLeftClose,
  PanelRightOpen,
} from 'lucide-react';
import { fieldTypes, roles, numeric, choice, makeField, uid, clone } from '../shared/model.js';
import { IconBtn, Control, Switch, FieldGlyph, FormGlyph, Tip } from './ui.jsx';

import RuleSettings from './RuleSettings.jsx';
const families = [
  ['常用字段', ['text', 'memo', 'number', 'money', 'select', 'radio', 'date', 'member', 'file']],
  ['数据字段', ['lookup', 'table', 'formula', 'serial', 'heading']],
];
const dragKey = 'application/x-form-studio';
function readDrag(e) {
  try {
    return JSON.parse(e.dataTransfer.getData(dragKey));
  } catch {
    return null;
  }
}
function drag(e, data) {
  e.dataTransfer.setData(dragKey, JSON.stringify(data));
  e.dataTransfer.effectAllowed = 'copyMove';
}
export function MockField({ f }) {
  if (f.type === 'serial')
    return (
      <div className="mock-input mono">
        {f.serial?.period === 'month' ? '供方编码-yyMM' : (f.serial?.prefix || '') + ' · yyMMdd · '}
        {'0'.repeat(f.serial?.digits || 3)}
      </div>
    );
  if (f.type === 'heading' && f.headingStyle === 'section') return null;
  if (f.type === 'heading') return <hr className="section-line" />;
  if (f.type === 'radio')
    return (
      <div className="mock-radio">
        {(f.options || []).slice(0, 6).map((o) => (
          <span key={o.id}>
            <i className={o.id === f.default ? 'on' : ''} />
            {o.label}
          </span>
        ))}
      </div>
    );
  if (f.type === 'table')
    return (
      <div className="mock-table">
        <div>
          {(f.columns || []).map((c) => (
            <span key={c.id}>{c.label}</span>
          ))}
        </div>
        <p>
          <Plus size={12} />
          添加明细行
        </p>
      </div>
    );
  const I = {
    lookup: Link2,
    member: UserRound,
    date: CalendarDays,
    formula: Calculator,
    file: Paperclip,
  }[f.type];
  const hint =
    f.placeholder ||
    {
      lookup: '选择关联记录',
      member: '请选择成员',
      date: '选择日期及时间',
      formula: '自动计算',
      file: '选择或拖入附件',
      select: '请选择',
      number: '请输入数字',
      money: '0.00',
      memo: '请输入内容',
    }[f.type] ||
    '请输入' + f.label;
  return (
    <div className={'mock-input mock-' + f.type}>
      {I && <I size={14} />}
      <span>{hint}</span>
      {f.unit && <small>{f.unit}</small>}
      {['select', 'lookup', 'member'].includes(f.type) && <ChevronDown size={13} />}
    </div>
  );
}
function TabsProps({ s, setS, setTab, tab }) {
  function add() {
    const t = { id: uid('tab'), title: '新页签' };
    setS({ ...s, tabs: [...s.tabs, t] });
    setTab(t.id);
  }
  return (
    <>
      <Control label="表单名称">
        <input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} />
      </Control>
      <Control label="表单说明">
        <textarea
          rows="2"
          value={s.description || ''}
          onChange={(e) => setS({ ...s, description: e.target.value })}
        />
      </Control>
      <div className="prop-heading">页签管理</div>
      {s.tabs.map((t) => (
        <div className="prop-inline" key={t.id}>
          <PanelTop size={15} />
          <input
            aria-label={'页签 ' + t.title}
            value={t.title}
            onChange={(e) =>
              setS({
                ...s,
                tabs: s.tabs.map((x) => (x.id === t.id ? { ...x, title: e.target.value } : x)),
              })
            }
          />
          <IconBtn
            label={'删除页签 ' + t.title}
            disabled={s.tabs.length === 1}
            onClick={() => {
              if (!window.confirm('删除这个页签并将其中的字段移到另一个页签？')) return;
              const others = s.tabs.filter((x) => x.id !== t.id);
              setS({
                ...s,
                tabs: others,
                fields: s.fields.map((f) => (f.tab === t.id ? { ...f, tab: others[0].id } : f)),
              });
              if (tab === t.id) setTab(others[0].id);
            }}
          >
            <Trash2 size={14} />
          </IconBtn>
        </div>
      ))}
      <button className="text-btn" onClick={add}>
        <Plus size={14} />
        添加页签
      </button>
      <div className="prop-heading">数据用途</div>
      <Switch
        label="作为关联资料表"
        checked={s.catalog}
        onChange={(v) => setS({ ...s, catalog: v })}
      />
      <p className="field-help">启用后，本站其他表单可引用已登记的数据。</p>
    </>
  );
}
function Picker({ value, onChange, list, placeholder = '请选择字段', aria }) {
  return (
    <select aria-label={aria} value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {list.map((x) => (
        <option key={x.id} value={x.id}>
          {x.label || x.title}
        </option>
      ))}
    </select>
  );
}
function TableMappings({ schema, source, field, patch }) {
  const rules = field.tableMappings || [];
  const existing = source.fields.filter((f) => f.type === 'table');
  const targets = schema.fields.filter((f) => f.type === 'table');
  if (!existing.length || !targets.length) return null;
  const typeAllowed = (f) => ['text', 'memo', 'number', 'money', 'date', 'member'].includes(f.type);
  const write = (i, value) => patch({ tableMappings: rules.map((rule, index) => i === index ? value : rule) });
  return <div>
    <div className="prop-heading">成组带入子表</div>
    {rules.map((rule, i) => {
      const from = existing.find((x) => x.id === rule.from);
      const to = targets.find((x) => x.id === rule.to);
      const fromCols = (from?.columns || []).filter(typeAllowed);
      const toCols = (to?.columns || []).filter(typeAllowed);
      const change = (p) => {
        const next = { ...rule, ...p };
        const cols = targets.find((x) => x.id === next.to)?.columns || [];
        const src = existing.find((x) => x.id === next.from)?.columns || [];
        next.columns = cols.filter(typeAllowed).flatMap((c) => {
          const match = src.find((x) => x.label === c.label && x.type === c.type);
          return match ? [{ from: match.id, to: c.id }] : [];
        });
        write(i, next);
      };
      return <div className="mapping" key={i}>
        <Control label="资料子表"><Picker list={existing} value={rule.from} onChange={(v) => change({ from: v })} /></Control>
        <Control label="带入子表"><Picker list={targets} value={rule.to} onChange={(v) => change({ to: v })} /></Control>
        {toCols.map((c) => <Control key={c.id} label={c.label + '取自'}>
          <Picker list={fromCols} placeholder="不带入" value={rule.columns.find((x) => x.to === c.id)?.from}
            onChange={(v) => write(i, { ...rule, columns: [...rule.columns.filter((x) => x.to !== c.id), ...(v ? [{ from: v, to: c.id }] : [])] })} />
        </Control>)}
        <button type="button" className="text-btn danger" onClick={() => patch({ tableMappings: rules.filter((_, index) => index !== i) })}>移除子表带值</button>
      </div>;
    })}
    <button type="button" className="text-btn" onClick={() => patch({ tableMappings: [...rules, { from: '', to: '', columns: [] }] })}>
      <Plus size={14} /> 添加子表带值
    </button>
  </div>;
}
function FieldProps({ s, f, parent, patch, updateTab, sources, onSelect }) {
  const [newType, setNewType] = useState('text');
  const local = parent?.columns || s.fields;
  const numericList = local.filter((x) => numeric(x) && x.id !== f.id);
  const source = sources[f.source]?.schema;
  const linked = (source?.fields || []).filter((col) => !['file', 'table', 'lookup'].includes(col.type));
  const rule = f.rule || {};
  const updateRule = (p) => patch({ rule: { ...rule, ...p } });
  return (
    <>
      {parent && (
        <button className="text-btn" onClick={() => onSelect(parent.id)}>
          <ArrowLeft size={13} />
          返回{parent.label}
        </button>
      )}
      <div className="type-label">
        <span className={'type-symbol type-' + f.type}>
          <FieldGlyph type={f.type} size={18} />
        </span>
        <div>
          <strong>{fieldTypes[f.type]}</strong>
          <small>{parent ? '子表字段' : '表单字段'}</small>
        </div>
      </div>
      <Control label="字段名称">
        <input value={f.label} onChange={(e) => patch({ label: e.target.value })} />
      </Control>
      <Control label="字段标识" hint="公式和流程通过这个标识引用字段。">
        <input className="mono" value={f.id} readOnly />
      </Control>
      {!['formula', 'table', 'radio'].includes(f.type) && (
        <Control label="占位提示">
          <input
            value={f.placeholder || ''}
            placeholder="输入提示文字"
            onChange={(e) => patch({ placeholder: e.target.value })}
          />
        </Control>
      )}
      <Control label="填写说明">
        <textarea
          rows="2"
          value={f.help || ''}
          placeholder="添加字段说明"
          onChange={(e) => patch({ help: e.target.value })}
        />
      </Control>
      <div className="prop-heading">校验与默认值</div>
      <Switch label="必填字段" checked={f.required} onChange={(v) => patch({ required: v })} />
      {f.type === 'text' && !parent && (
        <Switch label="不允许重复值" checked={f.unique} onChange={(unique) => patch({ unique })} />
      )}
      {['text', 'memo', 'money', 'number', 'date'].includes(f.type) && (
        <Control label="默认值">
          <input
            type={numeric(f) ? 'number' : f.type === 'date' ? 'datetime-local' : 'text'}
            step="any"
            value={f.default ?? ''}
            placeholder="未设置"
            onChange={(e) => patch({ default: e.target.value })}
          />
        </Control>
      )}
      {numeric(f) && (
        <>
          <Control label="小数位数">
            <input
              type="number"
              min="0"
              max="8"
              value={f.precision ?? 0}
              onChange={(e) => patch({ precision: Number(e.target.value) })}
            />
          </Control>
          <Control label="显示单位">
            <input value={f.unit || ''} onChange={(e) => patch({ unit: e.target.value })} />
          </Control>
          {f.type !== 'formula' && (
            <div className="prop-pair">
              {['min', 'max'].map((k, i) => (
                <Control key={k} label={i ? '最大值' : '最小值'}>
                  <input
                    type="number"
                    step="any"
                    value={f[k] ?? ''}
                    placeholder="不限"
                    onChange={(e) => patch({ [k]: e.target.value })}
                  />
                </Control>
              ))}
            </div>
          )}
        </>
      )}
      {choice(f) && (
        <>
          <div className="prop-heading">可选项</div>
          {f.options.map((o) => (
            <div className="prop-inline" key={o.id}>
              <input
                aria-label="选项名称"
                value={o.label}
                onChange={(e) =>
                  patch({
                    options: f.options.map((x) =>
                      x.id === o.id ? { ...x, label: e.target.value } : x,
                    ),
                  })
                }
              />
              <IconBtn
                label={'移除选项 ' + o.label}
                onClick={() => patch({ options: f.options.filter((x) => x.id !== o.id) })}
              >
                <Trash2 size={13} />
              </IconBtn>
            </div>
          ))}
          <button
            className="text-btn"
            onClick={() => patch({ options: [...f.options, { id: uid('o'), label: '新选项' }] })}
          >
            <Plus size={14} />
            添加选项
          </button>
          <Control label="默认选项">
            <Picker
              list={f.options}
              value={f.default}
              onChange={(v) => patch({ default: v })}
              placeholder="无默认值"
            />
          </Control>
        </>
      )}
      {f.type === 'member' && (
        <>
          <Control label="可选角色">
            <select
              value={f.memberRole || ''}
              onChange={(e) => patch({ memberRole: e.target.value, default: '' })}
            >
              <option value="">所有成员</option>
              {Object.entries(roles).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Control>
          <Control label="默认成员">
            <Picker
              value={f.default}
              list={people
                .filter((p) => p.active && (!f.memberRole || hasRole(p, f.memberRole)))
                .map((p) => ({ id: p.id, label: p.name }))}
              placeholder="无默认值"
              onChange={(v) => patch({ default: v })}
            />
          </Control>
        </>
      )}
      {f.type === 'lookup' && (
        <>
          <div className="prop-heading">关联与带值</div>
          <Control label="来源表单">
            <Picker
              value={f.source}
              list={Object.entries(sources).filter(([, x]) => !parent || x.schema.catalog).map(([id, x]) => ({ id, label: x.schema.title }))}
              onChange={(v) => patch({ source: v, display: '', mappings: [], tableMappings: [], catalogFilter: undefined, referenceFields: [] })}
              placeholder="请选择已发布资料表或流程表"
            />
          </Control>
          <Control label="显示字段">
            <Picker value={f.display} list={linked} onChange={(v) => patch({ display: v })} />
          </Control>
          {source?.flow?.enabled && (
            <fieldset className="grant-checks">
              <legend>关联展示字段</legend>
              {source.fields.filter((field) => field.type !== 'table').map((field) => (
                <label key={field.id}>
                  <input
                    type="checkbox"
                    checked={(f.referenceFields || []).includes(field.id)}
                    onChange={(e) =>
                      patch({
                        referenceFields: e.target.checked
                          ? [...(f.referenceFields || []), field.id]
                          : (f.referenceFields || []).filter((id) => id !== field.id),
                      })
                    }
                  />
                  {field.label}
                </label>
              ))}
            </fieldset>
          )}
          {source?.catalog && <>
            <Control label="候选分类字段">
              <Picker value={f.catalogFilter?.field} list={source.fields.filter(choice)} placeholder="所有类别"
                onChange={(field) => patch({ catalogFilter: field ? { field, value: source.fields.find((x) => x.id === field)?.options?.[0]?.id || '' } : undefined })} />
            </Control>
            {f.catalogFilter && <Control label="候选分类选项">
              <Picker value={f.catalogFilter.value} list={source.fields.find((x) => x.id === f.catalogFilter.field)?.options || []}
                onChange={(value) => patch({ catalogFilter: { ...f.catalogFilter, value } })} />
            </Control>}
          </>}
          <Control label="启用关联的条件">
            <Picker
              value={f.enabledWhen?.field || ''}
              list={local.filter(choice)}
              placeholder="始终启用"
              onChange={(id) =>
                patch({
                  enabledWhen: id
                    ? { field: id, value: local.find((x) => x.id === id)?.options?.[0]?.id }
                    : undefined,
                })
              }
            />
          </Control>
          {f.enabledWhen && (
            <Control label="启用选项">
              <Picker
                value={f.enabledWhen.value}
                list={local.find((x) => x.id === f.enabledWhen.field)?.options || []}
                onChange={(value) => patch({ enabledWhen: { ...f.enabledWhen, value } })}
              />
            </Control>
          )}
          {(f.mappings || []).map((m, i) => {
            const edit = (p) =>
              patch({ mappings: f.mappings.map((x, j) => (i === j ? { ...x, ...p } : x)) });
            return (
              <div className="mapping" key={i}>
                <div className="prop-inline">
                  <strong>带值规则 {i + 1}</strong>
                  <IconBtn
                    label="移除带值规则"
                    onClick={() => patch({ mappings: f.mappings.filter((_, j) => j !== i) })}
                  >
                    <Trash2 size={13} />
                  </IconBtn>
                </div>
                <Picker
                  aria="来源字段"
                  list={linked}
                  value={m.from}
                  onChange={(v) => edit({ from: v })}
                  placeholder="来源字段"
                />
                <Picker
                  aria="写入字段"
                  list={local.filter(
                    (x) => !['table', 'file', 'lookup', 'formula', 'serial', 'heading'].includes(x.type),
                  )}
                  value={m.to}
                  onChange={(v) => edit({ to: v })}
                  placeholder="写入本表字段"
                />
                <select
                  aria-label="带值方式"
                  value={m.mode}
                  onChange={(e) => edit({ mode: e.target.value })}
                >
                  <option value="replace">选择后覆盖</option>
                  <option value="empty">仅填充空值</option>
                </select>
              </div>
            );
          })}
          <button
            className="text-btn"
            onClick={() =>
              patch({ mappings: [...(f.mappings || []), { from: '', to: '', mode: 'replace' }] })
            }
          >
            <Plus size={14} />
            添加带值规则
          </button>
          {!parent && source?.catalog && <TableMappings schema={s} source={source} field={f} patch={patch} />}
        </>
      )}
      {f.type === 'table' && (
        <>
          <div className="prop-heading">明细列</div>
          {f.columns.map((c, i) => (
            <div className="prop-inline" key={c.id}>
              <button className="column-link" onClick={() => onSelect(c.id)}>
                <FieldGlyph type={c.type} />
                {c.label}
                <ChevronRight size={13} />
              </button>
              <IconBtn
                label={'上移列 ' + c.label}
                disabled={!i}
                onClick={() => {
                  const cols = [...f.columns];
                  [cols[i - 1], cols[i]] = [cols[i], cols[i - 1]];
                  patch({ columns: cols });
                }}
              >
                <MoveUp size={13} />
              </IconBtn>
              <IconBtn
                label={'删除列 ' + c.label}
                onClick={() => patch({ columns: f.columns.filter((x) => x.id !== c.id) })}
              >
                <Trash2 size={13} />
              </IconBtn>
            </div>
          ))}
          <div className="prop-inline">
            <select
              aria-label="新列类型"
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
            >
              {Object.keys(fieldTypes)
                .filter((t) => !['table', 'serial', 'heading'].includes(t))
                .map((t) => (
                  <option value={t} key={t}>
                    {fieldTypes[t]}
                  </option>
                ))}
            </select>
            <button
              className="btn mini"
              onClick={() => {
                const c = makeField(newType, f.tab);
                patch({ columns: [...f.columns, c] });
                onSelect(c.id);
              }}
            >
              添加列
            </button>
          </div>
          <Control label="批量添加行数来源">
            <Picker value={f.batchFrom} list={s.fields.filter((x) => x.type === 'number')} onChange={(batchFrom) => patch({ batchFrom })} placeholder="逐行添加" />
          </Control>
          <details className="settings-box">
            <summary>可复制或粘贴的列</summary>
            {f.columns.filter((x) => !['file', 'formula'].includes(x.type) && !x.derive && !x.system).map((x) => (
              <label className="field-help" key={x.id}>
                <input type="checkbox" checked={(f.copyColumns || []).includes(x.id)} onChange={(e) => patch({ copyColumns: e.target.checked ? [...(f.copyColumns || []), x.id] : f.copyColumns.filter((id) => id !== x.id) })} /> {x.label}
              </label>
            ))}
          </details>
        </>
      )}
      {f.type === 'formula' && (
        <>
          <div className="prop-heading">计算规则</div>
          <Control label="计算方式">
            <select
              value={rule.op || 'multiply'}
              onChange={(e) => patch({ rule: { op: e.target.value } })}
            >
              {Object.entries({
                multiply: '乘法 ×',
                add: '加法 +',
                subtract: '减法 −',
                divide: '除法 ÷',
                percent: '比值 × 100',
                ...(!parent ? { sum: '子表列求和' } : {}),
              }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Control>
          {rule.op === 'sum' ? (
            <>
              <Control label="来源子表">
                <Picker
                  list={s.fields.filter((x) => x.type === 'table')}
                  value={rule.table}
                  onChange={(v) => updateRule({ table: v, column: '' })}
                />
              </Control>
              <Control label="汇总列">
                <Picker
                  list={(s.fields.find((x) => x.id === rule.table)?.columns || []).filter(numeric)}
                  value={rule.column}
                  onChange={(v) => updateRule({ column: v })}
                />
              </Control>
            </>
          ) : (
            ['a', 'b'].map((k, i) => (
              <Control key={k} label={i ? '右侧字段' : '左侧字段'}>
                <Picker
                  value={rule[k]}
                  list={numericList}
                  onChange={(v) => updateRule({ [k]: v })}
                />
              </Control>
            ))
          )}
          <Switch
            label="允许手工覆写"
            checked={f.allowOverride}
            onChange={(v) => patch({ allowOverride: v })}
          />
          {f.allowOverride && rule.op === 'sum' && (
            <Switch label="仅在子表为空时手填" checked={rule.manualWhenEmpty}
              onChange={(v) => updateRule({ manualWhenEmpty: v })} />
          )}
          {f.allowOverride && rule.op !== 'sum' && (
            <Switch label="计价依据变化时清除旧覆写" checked={rule.resetOnChange}
              onChange={(v) => updateRule({ resetOnChange: v })} />
          )}
        </>
      )}
      <RuleSettings schema={s} f={f} parent={parent} patch={patch} sources={sources} />
      {!parent && (
        <>
          <div className="prop-heading">布局</div>
          <Control label="所在页签">
            <Picker
              value={f.tab}
              list={s.tabs}
              onChange={(v) => {
                patch({ tab: v });
                updateTab(v);
              }}
            />
          </Control>
          <Control label="字段宽度">
            <select value={f.span} onChange={(e) => patch({ span: Number(e.target.value) })}>
              <option value="1">半行</option>
              <option value="2">整行</option>
            </select>
          </Control>
        </>
      )}
    </>
  );
}
export default function Designer({ schema: s, onChange: setS, sources }) {
  const [tab, setTab] = useState(s.tabs[0]?.id),
    [selected, setSelected] = useState(s.fields[0]?.id),
    [section, setSection] = useState('field'),
    [filter, setFilter] = useState(''),
    [narrow, setNarrow] = useState(false),
    [mobilePanel, setMobilePanel] = useState(''),
    [dragOver, setDragOver] = useState(null);
  const canvas = useRef(null),
    tabId = s.tabs.some((t) => t.id === tab) ? tab : s.tabs[0]?.id;
  const parent = s.fields.find((x) => x.columns?.some((c) => c.id === selected));
  const field =
    s.fields.find((x) => x.id === selected) || parent?.columns.find((c) => c.id === selected);
  const current = s.fields.filter((f) => f.tab === tabId);
  function select(id) {
    setSelected(id);
    setSection('field');
  }
  function add(type, before, targetTab = tabId) {
    const f = makeField(type, targetTab),
      fields = [...s.fields];
    const index = before ? fields.findIndex((x) => x.id === before) : -1;
    fields.splice(index >= 0 ? index : fields.length, 0, f);
    setS({ ...s, fields });
    setTab(targetTab);
    select(f.id);
    setMobilePanel('');
    requestAnimationFrame(() =>
      canvas.current
        ?.querySelector('[data-field="' + f.id + '"]')
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }
  function drop(e, before, target = tabId) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(null);
    const d = readDrag(e);
    if (!d) return;
    if (d.type && Object.hasOwn(fieldTypes, d.type)) return add(d.type, before, target);
    if (!d.id || d.id === before) return;
    const f = s.fields.find((x) => x.id === d.id);
    if (!f) return;
    const fields = s.fields.filter((x) => x.id !== f.id),
      idx = fields.findIndex((x) => x.id === before);
    fields.splice(idx < 0 ? fields.length : idx, 0, { ...f, tab: target });
    setS({ ...s, fields });
    setTab(target);
    select(f.id);
  }
  function patch(p) {
    if (!field) return;
    const fields = s.fields.map((f) =>
      parent
        ? f.id === parent.id
          ? { ...f, columns: f.columns.map((c) => (c.id === field.id ? { ...c, ...p } : c)) }
          : f
        : f.id === field.id
          ? { ...f, ...p }
          : f,
    );
    setS({ ...s, fields });
  }
  function move(f, delta) {
    const at = current.findIndex((x) => x.id === f.id),
      other = current[at + delta];
    if (!other) return;
    const fields = [...s.fields];
    const a = fields.indexOf(f),
      b = fields.indexOf(other);
    [fields[a], fields[b]] = [fields[b], fields[a]];
    setS({ ...s, fields });
  }
  function duplicate(f) {
    const copy = clone(f);
    copy.id = uid('f');
    copy.label += '（副本）';
    if (copy.columns) {
      const ids = new Map(copy.columns.map((c) => [c.id, uid('f')]));
      for (const c of copy.columns) {
        c.id = ids.get(c.id);
        if (c.rule)
          c.rule = {
            ...c.rule,
            a: ids.get(c.rule.a) || c.rule.a,
            b: ids.get(c.rule.b) || c.rule.b,
          };
      }
    }
    const fields = [...s.fields];
    fields.splice(fields.indexOf(f) + 1, 0, copy);
    setS({ ...s, fields });
    select(copy.id);
  }
  return (
    <div className={'design-layout ' + (mobilePanel ? 'show-' + mobilePanel : '')}>
      <aside className="palette side-panel">
        <div className="panel-title">
          <h2>字段库</h2>
          <Layers size={17} />
        </div>
        <div className="palette-body">
          <div className="search">
            <Search size={15} />
            <input
              aria-label="搜索字段"
              placeholder="搜索字段"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {families.map(([title, types]) => {
            const items = types.filter((t) => fieldTypes[t].includes(filter.trim()));
            return (
              items.length > 0 && (
                <section key={title} className="family">
                  <h3>{title}</h3>
                  <div className="tiles">
                    {items.map((t) => (
                      <button
                        className={'tile type-' + t}
                        key={t}
                        draggable
                        onDragStart={(e) => drag(e, { type: t })}
                        onClick={() => add(t)}
                      >
                        <span>
                          <FieldGlyph type={t} />
                        </span>
                        {fieldTypes[t]}
                      </button>
                    ))}
                  </div>
                </section>
              )
            );
          })}
          {!filter && (
            <section className="family">
              <h3>布局</h3>
              <div className="tiles">
                <button
                  className="tile"
                  onClick={() => {
                    const t = { id: uid('tab'), title: '新页签' };
                    setS({ ...s, tabs: [...s.tabs, t] });
                    setTab(t.id);
                    setSection('form');
                  }}
                >
                  <span>
                    <PanelTop size={16} />
                  </span>
                  页签
                </button>
                <button
                  className="tile"
                  disabled={!field || !!parent}
                  onClick={() => patch({ span: field?.span === 2 ? 1 : 2 })}
                >
                  <span>
                    <Columns2 size={16} />
                  </span>
                  分栏
                </button>
              </div>
            </section>
          )}
        </div>
        <div className="palette-foot">
          <GripVertical size={15} />
          点击或拖入字段到画布
        </div>
      </aside>
      <main className="canvas-area">
        <div className="canvas-bar">
          <div>
            <LayoutPanelTop size={16} />
            <strong>表单画布</strong>
            <i />
            <small>
              {s.tabs.length} 个页签 · {s.fields.length} 个字段
            </small>
          </div>
          <div className="canvas-actions">
            <button
              className="small-panel-toggle"
              aria-label="打开字段库"
              onClick={() => setMobilePanel(mobilePanel === 'palette' ? '' : 'palette')}
            >
              <Layers size={15} />
            </button>
            <button
              className="small-panel-toggle"
              aria-label="打开属性面板"
              onClick={() => setMobilePanel(mobilePanel === 'inspect' ? '' : 'inspect')}
            >
              <SlidersHorizontal size={15} />
            </button>
            <div className="device-toggle">
              <IconBtn
                label="桌面画布"
                className={!narrow ? 'device active' : 'device'}
                onClick={() => setNarrow(false)}
              >
                <Monitor size={15} />
              </IconBtn>
              <IconBtn
                label="窄屏画布"
                className={narrow ? 'device active' : 'device'}
                onClick={() => setNarrow(true)}
              >
                <Smartphone size={14} />
              </IconBtn>
            </div>
          </div>
        </div>
        <div className="canvas-scroll" ref={canvas}>
          <article
            className={'paper ' + (narrow ? 'narrow' : '')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => drop(e, null)}
          >
            <div className="paper-heading">
              <span className="paper-icon">
                <FormGlyph form={s} size={24} />
              </span>
              <div>
                <h2>{s.title || '未命名表单'}</h2>
                {s.description && <p>{s.description}</p>}
              </div>
              <IconBtn
                label="设置表单"
                onClick={() => {
                  setSection('form');
                  setMobilePanel('inspect');
                }}
              >
                <Settings2 size={16} />
              </IconBtn>
            </div>
            <div className="paper-tabs">
              {s.tabs.map((t) => (
                <button
                  key={t.id}
                  className={tabId === t.id ? 'active' : ''}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => drop(e, null, t.id)}
                  onClick={() => {
                    setTab(t.id);
                    if (field?.tab !== t.id) select(s.fields.find((f) => f.tab === t.id)?.id);
                  }}
                >
                  {t.title}
                </button>
              ))}
              <IconBtn
                label="管理页签"
                onClick={() => {
                  setSection('form');
                  setMobilePanel('inspect');
                }}
              >
                <Plus size={15} />
              </IconBtn>
            </div>
            <div className="design-grid">
              {current.map((f, i) => {
                const active = field?.id === f.id || parent?.id === f.id;
                return (
                  <div
                    tabIndex="0"
                    role="button"
                    aria-label={'选择字段 ' + f.label}
                    data-field={f.id}
                    key={f.id}
                    className={
                      'design-field span-' +
                      f.span +
                      (f.headingStyle === 'section' ? ' section-field' : '') +
                      (active ? ' selected' : '') +
                      (dragOver === f.id ? ' drag-over' : '')
                    }
                    onFocus={() => {
                      if (!active) select(f.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && ['Enter', ' '].includes(e.key)) {
                        e.preventDefault();
                        select(f.id);
                      }
                    }}
                    onClick={() => select(f.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOver(f.id);
                    }}
                    onDragLeave={() => setDragOver(null)}
                    onDrop={(e) => drop(e, f.id)}
                  >
                    <div className="design-label">
                      <strong>{f.label}</strong>
                      {f.required && <b className="req">*</b>}
                      {active && <small>{fieldTypes[f.type]}</small>}
                    </div>
                    <MockField f={f} />
                    {f.help && <div className="field-help">{f.help}</div>}
                    {active && (
                      <div className="field-tools" onClick={(e) => e.stopPropagation()}>
                        <span draggable title="拖动排序" onDragStart={(e) => drag(e, { id: f.id })}>
                          <GripVertical size={13} />
                        </span>
                        <IconBtn label="上移字段" disabled={!i} onClick={() => move(f, -1)}>
                          <ChevronUp size={13} />
                        </IconBtn>
                        <IconBtn
                          label="下移字段"
                          disabled={i === current.length - 1}
                          onClick={() => move(f, 1)}
                        >
                          <ChevronDown size={13} />
                        </IconBtn>
                        <IconBtn label="复制字段" onClick={() => duplicate(f)}>
                          <Copy size={12} />
                        </IconBtn>
                        <IconBtn
                          label="删除字段"
                          onClick={() => {
                            if (window.confirm('从设计草稿移除「' + f.label + '」？')) {
                              setS({ ...s, fields: s.fields.filter((x) => x.id !== f.id) });
                              select(current.find((x) => x.id !== f.id)?.id);
                            }
                          }}
                        >
                          <Trash2 size={12} />
                        </IconBtn>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              className="drop-zone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => drop(e, null)}
            >
              <SquareDashed size={17} />
              拖入字段到此处
            </div>
          </article>
        </div>
      </main>
      <aside className="inspector side-panel">
        <div className="inspector-tabs">
          <button
            className={section === 'field' ? 'active' : ''}
            onClick={() => setSection('field')}
          >
            <SlidersHorizontal size={14} />
            字段属性
          </button>
          <button className={section === 'form' ? 'active' : ''} onClick={() => setSection('form')}>
            <Settings2 size={14} />
            表单属性
          </button>
        </div>
        <div className="inspector-body" key={section === 'form' ? 'form' : field?.id}>
          {section === 'form' ? (
            <TabsProps s={s} setS={setS} tab={tabId} setTab={setTab} />
          ) : field ? (
            <FieldProps
              s={s}
              f={field}
              parent={parent}
              patch={patch}
              updateTab={setTab}
              sources={sources}
              onSelect={select}
            />
          ) : (
            <div className="empty-state">
              <SlidersHorizontal size={24} />
              选择画布中的字段以编辑属性
            </div>
          )}
        </div>
      </aside>
      {mobilePanel && (
        <button
          className="panel-shade"
          aria-label="关闭侧面板"
          onClick={() => setMobilePanel('')}
        />
      )}
    </div>
  );
}
