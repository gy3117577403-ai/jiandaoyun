import React from 'react';
import { Control, Switch } from './ui.jsx';
import { choice, numeric } from '../shared/model.js';
import NumberBaselines from './NumberBaselines.jsx';
function Pick({ label, value, items, change, blank = '请选择' }) {
  return (
    <Control label={label}>
      <select value={value || ''} onChange={(e) => change(e.target.value)}>
        <option value="">{blank}</option>
        {items.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label || f.title || f.id}
          </option>
        ))}
      </select>
    </Control>
  );
}
export default function RuleSettings({ schema: s, f, parent, patch, sources }) {
  const r = f.derive || {},
    serial = f.serial || {},
    d = (change) => patch({ derive: { ...r, ...change } }),
    seq = (change) => patch({ serial: { ...serial, ...change } });
  const choose = s.fields.find((x) => x.id === r.field),
    trigger = s.fields.find((x) => x.id === serial.trigger),
    catalog = sources[r.catalog]?.schema;
  const local = parent?.columns || s.fields;
  const canLink = !f.system && (parent ? ['text', 'number'].includes(f.type) : ['text', 'memo', 'date', 'member'].includes(f.type));
  const visibilityRule = f.visibleWhen;
  const choices = local.filter((x) => choice(x) && x.id !== f.id);
  const conditions = visibilityRule?.conditions || [];
  const setConditions = (v) => patch({ visibleWhen: v.length ? { mode: visibilityRule?.mode || 'all', conditions: v } : undefined });
  const month = serial.period === 'month';
  const prefixSource = s.fields.find((x) => x.id === serial.prefixLookup);
  const columnTasks = ['columnList', 'firstCell'].includes(r.op);
  const lookupRule = ['catalogMatch', 'catalogText'].includes(r.op);
  const baseLinks = [
    ['memberName', '成员姓名'], ['optionGroup', '选项归类'], ['catalogMatch', '按值匹配资料表'],
    ['actorOn', '记录操作人'], ['timeOn', '记录发生时间'],
    ...((f.type === 'text') ? [['upperRmb', '金额转人民币大写']] : []),
    ...((f.type !== 'member') ? [['columnList', '明细列复制集合'], ['firstCell', '明细首行取值']] : []),
  ];
  const rowLinks = f.type === 'number' ? [['rowPosition', '当前明细行序号'], ['optionNumber', '选项转数值']] : [
    ['rowIdentity', '稳定行标识'], ['lineCode', '按合同号和行序生成编码'], ['catalogText', '按本行编码查资料'],
    ['rowText', '拼接本行字段'], ['datePart', '仅取年月日'],
  ];
  return (
    <>
      <Control label="默认可见性">
        <select value={f.visibility || ''} onChange={(e) => patch({ visibility: e.target.value || undefined })}>
          <option value="">随表单或流程节点设置</option>
          <option value="edit">可编辑</option><option value="read">只读</option><option value="hide">隐藏</option>
        </select>
      </Control>
      {!parent && ['date', 'member'].includes(f.type) && (
        <Control label="初始化取值">
          <select value={f.initial || ''} onChange={(e) => patch({ initial: e.target.value || undefined, system: Boolean(e.target.value) || undefined })}>
            <option value="">使用配置的默认值</option>
            {f.type === 'date' ? <option value="now">首次登记的北京时间</option> : <option value="actor">登记人</option>}
          </select>
        </Control>
      )}
      {!parent && !f.initial && ['text', 'number'].includes(f.type) && (
        <Switch label="仅由系统带值" checked={f.system} onChange={(system) => patch({ system: system || undefined })} />
      )}
      {(conditions.length > 0 || choices.length > 0) && <details className="settings-box">
        <summary>按条件显示{conditions.length ? ' · ' + conditions.length : ''}</summary>
        {conditions.length > 0 && <Control label="显示条件组合">
          <select value={visibilityRule?.mode || 'all'} onChange={(e) => patch({ visibleWhen: { ...visibilityRule, mode: e.target.value } })}>
            <option value="all">满足所有条件</option><option value="any">满足任一条件</option>
          </select>
        </Control>}
        {conditions.map((condition, i) => {
          const replace = (change) => setConditions(conditions.map((item, index) => index === i ? { ...item, ...change } : item));
          return <div className="mapping" key={i}>
            <Pick label="判断字段" items={choices} value={condition.field} change={(id) => replace({ field: id, value: choices.find((x) => x.id === id)?.options?.[0]?.id || '' })} />
            <Pick label="等于选项" items={choices.find((x) => x.id === condition.field)?.options || []} value={condition.value} change={(value) => replace({ value })} />
            <button className="text-btn danger" type="button" onClick={() => setConditions(conditions.filter((_, index) => index !== i))}>移除条件</button>
          </div>;
        })}
        {choices.length > 0 && <button className="text-btn" type="button" onClick={() => setConditions([...conditions, { field: choices[0].id, value: choices[0].options[0]?.id || '' }])}>添加显示条件</button>}
      </details>}
      {f.type === 'heading' && (
        <Control label="标题样式">
          <select
            value={f.headingStyle || 'divider'}
            onChange={(e) => patch({ headingStyle: e.target.value })}
          >
            <option value="divider">分割线</option>
            <option value="section">分组标题</option>
          </select>
        </Control>
      )}
      {f.type === 'date' && (
        <Switch label="时间精确到秒" checked={f.seconds} onChange={(v) => patch({ seconds: v })} />
      )}
      {f.type === 'file' && (
        <>
          <Control label="每个字段的附件数量上限">
            <input
              type="number"
              min="1"
              max="50"
              value={f.maxFiles || 12}
              onChange={(e) => patch({ maxFiles: Number(e.target.value) })}
            />
          </Control>
          <Control label="附件大小上限（MB）">
            <input
              type="number"
              min="1"
              max="500"
              value={f.maxMB || 5}
              onChange={(e) => patch({ maxMB: Number(e.target.value) })}
            />
          </Control>
        </>
      )}
      {numeric(f) && (
        <>
          <Switch
            label="省略末尾的零"
            checked={f.freePrecision}
            onChange={(v) => patch({ freePrecision: v })}
          />
          <Control label="参与计算前的舍入">
            <select
              value={f.roundTo ?? ''}
              onChange={(e) =>
                patch({ roundTo: e.target.value === '' ? undefined : Number(e.target.value) })
              }
            >
              <option value="">按原输入计算</option>
              {Array.from({ length: 9 }, (_, i) => (
                <option key={i} value={i}>
                  {i === 0 ? '四舍五入到整数' : '四舍五入至 ' + i + ' 位小数'}
                </option>
              ))}
            </select>
          </Control>
          {f.type !== 'formula' && !f.freePrecision && f.roundTo == null && (
            <Switch
              label="仅限制显示位数"
              checked={f.displayPrecisionOnly}
              onChange={(v) => patch({ displayPrecisionOnly: v })}
            />
          )}
        </>
      )}
      {f.type === 'formula' && f.rule?.op !== 'sum' && (
        <>
          <Pick
            label="右侧值非正数时改用"
            value={f.rule?.fallback}
            items={local.filter((x) => numeric(x) && x.id !== f.id)}
            change={(v) => patch({ rule: { ...f.rule, fallback: v } })}
            blank="使用原右侧值"
          />
          <Switch
            label="将空的运算数按 0 计算"
            checked={f.rule?.emptyAsZero}
            onChange={(v) => patch({ rule: { ...f.rule, emptyAsZero: v } })}
          />
          {['divide', 'percent'].includes(f.rule?.op) && (
            <Control label="除数为零">
              <select
                value={f.rule.zero || 'error'}
                onChange={(e) => patch({ rule: { ...f.rule, zero: e.target.value } })}
              >
                <option value="error">提示错误</option>
                <option value="blank">留空</option>
                <option value="zero">结果为 0</option>
              </select>
            </Control>
          )}
        </>
      )}
      {f.type === 'serial' && (
        <>
          <div className="prop-heading">编号规则</div>
          <Control label="重置周期">
            <select value={month ? 'month' : 'day'} onChange={(e) => seq({ period: e.target.value, prefix: serial.prefix ?? '', ...(e.target.value === 'month' && { rightmost: false }) })}>
              <option value="day">按日 · 本表</option><option value="month">按月 · 跨表编号组</option>
            </select>
          </Control>
          {!month && <Control label="编号前缀">
            <input
              value={serial.prefix ?? ''}
              maxLength="12"
              onChange={(e) => seq({ prefix: e.target.value })}
            />
          </Control>}
          {month && <>
            <Control label="共享编号组"><input value={serial.group || ''} maxLength="64" onChange={(e) => seq({ group: e.target.value })} /></Control>
            <Pick label="登记日期字段" items={s.fields.filter((x) => x.type === 'date')} value={serial.dateField} change={(dateField) => seq({ dateField })} />
            <Pick label="前缀来源关联字段" items={s.fields.filter((x) => x.type === 'lookup' && sources[x.source]?.schema.catalog)} value={serial.prefixLookup} change={(prefixLookup) => seq({ prefixLookup, prefixField: '' })} />
            <Pick label="前缀带入字段" items={s.fields.filter((x) => x.type === 'text' && (prefixSource?.mappings || []).some((m) => m.to === x.id && m.mode !== 'empty'))} value={serial.prefixField} change={(prefixField) => seq({ prefixField })} />
            <NumberBaselines key={serial.group} group={serial.group} />
          </>}
          <Control label={month ? '月序号位数' : '日序号位数'}>
            <input
              type="number"
              min="1"
              max="8"
              value={serial.digits ?? 3}
              onChange={(e) => seq({ digits: +e.target.value })}
            />
          </Control>
          <small className="field-help">{month ? '格式为动态前缀-yyMM月序号。同组、同月共享序号。' : '北京时间 yyMMdd。取号与保存均校验唯一性。'}</small>
          {!month && <Switch
            label="截取日序号最后几位"
            checked={serial.rightmost}
            onChange={(rightmost) => seq({ rightmost })}
          />}
          <Pick
            label="取号方式字段"
            items={s.fields.filter(choice)}
            value={serial.trigger}
            change={(v) => seq({ trigger: v, refreshValue: '' })}
            blank="单独按钮"
          />
          {trigger && (
            <Pick
              label="刷新编号选项"
              items={trigger.options || []}
              value={serial.refreshValue}
              change={(v) => seq({ refreshValue: v })}
            />
          )}
          {[
            ['sequence', '序号写入', 'number'],
            ['date', month ? '登记年月写入' : '登记日期写入', 'text'],
            month ? ['key', '年月＋序号写入', 'text'] : ['reset', '重置日期写入', 'text'],
          ].map(([k, label, type]) => (
            <Pick
              key={k}
              label={label}
              value={serial[k]}
              items={s.fields.filter((x) => x.type === type)}
              change={(v) => seq({ [k]: v })}
              blank="无"
            />
          ))}
        </>
      )}
      {canLink && (
        <>
          <div className="prop-heading">字段联动</div>
          <Control label="自动赋值规则">
            <select
              value={r.op || ''}
              onChange={(e) =>
                patch({ derive: e.target.value ? { op: e.target.value, field: '' } : null })
              }
            >
              <option value="">手动或关联字段带值</option>
              {(parent ? rowLinks : baseLinks).map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </select>
          </Control>
          {r.op && !['rowPosition', 'rowIdentity', 'columnList', 'firstCell', 'rowText'].includes(r.op) && (
            <Pick
              label={r.op === 'lineCode' ? '主表编号字段' : '取值字段'}
              items={(r.op === 'lineCode' ? s.fields : local).filter(
                (x) =>
                  x.id !== f.id &&
                  (r.op === 'memberName'
                    ? x.type === 'member'
                    : ['optionGroup', 'optionNumber'].includes(r.op)
                      ? choice(x)
                      : r.op === 'upperRmb' ? numeric(x)
                        : r.op === 'lineCode' ? ['text', 'serial'].includes(x.type)
                          : r.op === 'datePart' ? x.type === 'date'
                          : !['table', 'heading', 'file'].includes(x.type)),
              )}
              value={r.field}
              change={(v) => d({ field: v })}
            />
          )}
          {columnTasks && <>
            <Pick label="来源子表" items={s.fields.filter((x) => x.type === 'table')} value={r.table} change={(table) => d({ table, column: '' })} />
            <Pick label="来源列" items={s.fields.find((x) => x.id === r.table)?.columns?.filter((x) => x.type !== 'file') || []} value={r.column} change={(column) => d({ column })} />
          </>}
          {r.op === 'lineCode' && <>
            <Pick label="起始行号字段" items={s.fields.filter((x) => x.type === 'number')} value={r.start} change={(start) => d({ start })} />
            <Control label="未填起始行号时的前缀"><input value={r.defaultPrefix || ''} onChange={(e) => d({ defaultPrefix: e.target.value })} /></Control>
          </>}
          {r.op === 'optionNumber' && <>
            <Pick label="匹配选项" items={local.find((x) => x.id === r.field)?.options || []} value={r.value} change={(value) => d({ value })} />
            <Control label="匹配时的数值"><input type="number" value={r.yes ?? ''} onChange={(e) => d({ yes: e.target.value })} /></Control>
            <Control label="其他选项的数值"><input type="number" value={r.no ?? ''} onChange={(e) => d({ no: e.target.value })} /></Control>
          </>}
          {r.op === 'rowText' && <>
            <Pick label="主表前缀字段" items={s.fields.filter((x) => ['text', 'serial'].includes(x.type))} value={r.prefixField} change={(prefixField) => d({ prefixField })} blank="无" />
            {(r.parts || []).map((id, i) => <Pick key={i} label={'拼接列 ' + (i + 1)} value={id} items={local.filter((x) => x.id !== f.id && x.type !== 'file' && x.derive?.op !== 'rowText')}
              change={(field) => d({ parts: field ? r.parts.map((x, index) => index === i ? field : x) : r.parts.filter((_, index) => index !== i) })} blank="移除此列" />)}
            <button type="button" className="text-btn" onClick={() => d({ parts: [...(r.parts || []), ''] })}>添加拼接列</button>
            <Control label="列的分隔符"><input value={r.separator || ''} onChange={(e) => d({ separator: e.target.value })} /></Control>
            <Control label="末尾文本"><input value={r.suffix || ''} onChange={(e) => d({ suffix: e.target.value })} /></Control>
            <Pick label="拼接条件字段" items={choices} value={r.trigger} change={(trigger) => d({ trigger, value: choices.find((x) => x.id === trigger)?.options?.[0]?.id })} blank="总是拼接" />
            {r.trigger && <Pick label="拼接条件选项" items={choices.find((x) => x.id === r.trigger)?.options || []} value={r.value} change={(value) => d({ value })} />}
          </>}
          {r.op === 'optionGroup' && (
            <>
              <Control label="归类到同一组的选项">
                <select
                  multiple
                  value={r.values || []}
                  onChange={(e) => d({ values: [...e.target.selectedOptions].map((o) => o.value) })}
                >
                  {choose?.options?.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Control>
              <Control label="归类后的值">
                <input value={r.label || ''} onChange={(e) => d({ label: e.target.value })} />
              </Control>
            </>
          )}
          {lookupRule && (
            <>
              <Pick
                label="联动资料表"
                items={Object.entries(sources)
                  .filter(([, source]) => source.schema.catalog)
                  .map(([id, x]) => ({ id, label: x.schema.title }))}
                value={r.catalog}
                change={(v) => d({ catalog: v, match: '', result: '' })}
              />
              <Pick
                label="资料匹配列"
                items={catalog?.fields || []}
                value={r.match}
                change={(v) => d({ match: v })}
              />
              <Pick
                label="资料带出列"
                items={catalog?.fields || []}
                value={r.result}
                change={(v) => d({ result: v })}
              />
            </>
          )}
          {r.op === 'catalogText' && <>
            <Pick label="启动查询的字段" items={choices} value={r.trigger} change={(trigger) => d({ trigger, value: choices.find((x) => x.id === trigger)?.options?.[0]?.id })} blank="总是查询" />
            {r.trigger && <Pick label="启动查询选项" items={choices.find((x) => x.id === r.trigger)?.options || []} value={r.value} change={(value) => d({ value })} />}
            <Switch label="未查到时保留输入值" checked={r.fallbackToInput} onChange={(fallbackToInput) => d({ fallbackToInput })} />
          </>}
          {['actorOn', 'timeOn'].includes(r.op) && (
            <Pick
              label="生效节点"
              items={s.flow.nodes.filter((n) => ['start', 'stage'].includes(n.kind))}
              value={r.node}
              change={(v) => d({ node: v })}
              blank="所有节点"
            />
          )}
        </>
      )}
      {f.system && <p className="field-help">此字段由系统初始化、关联或编号规则写入。</p>}
    </>
  );
}
