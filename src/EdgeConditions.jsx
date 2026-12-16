import React from 'react';
import { choice, conditionFields, numeric } from '../shared/model.js';
import { people } from './directory.js';
import { Control, Switch } from './ui.jsx';

const defaultRule = () => ({ field: '', op: 'eq', value: '' });

function RuleInputs({ fields, rule, change }) {
  const field = fields.find((f) => f.id === rule.field);
  const systemOwner = field?.id === 'sysCreator';
  const operators = {
    eq: '等于', ne: '不等于',
    ...(!systemOwner && { empty: '为空', filled: '有值' }),
    ...(choice(field) && { in: '等于任意选项' }),
    ...(numeric(field) && { gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于' }),
  };
  return <>
    <Control label="条件字段">
      <select value={rule.field} onChange={(e) => change({ field: e.target.value, op: 'eq', value: '' })}>
        <option value="">请选择字段</option>
        {fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
    </Control>
    <Control label="条件运算">
      <select value={rule.op} onChange={(e) => change({ op: e.target.value, value: e.target.value === 'in' ? [] : '' })}>
        {Object.entries(operators).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </Control>
    {!['empty', 'filled'].includes(rule.op) && <Control label="条件值">
      {choice(field) || systemOwner ? (
        <select multiple={rule.op === 'in'} value={rule.value}
          onChange={(e) => change({ value: rule.op === 'in' ? Array.from(e.target.selectedOptions, (o) => o.value).filter(Boolean) : e.target.value })}>
          <option value="">请选择</option>
          {(systemOwner ? people.map((p) => ({ id: p.id, label: p.name })) : field.options).map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      ) : <input value={rule.value ?? ''} onChange={(e) => change({ value: e.target.value })} />}
    </Control>}
  </>;
}

export default function EdgeConditions({ schema, edge, change }) {
  const rule = edge.when;
  const fields = schema.flow.parallel ? conditionFields(schema) : schema.fields.filter((f) => !['table', 'file'].includes(f.type));
  const grouped = Array.isArray(rule?.conditions);
  return <>
    <Switch label="设置流转条件" checked={!!rule} onChange={(v) => change(v ? defaultRule() : null)} />
    {rule && !grouped && <RuleInputs fields={fields} rule={rule} change={(delta) => change({ ...rule, ...delta })} />}
    {grouped && <>
      <Control label="条件组合">
        <select value={rule.mode} onChange={(e) => change({ ...rule, mode: e.target.value })}>
          <option value="all">满足所有条件</option><option value="any">满足任一条件</option>
        </select>
      </Control>
      {rule.conditions.map((item, i) => <div className="mapping" key={i}>
        <RuleInputs fields={fields} rule={item} change={(delta) => change({ ...rule,
          conditions: rule.conditions.map((r, index) => index === i ? { ...r, ...delta } : r),
        })} />
        <button className="text-btn danger" type="button" onClick={() => {
          const conditions = rule.conditions.filter((_, index) => index !== i);
          change(conditions.length > 1 ? { ...rule, conditions } : conditions[0] || null);
        }}>移除条件</button>
      </div>)}
    </>}
    {schema.flow.parallel && rule && <button type="button" className="text-btn" onClick={() =>
      change({ mode: grouped ? rule.mode : 'all', conditions: [...(grouped ? rule.conditions : [rule]), defaultRule()] })}>添加组合条件</button>}
  </>;
}
