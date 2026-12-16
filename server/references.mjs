import { access } from '../shared/model.js';
import { canTakeWriteback, writebackField, writebackValue } from '../shared/writeback.js';
import { isAdmin } from './accounts.mjs';
import { permitsField } from './policy.mjs';
import { version, recordContext, allowedFile } from './store.mjs';
import { quoteSchema } from '../shared/quote-directory.js';
import { applyQuoteDirectory } from './quote-directory.mjs';

const sourceFields = (schema) =>
  schema.fields.filter((f) => !['heading', 'lookup'].includes(f.type));
export const lookupKeys = (f) => [
  ...new Set(
    [f.display, ...(f.mappings || []).map((m) => m.from), ...(f.referenceFields || [])].filter(
      Boolean,
    ),
  ),
];

function requestedFields(target, node, calculate) {
  const forms = new Map(),
    visible = (f, parent) => f && access(target, node, f, parent) !== 'hide';
  function add(form, key, fields, tables = []) {
    if (!forms.has(form)) forms.set(form, []);
    forms.get(form).push({ key, fields: new Set([key, ...fields, ...tables.map((m) => m.from)].filter(Boolean)), tables });
  }
  function visit(f, scope, parent) {
    if (f.type === 'lookup' && visible(f, parent) &&
        (!quoteSchema(target) || calculate || access(target,node,f,parent) === 'edit')) {
      const mapped = (f.mappings || []).filter(
        (m) => calculate || visible(scope.find((d) => d.id === m.to), parent),
      );
      const tables = (f.tableMappings || []).flatMap((m) => {
        const dest = scope.find((d) => d.id === m.to);
        if (!dest || (!calculate && !visible(dest))) return [];
        return [{ ...m, columns: m.columns.filter((c) =>
          calculate || visible(dest.columns.find((d) => d.id === c.to), dest)) }];
      });
      add(f.source, f.display, [f.catalogFilter?.field, ...mapped.map((m) => m.from), ...(f.referenceFields || [])], tables);
    }
    if (['catalogMatch', 'catalogText'].includes(f.derive?.op) && (calculate || visible(f, parent))) {
      const d = f.derive;
      add(d.catalog, d.match, [d.result]);
    }
    for (const column of f.columns || []) visit(column, f.columns, f);
  }
  for (const f of target.fields) visit(f, target.fields);
  return forms;
}
export function sourcesFor(db, user, target, node, calculate = false, record) {
  const result = {};
  if (user && !target && !isAdmin(user)) return result;
  const requested = target && requestedFields(target, node, calculate);
  const rule = target?.writeback?.enabled && target.writeback;
  const lookup = rule && target.fields.find((f) => f.id === rule.lookup);
  for (const form of db.prepare('SELECT id,published FROM forms WHERE published>0').all()) {
    if (requested && !requested.has(form.id)) continue;
    const latest = version(db, form.id, form.published);
    if (!latest.catalog && !latest.flow.enabled) continue;
    const selectors = requested?.get(form.id);
    const occupancy = user && lookup?.source === form.id && access(target, node, lookup) !== 'hide'
      ? new Map(db.prepare('SELECT target,source FROM writeback_links WHERE field=?').all(rule.field)
        .map((entry) => [entry.target, entry.source]))
      : null;
    const fields = sourceFields(latest).filter(
      (f) => !selectors || selectors.some((choice) => choice.fields.has(f.id)),
    );
    const schema = {
      title: latest.title,
      catalog: latest.catalog,
      flow: { enabled: latest.flow.enabled },
      fields: fields.map((f) => ({
        id: f.id, type: f.type, label: f.label, options: f.options,
        ...(!target && { writebackEligible: writebackField(f) }),
        ...(f.columns && { columns: f.columns.map(({ id, type, label }) => ({ id, type, label })) }),
      })),
    };
    const rows = [];
    // Publication checks need only source definitions. User-facing options always check the bound record version.
    if (user || latest.catalog) {
      const disabled=new Set(db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_jobs'").get()&&latest.catalog
        ?db.prepare('SELECT id FROM quote_directory WHERE enabled=0').all().map(r=>r.id):[]);
      const versions = new Map([[form.published, latest]]);
      for (const row of db
        .prepare('SELECT * FROM records WHERE form=? ORDER BY updated DESC,id')
        .all(form.id)) {
        if(disabled.has(row.id))continue;
        if (!versions.has(row.ver)) versions.set(row.ver, version(db, form.id, row.ver));
        const original = versions.get(row.ver);
        if (
          original.catalog
            ? row.phase !== 'stored'
            : !original.flow.enabled || !JSON.parse(row.history).some((h) => h.action === '提交')
        )
          continue;
        const ctx = user && recordContext(row, original, user, { db });
        if (user && !ctx?.referenceGrants.length) continue;
        const mappedOnly = target && !quoteSchema(target) && !user?.policies?.[form.id] &&
          ['customers','issuers'].includes(form.id) && ctx?.referenceGrants.some(g => g.id === 'mapped');
        const body = JSON.parse(row.body),
          values = {};
        for (const f of sourceFields(original)) {
          if (!fields.some((d) => d.id === f.id && d.type === f.type)) continue;
          if (
            ctx &&
            ((!mappedOnly && access(original, ctx.node, f) === 'hide') ||
              !permitsField(ctx.referenceGrants, f.id, true))
          )
            continue;
          if (f.type === 'file' && ctx && !permitsField(ctx.fileGrants, f.id, true)) continue;
          if (f.type === 'table') {
            if (!latest.catalog || (!selectors && (!user || !isAdmin(user)))) continue;
            const selected = selectors && new Set(selectors.flatMap((item) => item.tables
              .filter((mapping) => mapping.from === f.id)
              .flatMap((mapping) => mapping.columns.map((col) => col.from))));
            const columns = f.columns.filter((col) =>
              (!selected || selected.has(col.id)) && (!ctx || ((mappedOnly || access(original, ctx.node, col, f) !== 'hide') &&
                permitsField(ctx.referenceGrants, col.id, true))));
            if (columns.length) values[f.id] = (body[f.id] || []).map((r) => ({
              _row: r._row,
              ...Object.fromEntries(columns.map((col) => [col.id, r[col.id] ?? ''])),
            }));
          } else values[f.id] = body[f.id] ?? (f.type === 'file' ? [] : '');
        }
        if (selectors) {
          const allowed = selectors.filter((choice) => Object.hasOwn(values, choice.key));
          for (const key of Object.keys(values))
            if (!allowed.some((choice) => choice.fields.has(key))) delete values[key];
        }
        if (Object.keys(values).length) {
          const occupied = occupancy?.get(row.id);
          const status = occupancy && original.fields.find((f) => f.id === rule.field);
          const unavailable = occupancy && (occupied ? occupied !== record :
            !writebackField(status) || !writebackValue(status, rule.value) || !canTakeWriteback(rule, body[rule.field]));
          rows.push({ id: row.id, version: row.ver, revision: row.rev, values,
            ...(unavailable && { unavailableFor: [lookup.id] }),
          });
        }
      }
    }
    result[form.id] = { schema, rows };
  }
  if (user && quoteSchema(target)) applyQuoteDirectory(db,user,target,node,result,calculate);
  return result;
}
export function referenceView(db, user, schema, values, original, sources) {
  for (const f of schema.fields.filter((f) => f.type === 'lookup' && original._refs?.[f.id])) {
    const linkVisible = Object.hasOwn(values, f.id);
    const ref = original._refs[f.id],
      row = sources[f.source]?.rows.find((r) => r.id === ref.record);
    if (!linkVisible || !row || !Object.hasOwn(row.values, f.display)) {
      delete values[f.id];
      if (values._labels) delete values._labels[f.id];
      for (const m of f.mappings || []) delete values[m.to];
      if (linkVisible) (values._refStatus ||= {})[f.id] = '来源权限已变更';
      continue;
    }
    const fields = {};
    for (const [key, value] of Object.entries(ref.values)) {
      if (!Object.hasOwn(row.values, key)) continue;
      fields[key] = Array.isArray(value) ? value.filter((a) => allowedFile(db, a.id, user)) : value;
    }
    for (const m of f.mappings || []) if (!Object.hasOwn(fields, m.from)) delete values[m.to];
    (values._refs ||= {})[f.id] = { ...ref, values: fields };
    (values._labels ||= {})[f.id] = ref.label;
  }
  return values;
}
