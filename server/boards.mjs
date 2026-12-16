import Decimal from 'decimal.js';
import { quoteSamples, sampleDate, expectedAmounts } from './quote-samples.mjs';
import { boardDefinitions, boardLabels } from '../shared/boards.js';
import { businessTime } from '../shared/participants.js';
import { empty, access } from '../shared/model.js';
import { principal } from './accounts.mjs';
import { grants, permitsField, rowAccess } from './policy.mjs';
import { recordContext, version, fail } from './store.mjs';
import { holdSettlement } from '../shared/quote-amounts.js';
export function matchesWindow(stamp, period, clock) {
  if (!stamp) return false;
  const day = businessTime(stamp).slice(0, 10),
    today = businessTime(clock).slice(0, 10);
  if (period === 'month') return day.slice(0, 7) === today.slice(0, 7);
  const d = new Date(today + 'T00:00:00Z'),
    month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return day >= d.toISOString().slice(0, 10) && day <= today;
}
function matches(row, w, clock) {
  if (w.period && !matchesWindow(row[w.date], w.period, clock)) return false;
  if (w.status && row.status !== w.status) return false;
  if (w.result === 'empty') return !row.result;
  if (w.result === 'known') return !row.result || ['won', 'lost'].includes(row.result);
  return !w.result || row.result === w.result;
}
export function boardRows(db, u, audit = {}) {
  if (!u.directory) u = principal(db, u.id);
  const rows = [],
    versions = new Map(),
    names = new Map(u.directory.map((p) => [p.id, p.name]));
  audit.returned = 0;
  for (const r of db
    .prepare("SELECT * FROM records WHERE form='quote' ORDER BY updated DESC,id")
    .all()) {
    if (!versions.has(r.ver)) versions.set(r.ver, version(db, 'quote', r.ver));
    const schema = versions.get(r.ver),
      relation = rowAccess(r, u);
    const summary = grants(u, 'quote', schema, 'summary', relation);
    if (!summary.length) continue;
    const history = JSON.parse(r.history),
      submitted = history.find((h) => h.action === '提交')?.at;
    if (!submitted) continue;
    if (r.phase === 'draft') {
      audit.returned++;
      continue;
    }
    const ctx = recordContext(r, schema, u, { db }),
      body = JSON.parse(r.body);
    const detailAccess = new Set(
      schema.fields.filter((f) => ctx && access(schema, ctx.node, f) !== 'hide').map((f) => f.id),
    );
    const readable = new Set(
      schema.fields
        .filter((f) => permitsField(summary, f.id, detailAccess.has(f.id)))
        .map((f) => f.id),
    );
    const exporters = grants(u, 'quote', schema, 'export', relation);
    const exportFields = new Set(
      [...readable].filter((id) => permitsField(exporters, id, detailAccess.has(id))),
    );
    const data = Object.fromEntries([...readable].map((id) => [id, body[id]]));
    if (r.phase !== 'done' && holdSettlement(schema.flow)) {
      delete data.result;
      delete data.deal;
    }
    const type = schema.fields
      .find((f) => f.id === 'projectType')
      ?.options?.find((o) => o.id === data.projectType)?.label;
    rows.push({
      ...data,
      readable,
      exportFields,
      detailAccess,
      customerKey: data.customer,
      customer: (readable.has('customer') && body._labels?.customer) || data.customerShort || '',
      ownerKey: data.owner,
      owner: names.get(data.owner) || '',
      projectTypeKey: data.projectType,
      projectType: type || '',
      creator: ctx?.metadata('sysCreator') ? names.get(r.owner) || '' : '受限',
      submitted,
      updated: r.updated,
      updatedMonth: businessTime(r.updated).slice(0, 7),
      status: r.phase,
    });
  }
  return rows;
}
export function summarize(cards, rows, filters = {}, clock = new Date()) {
  const names = { customer: 'customerKey', owner: 'ownerKey', projectType: 'projectTypeKey' };

  const can = (r, id) =>
    !id || !r.readable || ['creator', 'updatedMonth'].includes(id) || r.readable.has(id);
  return cards.map((card) => {
    if (card.kind === 'issue') return { ...card };
    const items = rows.filter(
      (r) =>
        Object.entries(names).every(
          ([k, key]) => !filters[k] || card.ignoreFilters?.includes(k) || r[key] === filters[k],
        ) &&
        can(r, card.measure) &&
        can(r, card.group) &&
        (!card.where.result || can(r, 'result')) &&
        matches(r, card.where, clock),
    );
    if (card.kind === 'detail') {
      const visible = items.filter((r) => !r.detailAccess || r.detailAccess.has('result'));
      return {
        ...card,
        count: visible.length,
        rows: visible.map((r) =>
          Object.fromEntries(
            card.columns.map((k) => [
              k,
              !r.detailAccess || k === 'creator' || r.detailAccess.has(k) ? (r[k] ?? '') : '受限',
            ]),
          ),
        ),
      };
    }
    const totals = new Map();
    let sum = new Decimal(0);
    for (const row of items) {
      const amount = new Decimal(empty(row[card.measure]) ? 0 : row[card.measure]);
      sum = sum.plus(amount);
      if (card.group) {
        const label = row[card.group] || '未填写',
          series = card.series ? row[card.series] : '',
          key = JSON.stringify([label, series]);
        const value = (totals.get(key)?.value || new Decimal(0)).plus(amount);
        totals.set(key, { label, series, value });
      }
    }
    const groups = [...totals.values()]
      .sort((a, b) =>
        card.group === 'updatedMonth'
          ? a.label.localeCompare(b.label)
          : b.value.cmp(a.value) || a.label.localeCompare(b.label),
      )
      .map((g) => ({ ...g, value: g.value.toFixed() }));
    const exportAllowed =
      !!card.export &&
      items.every(
        (r) =>
          !r.exportFields ||
          (r.exportFields.has(card.measure) &&
            (!card.where.result || r.exportFields.has('result'))),
      );
    return { ...card, export: exportAllowed, count: items.length, value: sum.toFixed(), groups };
  });
}
function options(rows, key, text) {
  return [
    ...new Map(
      rows.filter((r) => r[key]).map((r) => [r[key], { id: r[key], label: r[text] || r[key] }]),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label, 'zh'));
}
export function registerBoards(app, db, clock = () => new Date()) {
  const allowedSummaries = (req) => {
    const latest = db.prepare("SELECT published FROM forms WHERE id='quote'").get();
    const schema = version(db, 'quote', latest.published);
    const summaries = grants(req.user, 'quote', schema, 'summary');
    if (!summaries.length) fail(403, '没有报价看板汇总权限');
    return { schema, summaries };
  };
  app.get('/api/quote-reconciliation', (req, res) => {
    allowedSummaries(req);
    const cards = Object.values(boardDefinitions).flatMap((b) =>
      summarize(b.cards, quoteSamples, {}, new Date(sampleDate)),
    );
    const checks = expectedAmounts.map(([id, title, expected]) => {
      const card = cards.find((c) => c.id === id);
      const actual =
        card.kind === 'detail'
          ? Decimal.sum(0, ...card.rows.map((r) => r.deal || 0)).toFixed()
          : card.value;
      return {
        id,
        title,
        expected,
        actual,
        difference: new Decimal(actual).minus(expected).toFixed(),
      };
    });
    res.json({ at: sampleDate, rows: quoteSamples, checks });
  });
  const load = (req) => {
    const def = boardDefinitions[req.params.id];
    if (!def || !Object.hasOwn(boardDefinitions, req.params.id)) fail(404, '看板不存在');
    const { schema, summaries } = allowedSummaries(req);
    const audit = {},
      canExport = grants(req.user, 'quote', schema, 'export').length > 0;
    const at = clock();
    const rows = boardRows(db, req.user, audit),
      data = summarize(def.cards, rows, req.query, at);
    const base = data.find(c => c.id === 'month-won' || c.id === 'year-won');
    const [comparison] = summarize([{
      ...base, id: 'won-closed', title: req.params.id === 'monthly' ? '本月仅中标成交' : '过去一年仅中标成交',
      where: { ...base.where, result: 'won', status: 'done' },
    }], rows, req.query, at);
    comparison.original = base.value;
    comparison.difference = new Decimal(base.value).minus(comparison.value).toFixed();
    if (!canExport) for (const c of [...data,comparison]) c.export = false;
    return {
      def,
      comparison,
      rows,
      data,
      audit,
      at,
      global: summaries.some((g) => g.scope === 'all' && g.fieldMode === 'all'),
    };
  };
  app.get('/api/boards/:id', (req, res) => {
    const { def, rows, data, audit, at, global, comparison } = load(req);
    res.json({
      title: def.title,
      source: def.source,
      returned: audit.returned,
      scope: global ? '全部已提交报价' : '本人可见的报价与字段',
      at: at.toISOString(),
      cards: data,
      comparison,
      options: {
        customer: options(rows, 'customerKey', 'customer'),
        owner: options(rows, 'ownerKey', 'owner'),
        projectType: options(rows, 'projectTypeKey', 'projectType'),
      },
    });
  });
  app.get('/api/boards/:id/export/:card', (req, res) => {
    const { data, comparison } = load(req),
      card = [...data, comparison].find((c) => c.id === req.params.card);
    if (!card?.export) fail(403, '原组件未开启数据导出');
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition':
        "attachment; filename*=UTF-8''" + encodeURIComponent(card.title + '.csv'),
    });
    res.send('\uFEFF指标,金额（元）\r\n' + card.title + ',' + card.value + '\r\n');
  });
}
