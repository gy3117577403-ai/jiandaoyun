import { empty, people } from './model.js';
import { businessTime } from './participants.js';
import { upperRmb } from './registration.js';
export function deriveValues(schema, current, previous, sources, context = {}) {
  const out = { ...current },
    members = context.members || people,
    fields = schema.fields,
    visited = new Set(),
    evaluating = new Set();
  function visit(f) {
    if (!f?.derive || visited.has(f.id)) return;
    if (evaluating.has(f.id)) throw Error('联动字段循环引用「' + f.label + '」');
    evaluating.add(f.id);
    if (context.visible && !context.visible(f)) return;
    const rule = f.derive,
      src = fields.find((x) => x.id === rule.field);
    visit(src);
    const value = out[rule.field];
    if (context.visible && src && !context.visible(src)) return evaluating.delete(f.id);
    if (rule.op === 'memberName') out[f.id] = members.find((p) => p.id === value)?.name || '';
    else if (rule.op === 'catalogMatch') {
      if (value !== previous?.[rule.field] || !(f.id in out)) {
        const matches = (sources[rule.catalog]?.rows || []).filter(
          (r) => !empty(value) && r.values[rule.match] === value,
        );
        if (matches.length > 1) throw Error(f.label + '：联动资料匹配多条记录');
        out[f.id] = matches[0]?.values[rule.result] || '';
      }
    } else if (rule.op === 'upperRmb') out[f.id] = empty(value) ? '' : upperRmb(value);
    else if (['columnList', 'firstCell'].includes(rule.op)) {
      const table = fields.find((item) => item.id === rule.table);
      const column = table?.columns?.find((item) => item.id === rule.column);
      if (!context.visible || (table && column && context.visible(table) && context.visible(column, table))) {
        const rows = out[rule.table] || [];
        const cell = (row) => row?._labels?.[rule.column] ?? row?.[rule.column] ?? '';
        out[f.id] = rule.op === 'firstCell' ? cell(rows[0]) : rows.map(cell).join('\n');
      }
    } else if (rule.op === 'optionGroup') {
      out[f.id] = empty(value)
        ? ''
        : rule.values?.includes(value)
          ? rule.label
          : src?.options?.find((o) => o.id === value)?.label || value;
    } else if (
      ['actorOn', 'timeOn'].includes(rule.op) &&
      (!rule.node || rule.node === context.node)
    ) {
      if (empty(value)) out[f.id] = '';
      else if (value !== previous?.[rule.field] || empty(out[f.id]))
        out[f.id] =
          rule.op === 'timeOn'
            ? businessTime(context.stamp)
            : members.find((p) => p.id === context.actor)?.name || '';
    }
    visited.add(f.id);
    evaluating.delete(f.id);
  }
  for (const table of fields.filter((f) => f.type === 'table' && Array.isArray(out[f.id]))) {
    if (context.visible && !context.visible(table)) continue;
    const columns = table.columns || [];
    const oldRows = new Map((previous?.[table.id] || []).map((row) => [row._row, row]));
    out[table.id] = out[table.id].map((row, index) => {
      const result = { ...row };
      const old = oldRows.get(row._row);
      const canUse = (field, parent) =>
        !context.visible || context.visible(field, parent);
      const readable = (id, parent = table) => {
        const field = (parent ? columns : fields).find((item) => item.id === id);
        return field && canUse(field, parent || undefined);
      };
      // Text assembly may refer to another derived column, including a date part.
      const ordered = [...columns.filter((c) => c.derive?.op !== 'rowText'), ...columns.filter((c) => c.derive?.op === 'rowText')];
      for (const column of ordered) {
        const rule = column.derive;
        if (!rule || !canUse(column, table)) continue;
        if (rule.op === 'rowPosition') result[column.id] = String(index + 1);
        else if (rule.op === 'rowIdentity') result[column.id] = row._row || '';
        else if (rule.op === 'optionNumber' && readable(rule.field)) {
          result[column.id] = result[rule.field] === rule.value ? rule.yes : rule.no;
        } else if (rule.op === 'datePart' && readable(rule.field)) {
          result[column.id] = String(result[rule.field] || '').slice(0, 10);
        } else if (rule.op === 'rowText' && rule.parts.every((id) => readable(id))) {
          if (rule.prefixField && !readable(rule.prefixField, false)) continue;
          if (rule.trigger && !readable(rule.trigger)) continue;
          const prefix = rule.prefixField ? out[rule.prefixField] : '';
          const items = rule.parts.map((id) => {
            const related = columns.find((c) => c.id === id);
            const value = result[id];
            return result._labels?.[id] || related?.options?.find((o) => o.id === value)?.label || (value ?? '');
          });
          result[column.id] = rule.trigger && result[rule.trigger] !== rule.value ? ''
            : (prefix || '') + items.join(rule.separator || '') + (rule.suffix || '');
        }
        else if (rule.op === 'lineCode' && readable(rule.field, false) && readable(rule.start, false)) {
          const base = out[rule.field], start = out[rule.start];
          const first = empty(start) ? 1 : Number(start);
          result[column.id] = base && Number.isSafeInteger(first)
            ? (empty(start) ? (rule.defaultPrefix || '') : '') + base + '-' + (first + index)
            : '';
        } else if (rule.op === 'catalogText' && readable(rule.field)) {
          const key = result[rule.field];
          if (old && Object.hasOwn(old, column.id) && old[rule.field] === key &&
            (!rule.trigger || old[rule.trigger] === result[rule.trigger])) continue;
          const active = !rule.trigger || (readable(rule.trigger) && result[rule.trigger] === rule.value);
          const matches = active && !empty(key)
            ? (sources[rule.catalog]?.rows || []).filter((r) => r.values[rule.match] === key)
            : [];
          if (matches.length > 1) throw Error(table.label + ' 第 ' + (index + 1) + ' 行：产品资料匹配多条记录');
          result[column.id] = matches[0]?.values[rule.result] ?? (rule.fallbackToInput ? (key ?? '') : '');
        }
      }
      return result;
    });
  }
  for (const f of fields) visit(f);
  return out;
}
