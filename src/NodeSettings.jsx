import { people } from './directory.js';
import React from 'react';
import { Plus, X } from 'lucide-react';
import { roles } from '../shared/model.js';
import { isQuote } from '../shared/quote-control.js';
import { Control, IconBtn, Switch } from './ui.jsx';

const types = {
  creator: '发起人',
  role: '指定角色',
  user: '指定成员',
  field: '成员字段',
  handlers: '当前办理人',
};
export function participantLabel(rule, schema) {
  if (rule.mode === 'role') return roles[rule.value] || types.role;
  if (rule.mode === 'user') return people.find((p) => p.id === rule.value)?.name || types.user;
  if (rule.mode === 'field')
    return schema.fields.find((f) => f.id === rule.value)?.label || types.field;
  return types[rule.mode] || '办理人';
}
function choices(mode, schema) {
  if (mode === 'role') return Object.entries(roles);
  if (mode === 'user') return people.filter((p) => p.active).map((p) => [p.id, p.name]);
  if (mode === 'field')
    return schema.fields.filter((f) => f.type === 'member').map((f) => [f.id, f.label]);
  return [];
}
export function Participants({ label, items = [], schema, onChange, allowHandlers = false }) {
  const update = (i, next) => onChange(items.map((r, j) => (i === j ? next : r)));
  return (
    <fieldset className="settings-box">
      <legend>{label}</legend>
      {items.map((r, i) => {
        const values = choices(r.mode, schema);
        return (
          <div className="participant" key={i}>
            <select
              aria-label={label + '来源 ' + (i + 1)}
              value={r.mode}
              onChange={(e) => {
                const mode = e.target.value;
                update(i, { mode, value: choices(mode, schema)[0]?.[0] || '' });
              }}
            >
              {Object.entries(types)
                .filter(([k]) => k !== 'handlers' || allowHandlers)
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            {['role', 'user', 'field'].includes(r.mode) && (
              <select
                aria-label={label + '对象 ' + (i + 1)}
                value={r.value || ''}
                onChange={(e) => update(i, { ...r, value: e.target.value })}
              >
                <option value="">选择对象</option>
                {values.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            )}
            <IconBtn
              label={'移除' + label + ' ' + (i + 1)}
              onClick={() => onChange(items.filter((_, j) => i !== j))}
            >
              <X size={13} />
            </IconBtn>
          </div>
        );
      })}
      <button
        className="text-btn"
        onClick={() => onChange([...items, { mode: allowHandlers ? 'handlers' : 'creator' }])}
      >
        <Plus size={13} />
        添加对象
      </button>
    </fieldset>
  );
}
export function NodeSettings({ node: n, schema: s, patch }) {
  const a = n.actions || {},
    d = n.deadline;
  const actions = (p) => patch({ actions: { ...a, ...p } }),
    deadline = (p) => patch({ deadline: { ...d, ...p } });
  const rule = (i, p) =>
    deadline({ reminders: d.reminders.map((r, j) => (i === j ? { ...r, ...p } : r)) });
  if (!['stage', 'start'].includes(n.kind)) return null;
  return (
    <>
      {n.kind === 'stage' && (
        <Participants
          label="到达节点时抄送"
          items={n.cc}
          schema={s}
          onChange={(cc) => patch({ cc })}
        />
      )}
      <details className="config-group">
        <summary>节点操作</summary>
        {Object.entries({
          transfer: '允许转交',
          terminate: '允许结束流程',
          comment: '允许填写操作意见',
          print: '允许提交并打印',
        }).map(([key, label]) => (
          <Switch
            key={key}
            label={label}
            checked={a[key]}
            onChange={(v) => actions({ [key]: v })}
          />
        ))}
        {s.flow.parallel && <Switch label="允许暂存" checked={a.save !== false} onChange={(save) => actions({ save })} />}
        {s.flow.parallel && a.print && <Control label="打印按钮文字">
          <input value={a.printLabel || ''} placeholder="提交并打印" onChange={(e) => actions({ printLabel: e.target.value })} />
        </Control>}
        {s.flow.parallel && n.kind === 'stage' && s.fields.some((f) => f.type === 'table') && (
          <Control label="仅可编辑已有行的子表">
            <select multiple value={n.fixedRows || []} onChange={(e) => patch({ fixedRows: Array.from(e.target.selectedOptions, (x) => x.value) })}>
              {s.fields.filter((f) => f.type === 'table').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </Control>
        )}
        {n.kind === 'stage' && (
          <>
            <Control label="手动回退">
              <select
                value={Array.isArray(a.back) ? 'selected' : a.back || ''}
                onChange={(e) =>
                  actions({ back: e.target.value === 'selected' ? [] : e.target.value })
                }
              >
                <option value="">关闭</option>
                <option value="previous">上一节点</option>
                <option value="selected">指定可回退节点</option>
              </select>
            </Control>
            {Array.isArray(a.back) &&
              s.flow.nodes
                .filter((x) => ['start', 'stage'].includes(x.kind) && x.id !== n.id)
                .map((x) => (
                  <label key={x.id} className="check-option">
                    <input
                      type="checkbox"
                      checked={a.back.includes(x.id)}
                      onChange={(e) =>
                        actions({
                          back: e.target.checked
                            ? [...a.back, x.id]
                            : a.back.filter((id) => id !== x.id),
                        })
                      }
                    />
                    {x.label}
                  </label>
                ))}
          </>
        )}
      </details>
      {n.kind === 'stage' && (
        <details className="config-group">
          <summary>办理时限与提醒{d ? ' · ' + d.reminders.length + ' 条' : ''}</summary>
          <Control label="截止时间">
            <select
              value={d?.mode || ''}
              onChange={(e) =>
                patch({
                  deadline: e.target.value
                    ? {
                        mode: e.target.value,
                        hours: 24,
                        field: s.fields.find((f) => f.type === 'date')?.id || '',
                        reminders: d?.reminders || [],
                      }
                    : undefined,
                })
              }
            >
              <option value="">无时限</option>
              <option value="field">取表单日期字段</option>
              <option value="after">到达节点后计时</option>
            </select>
          </Control>
          {d && (
            <>
              {d.mode === 'field' ? (
                <Control label="截止日期字段">
                  <select value={d.field} onChange={(e) => deadline({ field: e.target.value })}>
                    {s.fields
                      .filter((f) => f.type === 'date')
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                  </select>
                </Control>
              ) : (
                <Control label="到达后小时数">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={d.hours}
                    onChange={(e) => deadline({ hours: Number(e.target.value) })}
                  />
                </Control>
              )}
              {d.reminders.map((r, i) => (
                <div className="reminder-setting" key={i}>
                  <Control label="提前提醒分钟数（0 为截止时）">
                    <input
                      type="number"
                      min="0"
                      value={r.minutes}
                      onChange={(e) => rule(i, { minutes: Number(e.target.value) })}
                    />
                  </Control>
                  <Control label="提醒内容">
                    <textarea
                      value={r.message}
                      onChange={(e) => rule(i, { message: e.target.value })}
                    />
                  </Control>
                  <Participants
                    label="提醒对象"
                    items={r.targets}
                    schema={s}
                    allowHandlers
                    onChange={(targets) => rule(i, { targets })}
                  />
                  <button
                    className="text-btn danger"
                    onClick={() => deadline({ reminders: d.reminders.filter((_, j) => i !== j) })}
                  >
                    移除提醒
                  </button>
                </div>
              ))}
              <button
                className="text-btn"
                onClick={() =>
                  deadline({
                    reminders: [
                      ...d.reminders,
                      {
                        minutes: 0,
                        message: n.label + '已到处理时限',
                        targets: [{ mode: 'handlers' }],
                      },
                    ],
                  })
                }
              >
                <Plus size={13} />
                添加提醒
              </button>
            </>
          )}
        </details>
      )}
    </>
  );
}
export function FlowSettings({ schema: s, change }) {
  const f = s.flow;
  return (
    <details className="config-group">
      <summary>全流程设置</summary>
      {isQuote(s) && !f.parallel && <Switch label="允许查看流程动态和流转图"
        checked={f.dynamics !== false} onChange={dynamics => change({ dynamics })} />}
      <Control label="出线执行方式">
        <select value={f.parallel ? 'parallel' : 'single'} onChange={(e) => change({ parallel: e.target.value === 'parallel' })}>
          <option value="single">单线 · 选择一个条件出口</option>
          <option value="parallel">并行 · 进入所有满足条件的出口</option>
        </select>
      </Control>
      {f.parallel && <p className="field-help">各分支独立形成待办。进行中的待办全部完成后，整单才结束。</p>}
      <Switch
        label="发起人可在下一节点办理前撤回"
        checked={f.withdraw === 'start'}
        onChange={(v) => change({ withdraw: v ? 'start' : '' })}
      />
      {!f.parallel && <Control label="交接人字段">
        <select
          value={f.handoverField || ''}
          onChange={(e) => change({ handoverField: e.target.value })}
        >
          <option value="">无</option>
          {s.fields
            .filter((x) => x.type === 'member')
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
        </select>
      </Control>}
      {Object.entries({
        operators: f.parallel ? '可结束、激活及调整办理人的角色' : '可结束、激活及交接的角色',
        readers: '可查看全部记录的角色',
      }).map(([k, label]) => (
        <Control key={k} label={label}>
          <select
            multiple
            value={f.management?.[k] || []}
            onChange={(e) =>
              change({
                management: {
                  ...f.management,
                  [k]: Array.from(e.target.selectedOptions, (o) => o.value),
                },
              })
            }
          >
            {Object.entries(roles).map(([id, text]) => (
              <option value={id} key={id}>
                {text}
              </option>
            ))}
          </select>
        </Control>
      ))}
      {f.channels && (
        <p className="field-help">
          源配置 · 钉钉提醒{f.channels.dingtalk ? '开启' : '关闭'}，App 提醒
          {f.channels.app ? '开启' : '关闭'}。
        </p>
      )}
      <p className="field-help">
        待办、抄送和到期提醒投递到站内通知。
        {f.channels?.dingtalk ? '源流程启用了钉钉，独立站尚未连接企业钉钉。' : ''}
      </p>
    </details>
  );
}
