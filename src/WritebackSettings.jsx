import React, { useEffect, useState } from 'react';
import { returnModes, writebackEvents, writebackField } from '../shared/writeback.js';
import { api, Control, Dialog, fmtDate, Issues, Switch, Tip } from './ui.jsx';
import { people } from './directory.js';

const blank = {
  enabled: false, event: '', node: '', lookup: '', field: '', before: '', value: '',
  allowBlank: false, returnMode: '', touchUpdated: false,
};

function RowValue({ field, name, value, onChange }) {
  return (
    <Control label={name}>
      {field && field.type !== 'text' ? (
        <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">请选择状态</option>
          {field.options.map((o) => <option value={o.id} key={o.id}>{o.label}</option>)}
        </select>
      ) : (
        <input aria-label={name} value={value} maxLength={240} disabled={!field} onChange={(e) => onChange(e.target.value)} />
      )}
    </Control>
  );
}

export default function WritebackSettings({ form, schema, sources, draft, onChange, onClose, onOpenRecord }) {
  const [tab, setTab] = useState('rule');
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const rule = { ...blank, ...schema.writeback };
  const lookup = schema.fields.find((f) => f.id === rule.lookup);
  const target = sources[lookup?.source]?.schema;
  const fields = (target?.fields || []).filter(writebackField);
  const field = fields.find((f) => f.id === rule.field);
  const eligible = schema.fields.filter((f) =>
    f.type === 'lookup' && f.source !== form && sources[f.source]?.schema.flow?.enabled && !sources[f.source].schema.catalog);
  const patch = (values) => onChange({ ...schema, writeback: { ...rule, ...values } });
  const choose = (options) => Object.entries(options).map(([id, label]) => <option key={id} value={id}>{label}</option>);

  useEffect(() => {
    if (tab !== 'audit') return;
    let active = true;
    setEvents(null);
    setError('');
    api('/forms/' + form + '/writeback')
      .then((result) => { if (active) setEvents(result); })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [form, tab]);

  return (
    <Dialog wide title="业务事件 · 关联回写" onClose={onClose}
      footer={<button className="btn primary" onClick={onClose}>返回设计</button>}>
      <div className="work-tabs writeback-tabs" aria-label="业务事件视图">
        <button className={tab === 'rule' ? 'active' : ''} onClick={() => setTab('rule')}>规则设置</button>
        <button className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>执行记录</button>
      </div>
      {tab === 'rule' ? <>
        <p className="info-banner">已发布 v{draft.published || '—'} · {draft.publishedWriteback ? '回写已启用' : '回写停用'}
          {form === 'a1-contract' && !rule.event && ' · 原站触发时点待核'}</p>
        <div className="writeback-grid">
          <Control label="触发事件">
            <select aria-label="触发事件" value={rule.event} onChange={(e) => patch({ event: e.target.value, node: '' })}>
              <option value="">请选择触发事件</option>{choose(writebackEvents)}
            </select>
          </Control>
          {rule.event === 'submit' && <Control label="触发节点">
            <select aria-label="触发节点" value={rule.node} onChange={(e) => patch({ node: e.target.value })}>
              <option value="">请选择办理节点</option>
              {schema.flow.nodes.filter((n) => ['start', 'stage'].includes(n.kind))
                .map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </select>
          </Control>}
          <Control label="关联字段">
            <select aria-label="关联字段" value={rule.lookup} onChange={(e) => patch({ lookup: e.target.value, field: '', before: '', value: '' })}>
              <option value="">请选择关联记录字段</option>
              {eligible.map((f) => <option key={f.id} value={f.id}>{f.label} → {sources[f.source].schema.title}</option>)}
            </select>
          </Control>
          <Control label="回写目标字段">
            <select aria-label="回写目标字段" value={rule.field} onChange={(e) => patch({ field: e.target.value, before: '', value: '' })}>
              <option value="">请选择状态字段</option>
              {fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </Control>
          <RowValue field={field} name="原状态" value={rule.before} onChange={(before) => patch({ before })} />
          <RowValue field={field} name="写入值" value={rule.value} onChange={(value) => patch({ value })} />
          <Control label="回退与撤回">
            <select aria-label="回退与撤回" value={rule.returnMode} onChange={(e) => patch({ returnMode: e.target.value })}>
              <option value="">请选择处理方式</option>{choose(returnModes)}
            </select>
          </Control>
        </div>
        <Switch label="允许引用状态为空的历史记录" checked={rule.allowBlank} onChange={(allowBlank) => patch({ allowBlank })} />
        <Switch label="刷新目标单据的业务更新时间" checked={rule.touchUpdated} onChange={(touchUpdated) => patch({ touchUpdated })} />
        <Switch label="随新版本启用回写" checked={rule.enabled} onChange={(enabled) => patch({ enabled })} />
        <Tip>触发时占用关联记录，同一目标状态字段只由一份合同占用。规则随表单版本发布。</Tip>
      </> : <>
        <Issues items={error ? [error] : []} />
        {!error && (!events?.length
          ? <p className="info-banner">{events ? '暂无回写执行记录' : '正在读取执行记录…'}</p>
          : <div className="table-scroll"><table className="records-table writeback-log">
            <thead><tr>{['时间', '业务事件', '合同', '关联记录', '状态变化', '经办人'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{events.map((e) => <tr key={e.id}>
              <td>{fmtDate(e.at)}</td>
              <td>{e.action === 'apply' ? '回写' : '恢复'} · {schema.flow.nodes.find((n) => n.id === e.node)?.label || e.node}</td>
              <td><button className="record-link" onClick={() => onOpenRecord(e.source)}>查看 · v{e.version}</button></td>
              <td><button className="record-link" onClick={() => onOpenRecord(e.target)}>查看 · 修订 {e.target_rev}</button></td>
              <td>{e.before || '空'} → {e.after || '空'}</td>
              <td>{people.find((p) => p.id === e.actor)?.name || e.actor}</td>
            </tr>)}</tbody>
          </table></div>)}
      </>}
    </Dialog>
  );
}
