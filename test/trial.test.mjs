import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../server/main.mjs';
import { installContract } from '../server/a1-definition.mjs';
import { openStore, version } from '../server/store.mjs';
import { enableFixtures, fixturePassword } from './trial-accounts.mjs';
import { addQuoteDetails, canAddQuoteDetails } from '../shared/quote-details.js';
import { diffLines, variance, defaultReview, reviewId } from '../shared/quote-control.js';
import { businessTime } from '../shared/participants.js';
import { traceModel } from '../shared/quote-trace.js';

async function site(t, { setup = false, clock, recordClock, legacyContract = false } = {}) {
  const db = openStore(':memory:', { installContractRegistration: !legacyContract });
  if (!setup) enableFixtures(db);
  const server = createApp(db, undefined, { clock, recordClock }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port + '/api';
  async function client(id, password = fixturePassword) {
    let cookie = '';
    async function request(path, method = 'GET', body) {
      const res = await fetch(origin + path, {
        method,
        headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return res;
    }
    async function call(path, method = 'GET', body, status = 200) {
      const res = await request(path, method, body),
        result = await res.json();
      assert.equal(
        res.status,
        status,
        path + ' ' + (result.message || '') + ' ' + (result.issues || []).join('、'),
      );
      return result;
    }
    if (id) await call('/auth/login', 'POST', { id, password });
    return { call, request };
  }
  return { db, client };
}
const intent = (values, action = 'submit') => ({ action, values, requestId: randomUUID() });
const quote = (client, project, customer = 'client_a', more = {}) =>
  client.call(
    '/records',
    'POST',
    {
      ...intent({
        project,
        projectType: 'assembly',
        customer,
        issuer: 'issuer_a',
        estimator: 'cost',
        approver: 'approval',
        ...more,
      }),
      form: 'quote',
      version: 2,
    },
    201,
  );
const act = (client, row, action, values = {}, extra = {}, status = 200) =>
  client.call(
    '/records/' + row.id,
    'PATCH',
    { ...intent(values, action), rev: row.rev, ...extra },
    status,
  );
const contract = (no, ref = '') => ({
  hasQuote: ref ? 'yes' : 'no',
  quoteRef: ref,
  buyer: 'client_a',
  supplier: 'issuer_a',
  salesManager: 'sales',
  contractNo: no,
  signedAt: '2026-12-11T09:30',
  description: '隔离试用合同',
});
const registration = (values, version = 1) => ({ form: 'a1-contract', version, ...intent(values) });
const grantsDoc = (admin) => admin.call('/forms/quote/rights');
const setGrants = (admin, d, groups) =>
  admin.call('/forms/quote/rights', 'PUT', { rev: d.rev, groups });
const group = (id, actions, extra = {}) => ({
  id,
  name: id,
  scope: 'all',
  roles: [],
  members: [],
  departments: [],
  everyone: false,
  actions,
  fieldMode: 'all',
  fields: [],
  ...extra,
});
const metrics = (board) =>
  Object.fromEntries(board.cards.filter((c) => c.kind === 'metric').map((c) => [c.id, c.value]));

test('报价试用仅启用原始岗位，保护密码、停用账号、手改档案和设计草稿', async (t) => {
  const { db, client } = await site(t, { setup: true });
  const admin = await client();
  await admin.call('/auth/setup', 'POST', { password: randomUUID() }, 201);
  const list = await admin.call('/members');
  const password = randomUUID();
  for (const [id, change] of [['cost2', { active: false }], ['sales', { password }], ['tech', { name: '已修改' }]])
    await admin.call('/members/' + id, 'PUT', { ...list.find((p) => p.id === id), ...change });
  const sales = await client('sales', password);
  const activate = (actor, status) => actor.call('/members/quote-trial', 'POST', {}, status);
  await activate(sales, 403);
  const customer = await admin.call('/records/client_c');
  await act(admin, customer, 'submit', { short: '自定义简称' });
  const draft = await admin.call('/forms/issuers/draft');
  draft.schema.description = '未发布资料';
  await admin.call('/forms/issuers/draft', 'PUT', draft);
  const result = await activate(admin);
  assert.deepEqual(result.catalogs.map((c) => c.updated), [2, 0]);
  assert.equal(result.accounts.length, 8);
  assert.equal(result.accounts.some((p) => ['admin', 'sales', 'tech', 'cost2'].includes(p.id)), false);
  assert.equal((await admin.call('/records/client_c')).values.short, '自定义简称');
  assert.equal((await admin.call('/forms/issuers/draft')).schema.description, '未发布资料');
  assert.equal((await admin.call('/members')).find((p) => p.id === 'cost2').active, false);
  assert.equal((await admin.call('/members')).some((p) => p.id.startsWith('a1') && p.ready), false);
  assert.equal((await activate(admin)).accounts.length, 0);
  await client('sales', password);
  assert.equal(db.prepare("SELECT count(*) n FROM serials").get().n, 0);
});

test('报价试用不同会话办理两种退回及中标丢标，核对历史、审批互斥和看板', async (t) => {
  const { db, client } = await site(t, { setup: true });
  const admin = await client();
  await admin.call('/auth/setup', 'POST', { password: randomUUID() }, 201);
  const path = '/members/quote-trial';
  const { accounts, catalogs } = await admin.call(path, 'POST', {});
  assert.deepEqual(catalogs.map((c) => c.updated), [3, 2]);
  assert.equal(accounts.length, 11);
  assert.equal(new Set(accounts.map((p) => p.password)).size, accounts.length);
  assert.equal((await admin.call(path, 'POST', {})).accounts.length, 0);
  const users = {};
  for (const { id, password } of accounts) users[id] = await client(id, password);
  const customer = await admin.call('/records/client_a');
  assert.equal(customer.values.customerCode, 'DEMO-C01');
  assert.match(customer.values.contacts[0].contacts_email, /@example\.invalid$/);
  assert.equal((await admin.call('/records/issuer_b')).values.issuerCode, 'DEMO-Q02');
  await act(admin, customer, 'submit', { customerCode: 'DEMO-C02' }, {}, 422);
  const { review, approval, approval2 } = users;
  for (const won of [true, false]) {
    const sales = won ? users.sales : users.sales2;
    const cost = won ? users.cost : users.cost2;
    const approve = won ? approval : approval2;
    let r = await quote(sales, won ? '试用甲' : '试用乙', won ? 'client_a' : 'client_b', {
      issuer: won ? 'issuer_a' : 'issuer_b', estimator: won ? 'cost' : 'cost2',
      approver: won ? 'approval' : 'approval2', projectType: won ? 'sheet' : 'assembly',
    });
    const id = r.id;
    const url = '/records/' + id;
    const raw = () => JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(id).body);
    const number = raw().quoteNo;
    assert.equal(raw().owner, won ? 'sales' : 'sales2');
    assert.equal(raw().customerShort, won ? '云川装备' : '星桥制造');
    const pending = async (actor, node) => {
      const d = await actor.call(url);
      assert.equal(d.canAct, true);
      assert.equal(d.node, node);
      assert.ok((await actor.call('/records')).some((line) => line.id === id && line.canAct));
      return d;
    };
    const step = async (actor, node, patch, extra = {}) => {
      r = await act(actor, await pending(actor, node), 'submit', patch, extra);
      assert.equal(raw().quoteNo, number);
    };
    await step(cost, 'cost', { _manual: { total: won ? '8000' : '4800' }, cabinetQty: '2' });
    await step(sales, 'business', { offer: won ? '10000' : '6500' });
    await step(review, 'review', { opinion: won ? 'costIssue' : 'offerIssue' }, { comment: won ? '复核成本' : '复核报价' });
    if (won) {
      await act(sales, r, 'submit', { offer: '1' }, {}, 403);
      await step(cost, 'cost', { _manual: { total: '8400' } });
    } else {
      await act(cost, r, 'submit', { _manual: { total: '1' } }, {}, 403);
    }
    await step(sales, 'business', { offer: won ? '10000' : '6000' });
    assert.equal(raw().profit, won ? '1600' : '1200');
    assert.equal(raw().opinion, undefined);
    await act(review, r, 'submit', {}, {}, 422);
    await step(review, 'review', { opinion: 'ok' });
    const other = won ? approval2 : approval;
    const stale = await pending(other, 'approve');
    await step(approve, 'approve', { approvalOpinion: 'ok' });
    // The other candidate has no residual viewing permission unless separately copied.
    assert.equal((await other.call('/records')).some((line) => line.id === id && line.canAct), false);
    await act(other, stale, 'submit', { approvalOpinion: 'ok' }, {}, 403);
    const followups = [{ _row: 'visit', followAt: '2026-12-15T09:00:00', followNote: '已跟进' }];
    const saved = await act(sales, await pending(sales, 'track'), 'save', { followups });
    await act(sales, saved, 'submit', { result: won ? 'won' : 'lost' }, {}, 422);
    await step(sales, 'track', won ? { result: 'won', deal: '9600' }
      : { result: 'lost', deal: '0', lossReason: '客户选择其他方案' });
    const final = await sales.call(url);
    assert.equal(final.phase, 'done');
    assert.equal(final.canAct, false);
    assert.equal(final.values.followups[0].followNote, '已跟进');
    assert.ok(raw().closedAt);
    assert.equal(raw().orderStatus, '未下单');
    const steps = final.history.filter((h) => h.action === '提交');
    assert.deepEqual(steps.map((h) => h.from), [
      'start', 'cost', 'business', 'review', ...(won ? ['cost'] : []), 'business', 'review', 'approve', 'track',
    ]);
    assert.equal(steps[3].to, won ? 'cost' : 'business');
  }
  const month = await review.call('/boards/monthly');
  assert.deepEqual(metrics(month), { 'month-offer': '16000', 'month-won': '9600', 'month-lost': '6000' });
  const year = metrics(await review.call('/boards/analysis'));
  assert.equal(year['year-offer'], '16000');
  assert.equal(year['year-open'], '0');
  assert.equal(db.prepare("SELECT count(*) n FROM records WHERE form='quote' AND phase='done'").get().n, 2);
});

async function detailSite(t, rule, amountRules) {
  const { db, client } = await site(t);
  const [admin, sales, cost, review, approval] = await Promise.all(
    ['admin', 'sales', 'cost', 'review', 'approval'].map((id) => client(id)));
  const old = await quote(sales, '沿用旧版');
  const draft = await admin.call('/forms/quote/draft');
  const schema = addQuoteDetails(draft.schema);
  if (rule) schema.flow.dealReview = rule;
  if (amountRules) schema.flow.amountRules = amountRules;
  assert.equal(canAddQuoteDetails(schema), false);
  const result = await admin.call('/forms/quote/publish', 'POST', { rev: draft.rev, schema });
  assert.equal(result.published, 3);
  assert.deepEqual(version(db, 'quote', 2), draft.schema);
  assert.deepEqual(result.schema.flow.edges, draft.schema.flow.edges);
  const record = await sales.call('/records', 'POST', {
    form: 'quote', version: 3, ...intent({ project: '明细报价', projectType: 'sheet',
      customer: 'client_a', issuer: 'issuer_a', estimator: 'cost', approver: 'approval' }),
  }, 201);
  const raw = () => JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(record.id).body);
  const open = (user) => user.call('/records/' + record.id);
  return { admin, sales, cost, review, approval, open, raw, old, db, client };
}
const costRow = (_row, qty, price) => ({
  _row, item: '柜体' + _row, spec: '800×600×2000', cabinetType: 'contract_option_0',
  unit: 'contract_option_7', qty, price,
});
const offerRow = (_row, offerQty, offerPrice) => ({
  _row, offerItem: '对客产品' + _row, offerUnit: 'contract_option_7', offerQty, offerPrice,
});

test('1E-3 成本与商务明细独立，先加后取整，两次审核退回重算并重新批准', async (t) => {
  const { sales, cost, review, approval, open, raw, old } = await detailSite(t);
  const number = raw().quoteNo;
  const initial = await open(cost);
  const lines = [costRow('c1', '2', '1000.20'), costRow('c2', '1', '299.6')];
  const offerLines = [offerRow('s1', '2', '1500.15'), offerRow('s2', '1', '499.2')];
  await act(cost, initial, 'submit', { lines: [{ ...lines[0], subtotal: '8' }], cabinetQty: '2' }, {}, 403);
  await act(cost, initial, 'submit', { lines, cabinetQty: '2', _manual: { total: '1' } }, {}, 422);
  await act(cost, initial, 'submit', { lines: [{ ...lines[0], unit: 'contract_option_1' }], cabinetQty: '2' }, {}, 422);
  await act(cost, initial, 'submit', { lines: [{ ...lines[0], qty: '' }], cabinetQty: '2' }, {}, 422);
  await act(cost, initial, 'submit', { lines, cabinetQty: '2' });
  assert.deepEqual(raw().lines.map((r) => r.subtotal), ['2000.4', '299.6']);
  assert.equal(raw().lines[0].internalNo, 'X');
  const business = await open(sales);
  assert.equal(business.values.lines, undefined);
  assert.equal(business.values.total, '2300');
  await act(sales, business, 'submit', { lines: [], offerLines }, {}, 403);
  await act(sales, business, 'submit', { offerLines, offer: '2' }, {}, 403);
  await act(sales, business, 'submit', { offerLines, _manual: { offer: '2' } }, {}, 422);
  await act(sales, business, 'submit', { offerLines: [offerRow('s1', '1', '')] }, {}, 422);
  await act(sales, business, 'submit', { offerLines });
  assert.deepEqual(raw().offerLines.map((r) => r.offerSubtotal), ['3000.3', '499.2']);
  assert.equal(raw().offer, '3500');
  assert.equal(raw().profit, '1200');
  const reading = await open(review);
  assert.equal(reading.values.lines, undefined);
  assert.equal(reading.values.offerLines.length, 2);
  await act(review, reading, 'submit', { opinion: 'ok', offerLines: [] }, {}, 403);
  await act(review, reading, 'submit', { opinion: 'costIssue' }, { comment: '核实成本单价' });
  const redo = await open(cost);
  assert.equal(redo.values.lines[1].price, '299.6');
  assert.equal(redo.values.offerLines, undefined);
  await act(cost, redo, 'submit', { lines: [{ _row: 'c1', price: '1050.2' }, { _row: 'c2' }] });
  const confirm = await open(sales);
  assert.equal(confirm.node, 'business');
  assert.equal(confirm.values.total, '2400');
  assert.equal(confirm.values.offer, '3500');
  assert.equal(confirm.values.profit, '1100');
  assert.equal(confirm.values.offerLines[1].offerItem, '对客产品s2');
  await act(sales, confirm, 'submit', {});
  assert.equal(raw().opinion, undefined);
  await act(review, await open(review), 'submit', { opinion: 'offerIssue' }, { comment: '修订报价' });
  await act(sales, await open(sales), 'submit', { offerLines: [
    { _row: 's1', offerPrice: '1400.15' }, { _row: 's2' },
  ] });
  const again = await open(review);
  assert.equal(again.values.offer, '3300');
  assert.equal(again.values.profit, '900');
  assert.equal(again.values.quotedRate, '137.5');
  assert.equal(again.values.opinion, undefined);
  await act(review, again, 'submit', {}, {}, 422);
  await act(review, again, 'submit', { opinion: 'ok' });
  const approve = await open(approval);
  assert.equal(approve.values.offerLines[0].offerSubtotal, '2800.3');
  assert.equal(approve.values.total, '2400');
  assert.equal(approve.values.lines, undefined);
  assert.deepEqual(approve.history.flatMap((h) => h.changes || []).filter((c) => c.amount)
    .map((c) => [c.field, c.from, c.to]), [
      ['total', null, '2300'], ['offer', null, '3500'], ['total', '2300', '2400'], ['offer', '3500', '3300'],
    ]);
  await act(approval, approve, 'submit', { approvalOpinion: 'ok' });
  const tracking = await open(sales);
  assert.equal(tracking.node, 'track');
  assert.equal(tracking.values.offerLines[0].offerPrice, '1400.15');
  assert.equal(raw().quoteNo, number);
  assert.equal(metrics(await review.call('/boards/monthly'))['month-offer'], '3300');
  await act(cost, old, 'submit', { cabinetQty: '1', _manual: { total: '400' } });
  await act(sales, await sales.call('/records/' + old.id), 'submit', { offer: '600' });
  assert.equal((await review.call('/records/' + old.id)).values.profit, '200');
});

test('1E-3 空表手填、增删行与暂存，旧覆写失效，正复核仍优先', async (t) => {
  const { sales, cost, review, open, raw } = await detailSite(t);
  const c = await open(cost);
  await act(cost, c, 'submit', { cabinetQty: '1' }, {}, 422);
  const hand = await act(cost, c, 'save', { cabinetQty: '1', _manual: { total: '999' } });
  await act(cost, hand, 'submit', { lines: [costRow('a', '2.5', '0.1'), costRow('b', '3', '')] });
  assert.equal(raw().total, '0.25');
  assert.equal(raw()._manual.total, undefined);
  const saved = await act(sales, await open(sales), 'save', { _manual: { offer: '120.5' } });
  assert.equal(saved.values.offer, '121');
  await act(sales, saved, 'save', { offerLines: [offerRow('a', '1', '0.1'), offerRow('b', '3', '20.13')] });
  const edited = await open(sales);
  assert.equal(edited.values.offer, '60');
  assert.equal(edited.values._manual?.offer, undefined);
  await act(sales, edited, 'save', { offerLines: [{ _row: 'b' }] });
  assert.equal(raw().offerLines[0].offerSubtotal, '60.39');
  const cleared = await act(sales, await open(sales), 'save', { offerLines: [] });
  assert.equal(cleared.values.offer, '');
  await act(sales, cleared, 'submit', {}, {}, 422);
  await act(sales, cleared, 'submit', { recheck: '100', _manual: { offer: '180', profit: '78', quotedRate: '178' } });
  assert.equal(raw().profit, '78');
  await act(review, await open(review), 'submit', { opinion: 'costIssue' });
  await act(cost, await open(cost), 'submit', { lines: [costRow('a', '1', '88')] });
  assert.equal(raw()._manual.profit, undefined);
  assert.equal(raw()._manual.quotedRate, undefined);
  assert.equal(raw().profit, '80');
  assert.equal(raw().quotedRate, '180');
  await act(sales, await open(sales), 'save', { recheck: '0', _manual: { profit: '45' } });
  await act(sales, await open(sales), 'submit', { offerLines: [offerRow('y', '2', '110')] });
  assert.equal(raw().profit, '132');
  assert.equal(raw().quotedRate, '250');
  assert.equal(raw()._manual.offer, undefined);
  assert.equal(raw()._manual.profit, undefined);
});

test('1E-4 两次退回后只在最终批准时生成一版，三个出口按字段和岗位隔离', async (t) => {
  const { sales, cost, review, approval, open, db, client, admin } = await detailSite(t);
  const first = await open(cost);
  const path = '/records/' + first.id + '/quotation/1/';
  const issues = () => db.prepare('SELECT * FROM quote_documents WHERE record=?').all(first.id);
  const noDocument = async () => {
    assert.equal(issues().length, 0);
    assert.equal((await open(sales)).quotation, undefined);
    await sales.call(path + 'preview', 'GET', undefined, 403);
  };
  const internal = /标记|成本|毛利|利润|内部|核算|审批|审核|复核|评审|退回|草案|2399\.66|2599\.66|4100|4,100/;
  await act(cost, first, 'submit', { cabinetQty: '2', costNote: '成本标记',
    lines: [{ ...costRow('a', '2', '1199.83'), item: '内部物料标记' }] });
  const offerLines = [{ ...offerRow('one', '2', '1800.15'), offerCode: '内部编码标记',
    offerLineNote: '不能发布的行备注标记', offerItem: '主柜 <A&B>', offerSpec: '800×600×2000' },
    { ...offerRow('two', '1', '499.2'), offerItem: '=1+2' }];
  await act(sales, await open(sales), 'submit', { offerLines, offerNote: '草案标记', _manual: { profit: '777' } });
  await act(review, await open(review), 'submit', { opinion: 'costIssue' }, { comment: '成本退回标记' });
  await noDocument();
  await act(cost, await open(cost), 'submit', { lines: [{ _row: 'a', price: '1299.83' }] });
  await act(sales, await open(sales), 'submit', {});
  await act(review, await open(review), 'submit', { opinion: 'offerIssue' }, { comment: '报价退回标记' });
  await noDocument();
  await act(sales, await open(sales), 'submit', { offerLines: [{ _row: 'one', offerPrice: '1400.15' }, { _row: 'two' }] });
  await act(review, await open(review), 'submit', { opinion: 'ok' }, { comment: '内部评审标记', print: true });
  const before = await open(approval);
  await act(approval, before, 'submit', { approvalOpinion: 'no' }, {}, 422);
  await noDocument();
  const token = { requestId: randomUUID() };
  const approved = await act(approval, before, 'submit', { approvalOpinion: 'ok' }, token);
  assert.equal(approved.quotation.edition, 1);
  await act(approval, before, 'submit', { approvalOpinion: 'ok' }, token);
  assert.equal(issues().length, 1);
  const stored = issues()[0].snapshot;
  assert.doesNotMatch(stored, internal);
  const q = JSON.parse(stored);
  assert.deepEqual(Object.keys(q).sort(), ['customer', 'date', 'edition', 'issuer', 'lines', 'number', 'project', 'rounding', 'sum', 'total']);
  assert.deepEqual(q.lines[0], { name: '主柜 <A&B>', spec: '800×600×2000', unit: '台', qty: '2', price: '1400.15', subtotal: '2800.3' });
  assert.deepEqual([q.sum, q.rounding, q.total], ['3299.5', '0.5', '3300']);
  for (const actor of [sales, review, approval, admin]) assert.deepEqual((await open(actor)).quotation, approved.quotation);
  for (const actor of [cost, await client('observer'), await client('sales2')]) {
    for (const format of ['preview', 'pdf', 'xlsx']) await actor.call(path + format, 'GET', undefined, 403);
  }
  const preview = await (await sales.request(path + 'preview')).text();
  assert.doesNotMatch(preview, internal);
  assert.match(preview, /3,300\.00/);
  assert.match(preview, /主柜 &lt;A&amp;B&gt;/);
  assert.match(preview, /@page\{size:A4/);
  assert.equal((await sales.request(path + 'preview', 'HEAD')).status, 200);
  const pdf = await sales.request(path + 'pdf');
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const file = await sales.request(path + 'xlsx');
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-disposition'), /V1.xlsx/);
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()));
  assert.equal(workbook.worksheets.length, 1);
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.getCell('B9').value, '主柜 <A&B>');
  assert.equal(sheet.getCell('B10').value, '=1+2');
  assert.equal(sheet.getCell('B10').formula, undefined);
  assert.equal(sheet.getCell('G9').value, 2800.3);
  assert.equal(sheet.getCell('E13').value, 3300);
  assert.doesNotMatch(JSON.stringify(sheet.getSheetValues()), internal);
  const permissions = await grantsDoc(admin);
  await setGrants(admin, permissions, permissions.groups.map((g) => g.id === 'participants' ?
    { ...g, actions: g.actions.filter((a) => a !== 'export') } : g));
  await sales.call(path + 'preview', 'GET', undefined, 403);
  assert.equal((await open(sales)).quotation, undefined);
});

test('1E-4 批准后回退禁用旧版、复批换版、跟踪和结案保留批准值，空明细按总价出单', async (t) => {
  const { sales, cost, review, approval, open, db } = await detailSite(t);
  const c = await open(cost);
  const path = '/records/' + c.id + '/quotation/';
  await act(cost, c, 'submit', { cabinetQty: '1', _manual: { total: '4321' } });
  const sign = async (offer) => {
    await act(sales, await open(sales), 'submit', { _manual: { offer } });
    await act(review, await open(review), 'submit', { opinion: 'ok' });
    await act(approval, await open(approval), 'submit', { approvalOpinion: 'ok' });
  };
  await sign('5500');
  const first = await open(sales);
  assert.equal(first.quotation.edition, 1);
  await act(sales, first, 'back', {}, { target: 'business' });
  for (const format of ['preview','xlsx','pdf']) await sales.call(path + '1/' + format, 'GET', undefined, 403);
  assert.equal((await open(sales)).quotation, undefined);
  await sign('5300');
  for (const format of ['preview','xlsx','pdf']) await sales.call(path + '1/' + format, 'GET', undefined, 409);
  const tracking = await open(sales);
  assert.equal(tracking.quotation.edition, 2);
  await act(sales, tracking, 'submit', { result: 'won', deal: '5199' });
  assert.equal((await open(sales)).quotation.total, '5300');
  const paper = await (await sales.request(path + '2/preview')).text();
  assert.match(paper, /5,300\.00/);
  assert.doesNotMatch(paper, /5,199|5,500|4,321|明细合计|跟踪/);
  assert.equal(db.prepare('SELECT count(*) n FROM quote_documents WHERE revoked_rev IS NULL').get().n, 1);
});

const rule6 = { ...defaultReview, enabled: true, limit: '10' };
async function signed6(t, rule = rule6) {
  const env = await detailSite(t, rule);
  const { sales, cost, review, approval, open } = env;
  await act(cost, await open(cost), 'submit', { lines:[costRow('c1','2','1000')], cabinetQty:'2' });
  const issue = async (offerLines) => {
    await act(sales, await open(sales), 'submit', { offerLines });
    await act(review, await open(review), 'submit', { opinion:'ok' });
    await act(approval, await open(approval), 'submit', { approvalOpinion:'ok' });
    return open(sales);
  };
  return { ...env, issue };
}

test('1E-6 退回逐行改价、版本追溯、发送去重和旧版反馈', async (t) => {
  const {sales, review, cost, open, issue, client} = await signed6(t);
  const first = await open(sales);
  const path = '/records/' + first.id, log = path + '/quote-log';
  const initial = [offerRow('a','2','3500'), offerRow('b','1','1200'), offerRow('c','1','2000')];
  const draft = await act(sales, first, 'save', {offerLines:initial});
  assert.equal(draft.quoteLog, undefined);
  const id = randomUUID();
  for (let i = 0; i < 2; i++) await act(sales, draft, 'submit', {offerLines:initial},{requestId:id});
  await act(review, await open(review), 'submit', {opinion:'offerIssue'},{comment:'内部改价意见'});
  const changed = [initial[2],offerRow('a','2','3400'),offerRow('d','1','1200')];
  const v1 = await issue(changed);
  assert.equal(v1.quoteLog.canRecord,true);
  const audit = await sales.call(log);
  assert.deepEqual(audit.revisions.map(r=>r.offer),['10200','10000']);
  assert.equal(audit.editions[0].seq,2);
  const pairs = diffLines(...audit.revisions.map(r=>r.offerLines));
  assert.deepEqual(pairs.map(p=>p.kind),['未变','修改','新增','删除']);
  assert.deepEqual(pairs[1].changed,['offerPrice','offerSubtotal']);
  assert.equal(pairs[1].before.offerPrice,'3500');
  assert.equal(pairs[1].after.offerSubtotal,'6800');
  assert.doesNotMatch(JSON.stringify(audit), /内部改价意见|profit|dealRate/);
  for (const actor of [cost,await client('sales2')]) await actor.call(log,'GET',undefined,403);
  const send = {kind:'send',recipient:'测试采购',channel:'手动邮件',format:'PDF',edition:1,rev:v1.rev,
    requestId:randomUUID(),happened:businessTime().slice(0,16)};
  await review.call(log,'POST',send,403);
  await sales.call(log,'POST',{...send,happened:'2000-01-01T10:00'},422);
  await sales.call(log,'POST',{...send,happened:'2999-01-01T10:00'},422);
  const posted = await sales.call(log,'POST',send,201);
  assert.deepEqual(await sales.call(log,'POST',send,201),posted);
  await sales.call(log,'POST',{...send,channel:'变更渠道'},409);
  const follow = {kind:'feedback',outcome:'议价',sendId:posted.id,edition:1,rev:v1.rev,
    requestId:randomUUID(),happened:send.happened,note:'客户建议另报'};
  await sales.call(log,'POST',{...follow,sendId:'unknown'},422);
  await sales.call(log,'POST',{...follow,happened:'2000-01-01T10:00'},422);
  await sales.call(log,'POST',follow,201);
  assert.equal((await open(sales)).updated,v1.updated);
  await act(sales,v1,'back',{},{target:'business'});
  assert.ok((await sales.call(log)).editions[0].revoked);
  await sales.call(log,'POST',{...send,requestId:randomUUID()},403);
  const v2 = await issue([offerRow('a','2','3300'),initial[2],changed[2]]);
  assert.equal(v2.quotation.total,'9800');
  await sales.call(log,'POST',{...send,rev:v2.rev,requestId:randomUUID()},409);
  await sales.call(log,'POST',{...follow,rev:v2.rev,edition:2,requestId:randomUUID()},422);
  await sales.call(log,'POST',{...follow,rev:v2.rev,requestId:randomUUID(),note:'补记旧版回信'},201);
  const end = await sales.call(log);
  assert.deepEqual(end.revisions.map(r=>r.offer),['10200','10000','9800']);
  assert.deepEqual(end.editions.map(v=>[v.seq,v.total,!!v.revoked]),[[2,'10000',true],[3,'9800',false]]);
  assert.deepEqual([end.sends,end.feedback,end.events[0].parent],[1,2,posted.id]);
  assert.equal(end.events[0].edition,1);
  const preview = await (await sales.request(path + '/quotation/2/preview')).text();
  assert.match(preview,/9,800\.00/);
  assert.doesNotMatch(preview,/测试采购|客户建议另报|内部改价意见|补记旧版回信/);
});

test('1E-6 旧附件和改价历史按现有字段与附件权限重新授权', async t => {
  const {sales,review,admin,open,client} = await signed6(t);
  const upload = await sales.call('/files','POST',{name:'试算单.txt',data:Buffer.from('隔离样品').toString('base64')},201);
  const item = await open(sales);
  const log = '/records/'+item.id+'/quote-log';
  const file = '/files/'+upload.id;
  await act(sales,item,'submit',{offerFile:[upload],offerLines:[offerRow('i','1','4000')]});
  await act(review,await open(review),'submit',{opinion:'offerIssue'});
  await act(sales,await open(sales),'submit',{offerFile:[],offerLines:[offerRow('i','1','3800')]});
  const original = await review.call(log);
  assert.equal(original.revisions[0].offerFile[0].id,upload.id);
  assert.equal(original.revisions[1].offerFile.length,0);
  assert.equal((await review.request(file)).status,200);
  assert.equal((await (await client('sales2')).request(file)).status,403);
  const grants = await grantsDoc(admin);
  const rights = [group('minimal',['read'],{members:['review','sales'],fieldMode:'list',
    fields:['sysHistory','offer','offerLines','offerItem','offerFile']})];
  const restricted = await setGrants(admin,grants,rights);
  for (const actor of [sales,review]) {
    const logbook = await actor.call(log);
    assert.equal(logbook.contacts,false);
    assert.equal(logbook.revisions[0].offerFile,undefined);
    assert.equal(logbook.revisions[0].offerLines[0].offerPrice,undefined);
    assert.equal(logbook.revisions[0].offerLines[0].offerItem,'对客产品i');
    assert.equal((await actor.request(file)).status,403);
  }
  rights[0].fields=['offer'];
  await setGrants(admin,restricted,rights);
  await review.call(log,'GET',undefined,403);
});

test('1E-6 发布校验拒绝无效阈值和无复批资格的成员', async t => {
  const {admin}=await detailSite(t);
  const d=await admin.call('/forms/quote/draft');
  for (const change of [{limit:'-5'},{limit:'101'},{reviewer:'cost'}]) {
    d.schema.flow.dealReview={...rule6,...change};
    const errors=await admin.call('/forms/quote/publish','POST',{rev:d.rev,schema:d.schema},422);
    assert.match(errors.issues.join(' '),/降价比例|复批/);
  }
  assert.equal((await admin.call('/forms/quote/draft')).rev,d.rev);
});

test('1E-6 低价复批待办独立、退回后重新申请、幂等通过且仅最终成交进账', async t => {
  const {admin,sales,approval,review,open,issue,raw,client} = await signed6(t);
  const v1 = await issue([offerRow('x','2','5000')]);
  const board = async () => (await admin.call('/boards/monthly')).comparison;
  const won = {result:'won',deal:'8000'};
  await act(sales,v1,'submit',won,{},422);
  await act(sales,v1,'submit',won,{dealReason:'首轮降价'});
  const wait = await open(approval);
  assert.equal(wait.node,reviewId);
  assert.equal(wait.canAct,true);
  assert.ok((await approval.call('/records')).some(x=>x.id===v1.id && x.node==='成交价复批' && x.canAct));
  assert.equal(wait.dealReviews[0].delta,'-2000');
  assert.equal(raw().deal,undefined);
  assert.equal(raw().closedAt,undefined);
  assert.equal(wait.quotation.total,'10000');
  assert.equal((await board()).value,'0');
  for (const actor of [sales,admin,review,await client('approval2')])
    await act(actor,wait,'acceptDeal',{},{},403);
  await act(approval,wait,'submit',{},{},403);
  await act(approval,wait,'acceptDeal',{deal:'9000'},{},403);
  await act(approval,wait,'returnDeal',{},{},422);
  await act(approval,wait,'returnDeal',{},{comment:'再协商'});
  assert.equal(raw().result,undefined);
  const back = await open(sales);
  assert.equal(back.node,'track');
  assert.equal(back.dealReviews[0].comment,'再协商');
  assert.equal((await board()).count,0);
  await act(sales,back,'submit',{...won,deal:'8500'},{dealReason:'复议价格'});
  await act(approval,wait,'acceptDeal',{},{},409);
  const current = await open(approval);
  const requestId = randomUUID();
  for (let i=0;i<2;i++) await act(approval,current,'acceptDeal',{},{comment:'同意折扣',requestId});
  const final = await open(sales);
  assert.equal(final.phase,'done');
  assert.equal(final.quotation.total,'10000');
  assert.equal(raw().deal,'8500');
  assert.equal(raw().result,'won');
  assert.ok(raw().closedAt && raw().dealRate);
  assert.deepEqual(final.dealReviews.map(r=>r.resolution),['accepted','returned']);
  const c = await board();
  assert.deepEqual([c.count,c.value,c.difference],[1,'8500','0']);
  const paper = await (await sales.request('/records/'+v1.id+'/quotation/1/preview')).text();
  assert.doesNotMatch(paper,/8,500|同意折扣|复议价格/);
});

test('1E-6 规则边界、方向和按金额指定复批人，原版本不追溯', async t => {
  const fixed = {...rule6,direction:'either',unit:'amount',limit:'100',reviewer:'review'};
  assert.equal(variance(defaultReview,'10000','1'),null);
  assert.equal(variance(rule6,'10000','9000').needsReview,false);
  assert.equal(variance(rule6,'10000','8999.99').needsReview,true);
  assert.equal(variance(rule6,'10000','12000').needsReview,false);
  assert.equal(variance(fixed,'10000','10100').needsReview,false);
  const {sales,review,approval,open,issue,old,admin} = await signed6(t,fixed);
  assert.equal(old.schema.flow.dealReview,undefined);
  const v1=await issue([offerRow('x','1','10000')]);
  await act(sales,v1,'submit',{result:'won',deal:'10101'},{dealReason:'补差'});
  assert.equal((await open(approval)).canAct,false);
  const pending = await open(review);
  assert.equal(pending.canAct,true);
  await act(review,pending,'returnDeal',{},{comment:'确认客户'});
  const done=await act(sales,await open(sales),'submit',{result:'lost',deal:'5',lossReason:'放弃'});
  assert.equal(done.phase,'done');
  const c=(await admin.call('/boards/analysis')).comparison;
  assert.deepEqual([c.original,c.value,c.difference],['5','0','5']);
});

test('独立会话、初始化、兼岗、部门、停用和退出均通过实际登录入口', async (t) => {
  const { client } = await site(t, { setup: true }),
    admin = await client(),
    guest = await client();
  await guest.call('/bootstrap', 'GET', undefined, 401);
  assert.equal((await admin.call('/auth/status')).setup, true);
  const password = randomUUID();
  await admin.call('/auth/setup', 'POST', { password }, 201);
  assert.equal((await admin.call('/auth/status')).setup, false);
  await guest.call('/auth/setup', 'POST', { password }, 409);
  const { accounts } = await admin.call('/members/enable-examples', 'POST', {});
  assert.ok(accounts.length >= 10);
  assert.equal(new Set(accounts.map((m) => m.password)).size, accounts.length);
  assert.deepEqual((await admin.call('/members/enable-examples', 'POST', {})).accounts, []);
  const user = await client('sales', accounts.find((r) => r.id === 'sales').password);
  assert.equal((await user.call('/bootstrap')).user.id, 'sales');
  assert.equal((await admin.call('/bootstrap')).user.id, 'admin');
  await user.call('/members', 'GET', undefined, 403);
  const member = {
    id: 'trial_multi',
    name: '试用兼岗成员',
    department: '试用东区',
    roles: ['sales', 'cost'],
    active: true,
    password,
  };
  await admin.call('/members', 'POST', member);
  const multi = await client(member.id, password);
  assert.deepEqual((await multi.call('/bootstrap')).user.roles, ['sales', 'cost']);
  const row = await quote(user, '兼岗报价', 'client_a', { estimator: member.id });
  assert.equal((await multi.call('/records/' + row.id)).canAct, true);
  assert.ok((await multi.call('/notices')).some((n) => n.record === row.id));
  const m = (await admin.call('/members')).find((p) => p.id === member.id);
  await admin.call('/members/' + m.id, 'PUT', { ...m, department: '试用西区' });
  assert.equal((await multi.call('/bootstrap')).user.department, '试用西区');
  await admin.call('/members/' + m.id, 'PUT', { ...m, active: false }, 409);
  const updated = (await admin.call('/members')).find((p) => p.id === m.id);
  await admin.call('/members/' + m.id, 'PUT', { ...updated, active: false });
  await multi.call('/records/' + row.id, 'GET', undefined, 401);
  await guest.call('/auth/login', 'POST', { id: m.id, password }, 401);
  const reassigned = await act(admin, row, 'reassign', {}, { target: 'cost2' });
  const replacement = await client('cost2', accounts.find((p) => p.id === 'cost2').password);
  assert.equal((await replacement.call('/records/' + row.id)).canAct, true);
  assert.equal(
    (await act(replacement, reassigned, 'submit', { _manual: { total: '80' }, cabinetQty: '2' }))
      .node,
    'business',
  );
  const root = (await admin.call('/members')).find((p) => p.id === 'admin');
  await admin.call('/members/admin', 'PUT', { ...root, active: false }, 422);
  await user.call('/auth/logout', 'POST', {});
  await user.call('/bootstrap', 'GET', undefined, 401);
  assert.equal((await admin.call('/bootstrap')).user.id, 'admin');
});

test('多组取并集，部门与本人范围逐单生效，汇总、审批、附件、导出和历史独立授权', async (t) => {
  const { client } = await site(t),
    [admin, a, b, reader, tech] = await Promise.all(
      ['admin', 'sales', 'sales2', 'observer', 'tech'].map((id) => client(id)),
    );
  const bMember = (await admin.call('/members')).find((p) => p.id === 'sales2');
  await admin.call('/members/sales2', 'PUT', { ...bMember, department: '西区' });
  const doc = await grantsDoc(admin);
  assert.equal(doc.groups.slice(0, 7).length, 7);
  assert.equal(doc.groups.find((g) => g.id === 'tech').fields.length, 23);
  assert.equal(doc.groups.find((g) => g.id === 'full').fields.length, 38);
  const file = await a.call(
    '/files',
    'POST',
    { name: '项目附件.txt', data: Buffer.from('隔离试用').toString('base64') },
    201,
  );
  const x = await quote(a, '东区报价', 'client_a', { files: [file] }),
    y = await quote(b, '西区报价', 'client_b');
  assert.ok((await a.call('/records')).some((r) => r.id === x.id));
  assert.equal(
    (await a.call('/records')).some((r) => r.id === y.id),
    false,
  );
  await b.call('/records/' + x.id, 'GET', undefined, 403);
  assert.equal((await b.request('/files/' + file.id)).status, 403);
  await act(reader, x, 'submit', {}, {}, 403);
  await act(admin, x, 'reassign', {}, { target: 'observer' }, 422);
  const roles = doc.groups.filter((g) => g.id !== 'read');
  roles.push(
    group('east', ['read'], {
      departments: ['业务观察组'],
      scope: 'department',
      fieldMode: 'list',
      fields: ['project'],
    }),
  );
  roles.push(
    group('one', ['read'], {
      members: ['observer'],
      scope: 'department',
      fieldMode: 'list',
      fields: ['quoteNo'],
    }),
  );
  roles.push(group('totalOnly', ['summary'], { members: ['observer'] }));
  await setGrants(admin, doc, roles);
  const p = (await admin.call('/members')).find((r) => r.id === 'observer');
  await admin.call('/members/observer', 'PUT', { ...p, department: '销售服务中心' });
  const now = await grantsDoc(admin);
  now.groups.find((g) => g.id === 'east').departments = ['销售服务中心'];
  await setGrants(admin, now, now.groups);
  const visible = await reader.call('/records/' + x.id);
  assert.equal(visible.values.project, '东区报价');
  assert.equal(visible.values.quoteNo, x.values.quoteNo);
  assert.equal(visible.values.files, undefined);
  assert.equal(visible.values.customer, undefined);
  assert.deepEqual(visible.history, []);
  assert.equal(visible.owner, null);
  assert.equal(visible.canAct, false);
  await reader.call('/records/' + y.id, 'GET', undefined, 403);
  assert.equal((await reader.request('/files/' + file.id)).status, 403);
  assert.equal(
    (await reader.call('/boards/monthly')).cards.find((c) => c.id === 'month-offer').export,
    false,
  );
  assert.equal((await reader.request('/boards/monthly/export/month-offer')).status, 403);
  assert.equal(
    (await tech.call('/notices')).some((n) => n.record === x.id),
    false,
  );
  const cost = await client('cost');
  const notice = (await cost.call('/notices')).find((n) => n.record === x.id);
  assert.ok(notice);
  const latest = await grantsDoc(admin);
  latest.groups.find((g) => g.id === 'participants').roles = latest.groups
    .find((g) => g.id === 'participants')
    .roles.filter((r) => r !== 'cost');
  await setGrants(
    admin,
    latest,
    latest.groups.filter((g) => !['east', 'one'].includes(g.id)),
  );
  await reader.call('/records/' + x.id, 'GET', undefined, 403);
  assert.equal(
    (await cost.call('/notices')).some((n) => n.record === x.id),
    false,
  );
  await cost.call('/notices/' + notice.id + '/read', 'POST', {}, 404);
  assert.equal(
    (await reader.call('/boards/monthly')).cards.find((c) => c.id === 'won-detail').count,
    0,
  );
});

test('A1 用通用设计发布，授权报价及附件快照可重开，空引用、重试、唯一编号和权限变化', async (t) => {
  const { client, db } = await site(t, { legacyContract: true }),
    [admin, a, b, cost] = await Promise.all(
      ['admin', 'sales', 'sales2', 'cost'].map((id) => client(id)),
    );
  const d = await admin.call('/forms/a1-contract/draft'),
    business = version(db, 'quote', 2);
  assert.deepEqual(
    d.schema.tabs.map((v) => v.title),
    ['相关报价', '需方及供方信息', '合同内容'],
  );
  d.schema.fields.find((f) => f.id === 'signedPlace').help = '双方约定的合同签订地';
  const published = await admin.call('/forms/a1-contract/publish', 'POST', {
    rev: d.rev,
    schema: d.schema,
  });
  assert.equal(published.published, 2);
  const orig = await admin.call('/forms/quote/draft');
  const broken = structuredClone(orig.schema);
  broken.fields = broken.fields.filter((f) => f.id !== 'offerFile');
  const invalid = await admin.call(
    '/forms/quote/publish',
    'POST',
    { rev: orig.rev, schema: broken },
    422,
  );
  assert.ok(invalid.issues.some((i) => i.includes('关联展示字段')));
  let x = await quote(a, '甲项目'),
    unrelated = await quote(b, '乙项目', 'client_b');
  const file = await cost.call(
    '/files',
    'POST',
    { name: '试用成本.txt', data: Buffer.from('成本').toString('base64') },
    201,
  );
  x = await act(cost, x, 'submit', { _manual: { total: '80' }, cabinetQty: '2', costFile: [file] });
  x = await act(a, x, 'save', { offer: '100' });
  const live = await a.call('/forms/a1-contract/live'),
    row = live.sources.quote.rows.find((r) => r.id === x.id);
  assert.ok(row);
  assert.equal(
    live.sources.quote.rows.some((r) => r.id === unrelated.id),
    false,
  );
  assert.equal(row.values.offer, '100');
  assert.equal(row.values.costFile[0].id, file.id);
  assert.equal(row.values.briefNote, undefined);
  assert.equal(row.values.project, undefined);
  assert.equal((await a.call('/bootstrap')).sources.quote, undefined);
  await b.call('/records', 'POST', registration(contract('X-拒绝', x.id), 2), 403);
  const payload = registration(contract('X-001', x.id), 2);
  const saved = await a.call('/records', 'POST', payload, 201),
    duplicate = await a.call('/records', 'POST', payload, 201);
  assert.equal(duplicate.id, saved.id);
  assert.equal(db.prepare("SELECT count(*) n FROM records WHERE form='a1-contract'").get().n, 1);
  const snap = saved.values._refs.quoteRef;
  assert.deepEqual(
    [snap.form, snap.record, snap.version, snap.revision],
    ['quote', x.id, 2, x.rev],
  );
  assert.equal(snap.values.total, '80');
  assert.equal(snap.values.offer, '100');
  x = await act(a, x, 'save', { offer: '120' });
  const old = await a.call('/records/' + saved.id);
  assert.equal(old.values._refs.quoteRef.values.offer, '100');
  assert.equal(old.sources.quote.rows.find((r) => r.id === x.id).values.offer, '120');
  assert.equal(
    JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(x.id).body).orderStatus,
    '未下单',
  );
  assert.ok(business.fields.some((f) => f.id === 'orderStatus'));
  const empty = await b.call('/records', 'POST', registration(contract('X-002'), 2), 201);
  assert.equal(empty.phase, 'stored');
  assert.equal(empty.values._refs, undefined);
  await b.call('/records', 'POST', registration({ ...contract('X-003'), hasQuote: 'yes' }, 2), 201);
  await b.call('/records', 'POST', registration(contract(' X-001 '), 2), 422);
  const policy = await grantsDoc(admin);
  const restricted = policy.groups.map((g) =>
    ['participants','close'].includes(g.id)
      ? { ...g, actions: g.actions.filter((a) => !['reference', 'file'].includes(a)) }
      : g,
  );
  restricted.push(
    group('noNumber', ['reference'], { members: ['sales'], fieldMode: 'list', fields: ['offer'] }),
  );
  await setGrants(admin, policy, restricted);
  assert.equal(
    (await a.call('/forms/a1-contract/live')).sources.quote.rows.some((r) => r.id === x.id),
    false,
  );
  const masked = await a.call('/records/' + saved.id);
  assert.equal(masked.values.quoteRef, undefined);
  assert.equal(masked.values._refs, undefined);
  assert.match(masked.values._refStatus.quoteRef, /权限/);
  assert.equal((await a.request('/files/' + file.id)).status, 403);
  await act(a, masked, 'save', {}, {}, 403);
  await a.call('/records', 'POST', registration(contract('X-004', x.id), 2), 403);
  const after = await grantsDoc(admin);
  after.groups.find((g) => g.id === 'noNumber').fields.push('quoteNo');
  await setGrants(admin, after, after.groups);
  const limited = (await a.call('/records/' + saved.id)).values._refs.quoteRef;
  assert.equal(limited.values.offer, '100');
  assert.equal(limited.values.costFile, undefined);
  assert.equal(limited.values.total, undefined);
  const clear = await act(a, saved, 'submit', { hasQuote: 'no' });
  assert.equal(clear.values.quoteRef, '');
  assert.equal(clear.values._refs, undefined);
});

test('12 月三张样单通过实际看板和 CSV 对账，三个全局筛选按组件绑定', async (t) => {
  const clock = () => new Date('2026-12-20T08:00:00Z');
  const { db, client } = await site(t, { clock }),
    admin = await client('admin');
  const insert = db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  for (const [id, result, offer, deal, sub, up, customer, owner, projectType] of [
    ['Q1', 'won', '100', '72', '11-01', '12-02', 'client_a', 'sales', 'sheet'],
    ['Q2', 'lost', '60', '5', '12-04', '12-05', 'client_b', 'sales2', 'assembly'],
    ['Q3', '', '40', '', '11-20', '11-21', 'client_b', 'sales2', 'assembly'],
  ]) {
    const time = (day) => '2026-' + day + 'T04:00:00.000Z',
      phase = result ? 'done' : 'active';
    insert.run(
      id,
      'quote',
      2,
      owner,
      result ? 'done' : 'track',
      result ? null : 'user:' + owner,
      phase,
      JSON.stringify({
        quoteNo: id,
        project: id,
        customer,
        owner,
        projectType,
        result,
        offer,
        deal,
      }),
      JSON.stringify([{ action: '提交', actor: owner, at: time(sub) }]),
      1,
      time(up),
    );
  }
  const check = await admin.call('/quote-reconciliation');
  assert.deepEqual(
    check.checks.map((c) => c.actual),
    ['160', '77', '72', '60', '200', '40'],
  );
  assert.ok(check.checks.every((c) => c.difference === '0'));
  const m = await admin.call('/boards/monthly');
  assert.deepEqual(metrics(m), { 'month-offer': '160', 'month-won': '77', 'month-lost': '60' });
  assert.deepEqual([m.comparison.original,m.comparison.value,m.comparison.difference],['77','72','5']);
  assert.equal((await admin.call('/boards/monthly?customer=client_b')).comparison.value,'72');
  assert.equal((await admin.call('/boards/analysis?customer=client_b')).comparison.value,'0');
  assert.match(await (await admin.request('/boards/monthly/export/won-closed')).text(),/本月仅中标成交,72/);
  const won = m.cards.find((c) => c.id === 'won-detail');
  assert.equal(won.count, 1);
  assert.equal(won.rows[0].deal, '72');
  const yr = metrics(await admin.call('/boards/analysis'));
  assert.equal(yr['year-offer'], '200');
  assert.equal(yr['year-open'], '40');
  for (const c of m.cards.filter((c) => c.export)) {
    const csv = await admin.request('/boards/monthly/export/' + c.id);
    assert.equal(csv.status, 200);
    assert.ok((await csv.text()).endsWith(',' + c.value + '\r\n'));
  }
  assert.deepEqual(
    metrics(await admin.call('/boards/monthly?quoteNo=Q3&customerShort=其他')),
    metrics(m),
  );
  assert.equal(m.cards.find((c) => c.id === 'open-manager').kind, 'issue');
  const customer = metrics(await admin.call('/boards/monthly?customer=client_a'));
  assert.deepEqual(customer, { 'month-offer': '100', 'month-won': '77', 'month-lost': '0' });
  for (const filter of ['customer=client_a', 'owner=sales', 'projectType=sheet']) {
    const totals = metrics(await admin.call('/boards/analysis?' + filter));
    assert.equal(totals['year-offer'], '100');
    assert.equal(totals['year-lost'], '60');
    assert.equal(totals['year-open'], '40');
  }
  assert.equal(metrics(await admin.call('/boards/monthly?projectType=sheet'))['month-won'], '72');
});

test('未提交草稿、提交后退回备案、再提交三个阶段的看板状态可对账', async (t) => {
  const { client } = await site(t);
  const [admin, sales, cost, review, approver] = await Promise.all(
    ['admin', 'sales', 'cost', 'review', 'approval'].map((id) => client(id)),
  );
  const totals = async () => {
    const monthly = await admin.call('/boards/monthly'),
      year = metrics(await admin.call('/boards/analysis'));
    return [
      metrics(monthly)['month-offer'],
      year['year-offer'],
      year['year-open'],
      monthly.returned,
    ];
  };
  await sales.call(
    '/records',
    'POST',
    { form: 'quote', version: 2, ...intent({ project: '从未提交' }, 'save') },
    201,
  );
  assert.deepEqual(await totals(), ['0', '0', '0', 0]);
  let x = await quote(sales, '已报再退回');
  x = await act(cost, x, 'submit', { _manual: { total: '10' }, cabinetQty: '1' });
  x = await act(sales, x, 'submit', { offer: '15' });
  x = await act(review, x, 'submit', { opinion: 'ok' });
  assert.deepEqual(await totals(), ['15', '15', '15', 0]);
  x = await act(approver, x, 'back', {}, { target: 'start' });
  assert.equal(x.phase, 'draft');
  assert.deepEqual(await totals(), ['0', '0', '0', 1]);
  await act(sales, x, 'submit');
  assert.deepEqual(await totals(), ['15', '15', '15', 0]);
});

test('旧工作区缺少报价来源字段时保留 A1 可编辑草稿，重复安装保留个人修改', () => {
  const db = openStore(':memory:', { installFullQuote: false });
  try {
    installContract(db, new Date().toISOString());
    const entry = db.prepare("SELECT * FROM forms WHERE id='a1-contract'").get();
    assert.equal(entry.published, 0);
    const draft = JSON.parse(entry.draft);
    draft.description = '保留本地草稿';
    db.prepare("UPDATE forms SET draft=? WHERE id='a1-contract'").run(JSON.stringify(draft));
    installContract(db, new Date().toISOString());
    assert.equal(
      JSON.parse(db.prepare("SELECT draft FROM forms WHERE id='a1-contract'").get().draft)
        .description,
      draft.description,
    );
    assert.equal(version(db, 'quote', 1).title, '报价管理');
  } finally {
    db.close();
  }
});

test('流程引用带值在列表与详情同步受来源授权和目标字段授权约束', async (t) => {
  const { client } = await site(t, { legacyContract: true }),
    admin = await client('admin'),
    sales = await client('sales');
  const draft = await admin.call('/forms/a1-contract/draft');
  draft.schema.fields.unshift({
    id: 'quotedProject',
    type: 'text',
    label: '关联项目名称',
    tab: 'quoteLink',
    span: 1,
  });
  draft.schema.fields.find((f) => f.id === 'quoteRef').mappings = [
    { from: 'project', to: 'quotedProject', mode: 'replace' },
  ];
  await admin.call('/forms/a1-contract/publish', 'POST', { rev: draft.rev, schema: draft.schema });
  const q = await quote(sales, '仅获准时可见的项目');
  const registered = await sales.call(
    '/records',
    'POST',
    registration(contract('A-MAP', q.id), 2),
    201,
  );
  const listed = async () => (await sales.call('/records')).find((r) => r.id === registered.id);
  assert.equal(registered.values.quotedProject, '仅获准时可见的项目');
  assert.equal((await listed()).name, registered.values.quotedProject);
  const source = await grantsDoc(admin);
  const revoked = source.groups.map((g) =>
    g.id === 'participants' ? { ...g, actions: g.actions.filter((a) => a !== 'reference') } : g,
  );
  await setGrants(admin, source, revoked);
  assert.equal((await sales.call('/records/' + registered.id)).values.quotedProject, undefined);
  assert.equal((await listed()).name, 'A-MAP');
  const update = await grantsDoc(admin);
  await setGrants(admin, update, source.groups);
  const target = await admin.call('/forms/a1-contract/rights');
  await admin.call('/forms/a1-contract/rights', 'PUT', {
    rev: target.rev,
    groups: [
      group('fieldView', ['read'], {
        members: ['sales'],
        scope: 'own',
        fieldMode: 'list',
        fields: ['contractNo', 'quotedProject'],
      }),
    ],
  });
  const limited = await sales.call('/records/' + registered.id);
  assert.equal(limited.values.quoteRef, undefined);
  assert.equal(limited.values.quotedProject, undefined);
  assert.equal((await listed()).name, 'A-MAP');
});

test('1E-7 首次提交重新检查停用资料，历史快照保留，隐藏最迟报价时间不会泄漏截止值',async t => {
  const {client} = await site(t);
  const [admin,sales,cost,tech] = await Promise.all(['admin','sales','cost','tech'].map(id=>client(id)));
  const info = {due:businessTime(Date.now()+3600000)};
  const row = await start7(sales,info);
  const draft = await start7(sales,{...info,project:'停用前草稿'},2,201,'save');
  const rights = await grantsDoc(admin);
  await setGrants(admin,rights,rights.groups.map(g => g.id === 'tech' ?
    {...g,scope:'all',fields:g.fields.filter(k=>k!=='due')} : g));
  const view = await tech.call('/records/'+row.id);
  assert.equal(view.values.due,undefined);
  assert.equal(view.deadline,null);
  assert.equal((await work7(tech)).counts.soon,0);
  assert.equal((await work7(cost)).counts.soon,1);
  const a = (await admin.call('/quote-catalog')).find(r=>r.id==='client_a');
  await admin.call('/quote-catalog/client_a','PUT',{...a,enabled:false});
  assert.match((await act(sales,draft,'submit',{}, {},422)).message,/停用/);
  const replaced = await act(sales,draft,'submit',{customer:'client_b'});
  assert.equal(replaced.values.owner,'sales2');
  await act(cost,row,'back',{}, {target:'start'});
  const old = await sales.call('/records/'+row.id);
  assert.equal(old.values._labels.customer,a.values.company);
  const submitted = await act(sales,old,'submit');
  assert.equal(submitted.node,'cost');
});

const work7 = (client, q = {}) => client.call('/quote-work?' + new URLSearchParams(q));
const start7 = (client, overrides = {}, version = 2, status = 201, action='submit') =>
  client.call('/records','POST',{ form:'quote',version,...intent({
    project:'试用报价',projectType:'sheet',customer:'client_a',issuer:'issuer_a',estimator:'cost',approver:'approval',...overrides,
  },action) },status);
const adjustMember7 = async (admin,id,patch) => {
  const before = (await admin.call('/members')).find(p => p.id === id);
  return admin.call('/members/'+id,'PUT',{...before,...patch});
};

test('1E-7A 发起岗位独立于部门，撤权草稿、编辑白名单与分项管理权即时生效', async t => {
  const {client} = await site(t);
  const [admin,sales,cost,observer,service] = await Promise.all(['admin','sales','cost','observer','service'].map(id=>client(id)));
  const preview = '/forms/quote/rights/preview?member=cost';
  await adjustMember7(admin,'cost',{ department:'销售服务中心' });
  assert.equal((await cost.call('/bootstrap')).forms.find(f => f.id === 'quote').canStart,false);
  await cost.call('/forms/quote/live','GET',undefined,403);
  await cost.call('/numbers','POST',{form:'quote',field:'quoteNo',version:2,requestId:randomUUID()},403);
  await start7(cost,{},2,403);
  await cost.call(preview,'GET',undefined,403);
  assert.equal((await admin.call(preview)).readable,false);
  const row = await start7(sales), saved = await start7(sales,{project:'保留草稿'},2,201,'save');
  let doc = await grantsDoc(admin);
  assert.equal(doc.groups.find(g=>g.id==='full').editFields.length,27);
  assert.deepEqual(doc.groups.find(g=>g.id==='tech').editFields,[]);
  const restricted = doc.groups.map(g => {
    if (g.id === 'init') return {...g,roles:['service','review']};
    if (g.id === 'manage') return {...g,actions:['read','reassign']};
    if (g.id === 'participants') return {...g,editFields:['cabinetQty','total']};
    return g;
  });
  await setGrants(admin,doc,restricted);
  await act(sales,saved,'submit',{}, {},403);
  const view = await admin.call(preview + '&record=' + row.id);
  assert.equal(view.handle,true);
  assert.deepEqual(view.fields.filter(f => f.editable).map(f => f.id).sort(),['cabinetQty','total']);
  const costView = await cost.call('/records/'+row.id);
  assert.equal(costView.permissionNode.permissions.costNote,'read');
  await act(cost,costView,'save',{costNote:'不应落库'}, {},403);
  await act(cost,costView,'save',{project:'禁止改项目'}, {},403);
  const management = await service.call('/records/'+row.id);
  assert.ok(management.canReassign && !management.canTerminate && !management.canHandover);
  await act(service,row,'terminate',{}, {},403);
  await act(service,row,'handover',{}, {target:'sales2'},403);
  await act(service,row,'reassign',{}, {target:'sales2'},422);
  await act(service,row,'reassign',{}, {target:'cost2'});
  assert.equal((await work7(cost,{tab:'todo'})).total,0);
  assert.equal((await observer.call('/records/'+row.id)).canAct,false);
});

test('1E-7A 按单据及子字段裁剪技术视图、工作台和下拉，未授权金额与人员不参与筛选',async t => {
  const {admin,cost,sales,open,client} = await detailSite(t);
  const tech = await client('tech');
  const row = await open(cost);
  assert.equal((await work7(tech)).total,0);
  const doc = await grantsDoc(admin);
  const groups = doc.groups.map(g => g.id === 'tech' ? {...g,scope:'all'} : g);
  await setGrants(admin,doc,groups);
  let view = await open(tech);
  assert.equal(view.canAct,false);
  assert.equal(view.permissionNode.permissions.owner,'hide');
  assert.equal(view.permissionNode.permissions.total,'read');
  assert.equal(view.values.owner,undefined);
  assert.equal(view.sources.customers,undefined);
  assert.equal(view.sources.quoteProducts,undefined);
  await tech.call('/records/client_a','GET',undefined,403);
  const info = await admin.call('/forms/quote/rights/preview?member=tech&record='+row.id);
  assert.equal(info.fields.length,23);
  assert.equal(info.fields.some(f=>f.editable),false);
  const next = await grantsDoc(admin);
  const fields = next.fields.filter(f => f.type && f.id !== 'lineNote').map(f => f.id);
  await setGrants(admin,next,next.groups.map(g => g.id === 'participants' ? {...g,editFields:fields} : g));
  const item = costRow('alpha','1','900');
  await act(cost,row,'submit',{lines:[{...item,lineNote:'不允许修改此列'}],cabinetQty:'1'}, {},403);
  await act(cost,row,'submit',{lines:[item],cabinetQty:'1'});
  await act(sales,await open(sales),'submit',{offerLines:[offerRow('row','1','1100')]});
  const list = await work7(tech,{project:'明细'});
  assert.equal(list.total,1);
  assert.equal(list.rows[0].amount,undefined);
  assert.deepEqual(list.reps,{});
  assert.equal((await work7(tech,{rep:'sales'})).total,0);
  assert.equal((await open(tech)).values.offer,undefined);
  await act(tech,await open(tech),'save',{total:'2000'}, {},403);
});

test('1E-7B 六类报价资料隔离变更、重复冲突、启停与快照，产品可带入两套明细',async t => {
  const {admin,sales,cost,db,open} = await detailSite(t);
  const path = '/quote-catalog', add = (kind,values,status=201) => admin.call(path,'POST',{kind,values,enabled:true},status);
  const rows = () => admin.call(path), item = async id => (await rows()).find(r => r.id === id);
  const save = (row,patch,status=200) => admin.call(path+'/'+row.id,'PUT',{...row,...patch},status);
  await sales.call(path,'GET',undefined,403);
  await sales.call(path,'POST',{},403);
  const orig = (await open(sales)).values._labels.customer;
  const a = await item('client_a');
  await save(a,{values:{...a.values,company:'报价独有甲',rep:'sales2'}});
  await save(a,{enabled:false},409);
  await add('customers',{...a.values,company:' 报价独有甲 '},422);
  await add('issuers',{company:'试用开票方',issuerCode:'E7'});
  await add('issuers',{company:'另一家开票方',issuerCode:'e7'},422);
  assert.equal((await open(sales)).values._labels.customer,orig);
  assert.equal((await admin.call('/records/client_a')).values.company,orig);
  assert.equal((await sales.call('/records/client_a')).values.contacts,undefined);
  const fresh = await start7(sales,{},3);
  assert.equal(fresh.values.owner,'sales2');
  assert.equal(fresh.values._labels.customer,'报价独有甲');
  await save(await item('client_a'),{enabled:false});
  await start7(sales,{},3,422);
  assert.equal((await sales.call('/records/'+fresh.id)).values._labels.customer,'报价独有甲');
  const unit = await add('unit',{optionName:'项'}), cabinet = await add('cabinet',{optionName:'样柜'});
  const p = await add('product',{name:'测试产品',code:'Q001',spec:'1000',unit:unit.id,cabinet:cabinet.id});
  await add('product',{name:'重复编码',code:'Q001'},422);
  const current = await open(cost);
  const preset = current.sources.quoteProducts.lines.find(r=>r.id===p.id).values;
  assert.equal(preset.cabinetType,cabinet.id);
  await act(cost,current,'submit',{cabinetQty:'1',lines:[{_row:'c',...preset,qty:'1',price:'65'}]});
  const business = await open(sales);
  const offer = business.sources.quoteProducts.offerLines.find(r=>r.id===p.id).values;
  assert.equal(offer.offerItem,'测试产品');
  assert.equal(offer.offerUnit,unit.id);
  assert.equal(offer.offerPrice,undefined);
  assert.equal(business.values.lines,undefined);
  assert.equal((await open(cost)).values.lines[0]._labels.unit,'项');
  await save(await item(unit.id),{enabled:false});
  assert.equal((await open(sales)).sources.quoteProducts.offerLines.some(o=>o.id===p.id),false);
  await act(sales,business,'submit',{offerLines:[{...offer,_row:'x',offerPrice:'75',offerQty:'1'}]}, {},422);
  assert.equal(db.prepare("SELECT count(*) n FROM records WHERE form='contractOptions'").get().n,10);
});

test('1E-7B 停用、同名、错岗、无办理权拦截且无残单，主备匹配按备案生效',async t => {
  const {client,db} = await site(t);
  const [admin,sales] = await Promise.all(['admin','sales'].map(id=>client(id)));
  const path = '/quote-catalog';
  await admin.call(path,'POST',{kind:'salesRegistry',enabled:true,values:{ primary:'approval',delegate:'approval2' }},422);
  await start7(sales,{estimator:'approval'},2,422);
  await start7(sales,{approver:'sales'},2,422);
  await adjustMember7(admin,'approval2',{name:'周霖'});
  await start7(sales,{},2,422);
  await adjustMember7(admin,'approval2',{name:'唐悦',active:false});
  await start7(sales,{},2,422);
  await adjustMember7(admin,'approval2',{active:true});
  const doc = await grantsDoc(admin);
  const limited = await setGrants(admin,doc,doc.groups.map(g => g.id === 'participants' ?
    {...g,roles:g.roles.filter(r => r !== 'cost')} : g));
  await start7(sales,{},2,422);
  assert.equal(db.prepare("SELECT count(*) n FROM records WHERE form='quote'").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM notices").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM serials").get().n,0);
  await setGrants(admin,limited,doc.groups);
  const reg = (await admin.call(path)).find(r => r.id === 'registry_a');
  await admin.call(path+'/'+reg.id,'PUT',{...reg,enabled:false});
  const row = await start7(sales);
  const raw = () => JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(row.id).body);
  assert.equal(raw().secondApprover,'');
  await adjustMember7(admin,'cost',{roles:['sales']});
  assert.equal((await (await client('cost')).call('/records/'+row.id)).canAct,false);
});

test('1E-7C 待办与抄送、退回与草稿、超期、组合查询、权限内计数和审批互斥',async t => {
  const {client} = await site(t);
  const [sales,other,cost,review,approval,backup,manager,admin] = await Promise.all(
    ['sales','sales2','cost','review','approval','approval2','manager','admin'].map(id=>client(id)));
  const first = await start7(sales,{project:'北区项目一',due:businessTime(Date.now()+3600000)});
  await start7(other,{project:'北区项目二',customer:'client_b',due:businessTime(Date.now()-3600000),estimator:'cost2'});
  await start7(sales,{project:'未提交草稿'},2,201,'save');
  const mine = await work7(sales);
  assert.deepEqual([mine.total,mine.counts.todo,mine.counts.mine,mine.counts.soon],[2,0,2,1]);
  assert.equal((await work7(manager,{tab:'copied'})).total,2);
  assert.equal((await work7(admin,{tab:'overdue'})).total,1);
  assert.equal((await work7(cost,{tab:'todo'})).total,1);
  const filter = {number:first.values.quoteNo,customer:'云川',rep:'sales',project:'北区',node:'cost',phase:'active',handler:'cost',
    from:businessTime().slice(0,10),to:businessTime().slice(0,10)};
  assert.equal((await work7(admin,filter)).counts.all,1);
  assert.equal((await work7(admin,{...filter,rep:'sales2'})).total,0);
  assert.equal((await work7(other,filter)).counts.all,0);
  await admin.call('/quote-work?from=2028-02-01&to=2027-01-01','GET',undefined,422);
  const url = '/records/'+first.id, current = actor => actor.call(url);
  await act(cost,await current(cost),'back',{}, {target:'start'});
  assert.equal((await work7(sales,{tab:'returned'})).total,1);
  assert.equal((await work7(sales,{tab:'todo'})).total,1);
  await act(sales,await current(sales),'submit');
  await act(cost,await current(cost),'submit',{cabinetQty:'1',_manual:{total:'800'}});
  assert.equal((await work7(cost,{tab:'processed'})).total,1);
  await act(sales,await current(sales),'submit',{offer:'1000'});
  await act(review,await current(review),'submit',{opinion:'offerIssue'});
  assert.equal((await work7(sales,{tab:'returned'})).rows[0].nodeId,'business');
  await act(sales,await current(sales),'submit',{offer:'980'});
  await act(review,await current(review),'submit',{opinion:'ok'});
  for (const actor of [approval,backup]) assert.equal((await work7(actor,{tab:'todo'})).rows[0].nodeId,'approve');
  await act(backup,await current(backup),'submit',{approvalOpinion:'ok'});
  assert.equal((await work7(approval,{tab:'todo'})).total,0);
  await act(sales,await current(sales),'submit',{result:'won',deal:'980'});
  assert.equal((await work7(sales,{tab:'won'})).rows[0].amount,'980');
  assert.equal((await work7(sales,{tab:'track'})).total,0);
});

test('1E-7D 节点重入、失效批准边、保存、操作人快照与抄送路径按实呈现',async t=>{
  const {admin,cost,sales,review,approval,open,client} = await detailSite(t);
  const first = await open(cost);
  await act(cost,first,'save',{costNote:'核算暂存'});
  await act(cost,await open(cost),'submit',{lines:[costRow('c','1','700')],cabinetQty:'1'});
  await act(sales,await open(sales),'submit',{offerLines:[offerRow('a','1','900')]});
  await act(review,await open(review),'submit',{opinion:'offerIssue'},{comment:'审批意见样本'});
  assert.equal((await open(sales)).routing.returned,true);
  await act(sales,await open(sales),'submit',{offerLines:[offerRow('a','1','880')]});
  await act(review,await open(review),'submit',{opinion:'ok'});
  const before = await open(approval);
  await act(approval,before,'submit',{approvalOpinion:'no'}, {},422);
  assert.equal((await open(approval)).history.length,before.history.length);
  await act(approval,before,'back',{}, {target:'business',routeNote:'人工核实后改价'});
  await adjustMember7(admin,'review',{name:'新的测试审核名'});
  const doc = await open(admin);
  const model=traceModel(doc);
  assert.equal(model.visits.get('cost').length,1);
  assert.equal(model.visits.get('business').length,3);
  assert.equal(model.visits.get('review').length,2);
  assert.equal(model.deliveries.get('ccStart').length,1);
  assert.equal(model.deliveries.get('ccReview').length,2);
  assert.equal(model.paths.some(h=>h.from==='approve' && h.to==='review'),false);
  assert.equal(model.events.filter(h=>h.returned).length,2);
  assert.equal(model.events.at(-1).route.note,'人工核实后改价');
  assert.equal(model.events.find(h=>h.actor==='review').route.names.review,'顾青');
  const limited = await client('tech');
  const rights = await grantsDoc(admin);
  await setGrants(admin,rights,rights.groups.map(g=>g.id==='tech'?{...g,scope:'all'}:g));
  const redacted=await open(limited);
  assert.equal(redacted.routing.canTrace,false);
  assert.deepEqual(redacted.history,[]);
  assert.doesNotMatch(JSON.stringify(redacted),/人工核实后改价|审批意见样本/);
  assert.equal(redacted.values.costNote,'核算暂存');
  assert.equal(redacted.routing.eligible,undefined);
});

test('1E-7D 交接设置、变更和取消按节点生效，重复请求与过期页面不重复派发',async t=>{
  const {client,db} = await site(t);
  const [sales,sales2,cost,service,admin]=await Promise.all(['sales','sales2','cost','service','admin'].map(id=>client(id)));
  const first=await start7(sales);
  const path='/records/'+first.id;
  const read=actor=>actor.call(path);
  const pending = await read(service);
  assert.deepEqual(pending.routing.relay.nodes,['商务报价','项目跟踪']);
  assert.equal(pending.routing.relay.here,false);
  assert.equal(pending.routing.relay.options.some(o=>['cost','sales'].includes(o.id)),false);
  await act(sales,first,'handover',{}, {target:'sales2'},403);
  await act(service,first,'handover',{}, {target:'sales'},422);
  await act(service,first,'handover',{}, {target:'cost'},422);
  const token=randomUUID();
  const req={target:'sales2',requestId:token,routeNote:'接手后续单据'};
  const relay=await act(service,first,'handover',{},req);
  assert.equal(relay.assigned,'user:cost');
  assert.equal((await act(service,first,'handover',{},req)).rev,relay.rev);
  await act(service,relay,'handover',{}, {target:'sales2'},422);
  await sales2.call(path,'GET',undefined,403);
  await act(cost,await read(cost),'submit',{cabinetQty:'1',_manual:{total:'500'}});
  const shared=await read(sales2);
  assert.equal(shared.assigned,'users:sales,sales2');
  assert.equal((await read(service)).routing.relay.here,true);
  const changed=await act(service,shared,'handover',{}, {target:'review'});
  assert.equal(changed.assigned,'users:sales,review');
  await act(sales2,shared,'submit',{offer:'800'}, {},403);
  const reset=await act(service,changed,'handover',{}, {target:''});
  assert.equal(reset.assigned,'user:sales');
  assert.equal(reset.history.at(-1).route.priorRelay,'review');
  assert.equal(reset.routing.relay.prior,'');
  assert.equal(traceModel(reset).visits.get('business').length,1);
  assert.equal((await work7(sales2,{tab:'todo'})).total,0);
  assert.equal(db.prepare("SELECT count(*) n FROM notices WHERE record=? AND kind='cc' AND node='business'").get(first.id).n,1);
  await act(service,changed,'handover',{}, {target:'sales2'},409);
  await adjustMember7(admin,'sales',{active:false});
  assert.equal((await work7(service,{tab:'exception'})).total,1);
  const recovered=await act(service,reset,'handover',{}, {target:'sales2'});
  assert.equal(recovered.assigned,'user:sales2');
  assert.equal(recovered.routing.relay.options.some(o=>!o.id),false);
  await act(service,recovered,'handover',{}, {target:''},422);
  await act(sales2,await read(sales2),'submit',{offer:'650'});
});

test('1E-7D 转交保留暂存、原时限与核算指定，关闭旧待办，退回后按配置重派',async t=>{
  let instant=new Date('2026-12-15T01:00:00Z');
  const {client,db}=await site(t,{recordClock:()=>instant});
  const [sales,cost,cost2,service]=await Promise.all(['sales','cost','cost2','service'].map(id=>client(id)));
  const row=await start7(sales,{due:'2026-12-15T16:00:00'});
  const read=a=>a.call('/records/'+row.id);
  const old=await read(cost);
  assert.deepEqual(old.routing.eligible,['cost2']);
  await act(cost,old,'transfer',{}, {target:'sales2'},422);
  await act(cost,old,'transfer',{}, {target:'cost2',routeNote:'长'.repeat(301)},422);
  instant=new Date('2026-12-15T01:30:00Z');
  const moved=await act(cost,old,'transfer',{costNote:'交接明细'},{target:'cost2',routeNote:'岗位轮换'});
  const next=await read(cost2);
  assert.equal(next.assigned,'user:cost2');
  assert.equal(next.values.costNote,'交接明细');
  assert.equal(next.values.estimator,'cost');
  assert.equal(next.deadline,old.deadline);
  assert.equal(next.routing.arrived,old.routing.arrived);
  assert.deepEqual(moved.history.at(-1).route.from,['cost']);
  assert.deepEqual(moved.history.at(-1).route.to,['cost2']);
  const activeNotices=async a=>(await a.call('/notices')).filter(n=>n.record===row.id && n.kind==='task' && !n.closed);
  assert.equal((await activeNotices(cost)).length,0);
  assert.equal((await activeNotices(cost2)).length,1);
  assert.equal(db.prepare("SELECT count(*) n FROM notices WHERE record=? AND kind='cc' AND node='cost'").get(row.id).n,1);
  await act(cost,old,'submit',{cabinetQty:'1',_manual:{total:'100'}},{},403);
  await act(cost2,next,'submit',{cabinetQty:'1',_manual:{total:'100'}});
  const commercial=await read(sales);
  await act(sales,commercial,'transfer',{}, {target:'sales2'},403);
  await act(sales,commercial,'back',{}, {target:'cost'});
  assert.equal((await read(service)).assigned,'user:cost');
  assert.equal((await activeNotices(cost)).length,1);
  assert.equal(traceModel(await read(service)).visits.get('cost').length,2);
});

test('1E-7D 暂存后撤销必填编辑权，旧页不能用原值提交，恢复后继续办理',async t=>{
  const {client}=await site(t);
  const [admin,sales,cost,service]=await Promise.all(['admin','sales','cost','service'].map(id=>client(id)));
  const first=await start7(sales);
  const read=a=>a.call('/records/'+first.id);
  const saved=await act(cost,await read(cost),'save',{cabinetQty:'1',_manual:{total:'500'}});
  const groups=await grantsDoc(admin);
  const limited=await setGrants(admin,groups,groups.groups.map(g=>g.id==='participants'?{...g,editFields:['total']}:g));
  const blocked=await read(cost);
  assert.equal(blocked.canAct,false);
  assert.equal(blocked.permissionNode.permissions.total,'read');
  assert.equal((await work7(cost,{tab:'todo'})).total,0);
  assert.match((await read(service)).routing.issues[0],/必填字段/);
  await act(cost,saved,'submit',{}, {},403);
  assert.equal((await read(admin)).rev,saved.rev);
  await setGrants(admin,limited,groups.groups);
  assert.equal((await work7(cost,{tab:'todo'})).total,1);
  await act(cost,await read(cost),'submit');
  assert.equal((await read(sales)).node,'business');
});

test('1E-7D 失效办理人进入异常清单，终止、激活和换人分别校验管理权限',async t=>{
  const {client}=await site(t);
  const [admin,sales,service,observer]=await Promise.all(['admin','sales','service','observer'].map(id=>client(id)));
  const row=await start7(sales);
  await adjustMember7(admin,'cost',{active:false});
  const read=a=>a.call('/records/'+row.id);
  const blocked=await read(service);
  assert.match(blocked.routing.issues[0],/停用/);
  assert.equal((await work7(service,{tab:'exception'})).total,1);
  assert.equal((await work7(observer,{tab:'exception'})).total,0);
  assert.equal((await read(observer)).routing.eligible,undefined);
  await act(observer,row,'reassign',{}, {target:'cost2'},403);
  await act(service,row,'reassign',{}, {target:'cost'},422);
  const fixed=await act(service,row,'reassign',{}, {target:'cost2'});
  assert.equal((await work7(service,{tab:'exception'})).total,0);
  const stopped=await act(service,fixed,'terminate',{}, {routeNote:'等待资料'});
  assert.equal(stopped.phase,'stopped');
  assert.deepEqual(stopped.routing.resume,['cost2']);
  const resumed=await act(service,stopped,'reactivate');
  assert.equal(resumed.assigned,'user:cost2');
  const paused=await act(service,resumed,'terminate');
  await adjustMember7(admin,'cost2',{active:false});
  await adjustMember7(admin,'cost',{active:true});
  await act(service,paused,'reactivate',{}, {},422);
  const grants=await grantsDoc(admin);
  const only=await setGrants(admin,grants,grants.groups.map(g=>g.id==='manage'?{...g,actions:['read','reactivate']}:g));
  await act(service,paused,'reactivate',{}, {target:'cost'},403);
  assert.equal((await read(service)).rev,paused.rev);
  await setGrants(admin,only,grants.groups);
  assert.equal((await act(service,paused,'reactivate',{}, {target:'cost'})).assigned,'user:cost');
});

test('1E-7D 跟踪改派不重算24小时，终止后激活沿用同一批准单，退回改价撤销旧版',async t=>{
  let instant=new Date('2026-12-15T01:00:00Z');
  const {client,db}=await site(t,{recordClock:()=>instant});
  const [admin,sales,sales2,cost,service,review,approval]=await Promise.all(
    ['admin','sales','sales2','cost','service','review','approval'].map(id=>client(id)));
  const row=await start7(sales);
  const read=a=>a.call('/records/'+row.id);
  await act(cost,await read(cost),'submit',{cabinetQty:'1',_manual:{total:'100'}});
  await act(sales,await read(sales),'submit',{offer:'320'});
  await act(review,await read(review),'submit',{opinion:'ok'});
  await act(approval,await read(approval),'submit',{approvalOpinion:'ok'});
  const prior=await read(admin);
  assert.equal(prior.quotation.edition,1);
  instant=new Date('2026-12-15T05:00:00Z');
  const moved=await act(service,prior,'reassign',{}, {target:'sales2'});
  assert.equal(moved.deadline,prior.deadline);
  assert.equal(moved.routing.arrived,prior.routing.arrived);
  const stopped=await act(service,moved,'terminate');
  assert.equal((await read(admin)).quotation,undefined);
  await act(service,stopped,'reactivate');
  const restored=await read(sales2);
  assert.equal(restored.canAct,true);
  assert.equal(restored.quotation.edition,1);
  assert.equal(restored.quotation.total,'320');
  const visits=traceModel(restored).visits.get('track');
  assert.equal(visits.length,2);
  assert.equal(visits[0].exit.action,'结束流程');
  assert.equal(visits[1].entry.action,'激活流程');
  assert.equal(visits[1].entry.elapsed,null);
  await act(sales2,restored,'back',{}, {target:'business'});
  assert.equal((await read(admin)).quotation,undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM quote_documents WHERE record=? AND revoked_rev IS NULL").get(row.id).n,0);
});

test('1E-7D 流程开关绑定发起版本，多个候选仅一人办结，旧页不能重办',async t=>{
  const {client}=await site(t);
  const [admin,sales,cost,review,approval,backup] = await Promise.all(
    ['admin','sales','cost','review','approval','approval2'].map(id=>client(id)));
  const row = await start7(sales);
  const draft = await admin.call('/forms/quote/draft');
  draft.schema.flow.dynamics = false;
  const result=await admin.call('/forms/quote/publish','POST',{rev:draft.rev,schema:draft.schema});
  const fresh=await start7(sales,{project:'关闭动态'},result.published);
  assert.equal(fresh.routing.canTrace,false);
  assert.deepEqual(fresh.history,[]);
  const read=a=>a.call('/records/'+row.id);
  assert.equal((await read(sales)).routing.canTrace,true);
  await act(cost,await read(cost),'submit',{cabinetQty:'1',_manual:{total:'100'}});
  await act(sales,await read(sales),'submit',{offer:'320'});
  await act(review,await read(review),'submit',{opinion:'ok'});
  const before=await read(approval);
  assert.deepEqual(before.routing.current,['approval','approval2']);
  await act(backup,await read(backup),'submit',{approvalOpinion:'ok'});
  await act(approval,before,'submit',{approvalOpinion:'ok'}, {},403);
  const notices=(await approval.call('/notices')).filter(n=>n.kind==='task' && n.record===row.id);
  assert.equal(notices.length,1);
  assert.equal(notices[0].closed,true);
  assert.equal((await read(sales)).node,'track');
});

const relayPreview7 = '/quote-work/handover/preview', relaySubmit7='/quote-work/handover';
const exportPreview7='/quote-work/export/preview', exportSubmit7='/quote-work/export';
const log7='/quote-work/operations';
const selected7 = rows => rows.filter(r=>!r.blocked).map(({id,key})=>({id,key}));
const batch7 = (input,rows)=>({...input,items:selected7(rows),note:'区域项目接手',requestId:randomUUID()});

test('1E-7E 核算四次时限提醒、收件角色、提前已读拦截和改派后旧提醒关闭',async t=>{
  const zero=Date.parse('2026-12-15T00:00:00Z'), hour=3600000;
  let time=zero;
  const {client,db}=await site(t,{recordClock:()=>new Date(time)});
  const [sales,cost,cost2,review,service]=await Promise.all(['sales','cost','cost2','review','service'].map(id=>client(id)));
  const first=await start7(sales,{due:businessTime(zero+4*hour)});
  const active=c=>c.call('/notices?quote=active');
  const unread=c=>c.call('/notices/quote-unread').then(r=>r.count);
  const future=db.prepare("SELECT id FROM notices WHERE kind='reminder' AND actor='cost' ORDER BY due").get();
  await cost.call('/notices/'+future.id+'/read','POST',{},404);
  time+=hour-1;
  assert.equal(await unread(cost),1);
  assert.equal(await unread(review),0);
  time+=1;
  for(const [user,count] of [[sales,1],[cost,2],[review,1],[cost2,0]]) assert.equal(await unread(user),count);
  assert.equal((await active(cost))[0].project,'试用报价');
  const ids=(await active(cost)).map(n=>n.id);
  assert.equal((await sales.call('/notices/quote-read','POST',{ids})).count,0);
  assert.equal((await cost.call('/notices/quote-read','POST',{ids})).count,2);
  assert.equal(await unread(cost),0);
  time+=hour;
  assert.equal(await unread(review),2);
  assert.equal(await unread(cost),1);
  assert.equal((await work7(cost)).mineSoon,1);
  time+=1;
  await act(service,first,'reassign',{}, {target:'cost2'});
  assert.equal(await unread(cost),0);
  assert.equal(await unread(cost2),1);
  time=zero+3*hour;
  assert.equal(await unread(cost2),2);
  time+=hour;
  const messages=await active(cost2);
  assert.equal(messages.length,3);
  assert.equal(messages[0].deadline,new Date(time).toISOString());
  assert.equal((await work7(cost2)).mineOverdue,1);
  await act(cost2,await cost2.call('/records/'+first.id),'submit',{cabinetQty:'1',_manual:{total:'800'}});
  assert.equal(await unread(cost2),0);
  assert.equal((await active(sales)).filter(n=>n.kind==='reminder').length,0);
  assert.equal((await work7(sales,{tab:'overdue',mineOnly:'1'})).total,1);
});

test('1E-7E 工作台按时限分类、早到期在前，商务两次、审核到达满一天才提醒',async t=>{
  const zero=Date.parse('2026-12-15T00:00:00Z'),hour=3600000;
  let time=zero;
  const {client}=await site(t,{recordClock:()=>new Date(time)});
  const [sales,cost,review]=await Promise.all(['sales','cost','review'].map(id=>client(id)));
  const first=await start7(sales,{project:'时限甲',due:businessTime(zero+3*hour)});
  await start7(sales,{project:'时限乙',due:businessTime(zero+hour)});
  await start7(sales,{project:'未设置'});
  const sorted=await work7(cost,{tab:'todo',sort:'deadline'});
  assert.deepEqual(sorted.rows.map(r=>r.project),['时限乙','时限甲','未设置']);
  assert.equal((await work7(sales,{timing:'soon',mineOnly:'1'})).total,0);
  assert.equal((await work7(cost,{timing:'none'})).total,1);
  assert.equal((await work7(cost,{timing:'timed'})).total,2);
  const read=user=>user.call('/records/'+first.id);
  await act(cost,await read(cost),'submit',{cabinetQty:'1',_manual:{total:'800'}});
  const reminders=async user=>(await user.call('/notices?quote=active')).filter(n=>n.record===first.id&&n.kind==='reminder');
  time+=hour;
  assert.equal((await reminders(sales)).length,1);
  time+=hour;
  assert.equal((await reminders(sales)).length,2);
  await act(sales,await read(sales),'submit',{offer:'900'});
  time+=24*hour-1;
  assert.equal((await reminders(review)).length,0);
  time+=1;
  assert.equal((await reminders(review)).length,1);
  assert.equal((await work7(review,{tab:'overdue',mineOnly:'1'})).total,1);
});

test('1E-7E 批量交接按已有接手人分组，立即和后续生效分开，重放幂等，单据可查批次',async t=>{
  const {client,db}=await site(t);
  const [admin,sales,sales2,cost,service]=await Promise.all(['admin','sales','sales2','cost','service'].map(id=>client(id)));
  const a=await start7(sales,{project:'东区甲'}), b=await start7(sales,{project:'东区乙'}), c=await start7(sales,{project:'东区丙'});
  await start7(sales,{project:'其他区域'});
  await start7(sales,{project:'东区草稿'},2,201,'save');
  await act(cost,await cost.call('/records/'+a.id),'submit',{cabinetQty:'1',_manual:{total:'800'}});
  await act(service,c,'handover',{}, {target:'review'});
  const input={query:{project:'东区'},source:'sales',target:'sales2'};
  await service.call(relayPreview7,'POST',input,403);
  await sales.call(relayPreview7,'POST',input,403);
  const wrong=await admin.call(relayPreview7,'POST',{...input,target:'cost'});
  assert(wrong.rows.every(row=>row.blocked && !row.key));
  const preview=await admin.call(relayPreview7,'POST',input);
  assert.equal(preview.rows.length,2);
  assert.equal(preview.rows.find(r=>r.id===b.id).here,false);
  assert.deepEqual(preview.rows.find(r=>r.id===a.id).after,['sales','sales2']);
  const body=batch7(input,preview.rows);
  const outcome=await admin.call(relaySubmit7,'POST',body);
  assert.equal(outcome.count,2);
  assert((await admin.call(relaySubmit7,'POST',body)).replayed);
  await admin.call(relaySubmit7,'POST',{...body,note:'修改说明'},409);
  assert.equal((await work7(sales2,{tab:'todo'})).total,1);
  const pending=await cost.call('/records/'+b.id);
  assert.equal(pending.assigned,'user:cost');
  await act(cost,pending,'submit',{cabinetQty:'1',_manual:{total:'800'}});
  assert.equal((await work7(sales2,{tab:'todo'})).total,2);
  assert.equal((await admin.call('/records/'+c.id)).routing.relay.prior,'review');
  assert.equal(db.prepare("SELECT count(*) n FROM notices WHERE kind='cc' AND node='business' AND record=?").get(a.id).n,1);
  const log=await admin.call(log7+'?batch='+outcome.batch);
  assert.equal(log.total,3);
  assert.equal(log.entries[0].detail.here,1);
  assert(!JSON.stringify(log).includes('fingerprint'));
  assert.equal((await admin.call(log7+'?kind=handover&number='+preview.rows[0].number)).total,1);
  await service.call(log7,'GET',undefined,403);
});

test('1E-7E 批次任一条过期、变更权限及中途失败整批不落库，离职发起人可按单交接',async t=>{
  const {client,db}=await site(t);
  const [admin,sales,cost,service,sales2]=await Promise.all(['admin','sales','cost','service','sales2'].map(id=>client(id)));
  const a=await start7(sales,{project:'交接 A'}),b=await start7(sales,{project:'交接 B'});
  const initial=await grantsDoc(admin);
  const granted=await setGrants(admin,initial,initial.groups.map(g=>g.id==='manage'?{...g,actions:[...g.actions,'batchHandover']}:g));
  const input={query:{tab:'all'},source:'sales',target:'sales2'};
  const preview=async actor=>batch7(input,(await actor.call(relayPreview7,'POST',input)).rows);
  const request=await preview(service);
  await act(cost,b,'save',{costNote:'同事已更新'});
  await service.call(relaySubmit7,'POST',request,409);
  assert.equal((await admin.call('/records/'+a.id)).rev,1);
  const updated=await preview(service);
  await setGrants(admin,granted,initial.groups);
  await service.call(relaySubmit7,'POST',updated,403);
  assert.equal((await admin.call(log7+'?kind=rights')).total,2);
  const p=await preview(admin);
  const counts=()=>['requests','notices','quote_operations'].map(t=>db.prepare('SELECT COUNT(*) n FROM '+t).get().n);
  const prior=counts();
  db.exec(`CREATE TEMP TRIGGER interrupt_relay BEFORE UPDATE ON records
    WHEN NEW.id='${p.items[1].id}' BEGIN SELECT RAISE(ABORT,'expected isolated fault'); END`);
  const {writeBatchHandover}=await import('../server/record-actions.mjs');
  const {transaction}=await import('../server/store.mjs');
  assert.throws(()=>transaction(db,()=>{
    for (const item of p.items) writeBatchHandover(db,{id:'admin'},item.id,item.id===a.id?1:2,'sales2','回滚校验',new Date().toISOString(),'test');
  }),/expected isolated fault/);
  db.exec('DROP TRIGGER interrupt_relay');
  assert.deepEqual(counts(),prior);
  assert.equal((await admin.call('/records/'+a.id)).rev,1);
  assert.equal((await admin.call('/records/'+b.id)).rev,2);
  await adjustMember7(admin,'sales',{active:false});
  const subset=await preview(admin);
  subset.items=subset.items.filter(r=>r.id===a.id);
  await admin.call(relaySubmit7,'POST',subset);
  assert.equal((await admin.call('/records/'+b.id)).routing.relay.prior,'');
  await act(cost,await cost.call('/records/'+a.id),'submit',{cabinetQty:'1',_manual:{total:'600'}});
  assert.equal((await sales2.call('/records/'+a.id)).assigned,'user:sales2');
});

test('1E-7E Excel 导出按跨页查询、当前阅读权和明细导出权交集裁剪，公式型输入保持文本',async t=>{
  const {client}=await site(t);
  const [admin,sales,service,tech]=await Promise.all(['admin','sales','service','tech'].map(id=>client(id)));
  const projects=Array.from({length:21},(_,i)=>i===0?'=2+2 报价区域':'报价区域 '+i);
  for(const project of projects) await start7(sales,{project});
  await start7(sales,{project:'其他业务'});
  const rights=await grantsDoc(admin);
  await setGrants(admin,rights,rights.groups.map(g=>g.id==='tech'?{...g,scope:'all'}:g));
  const query={tab:'all',project:'报价区域',page:'2'};
  assert.equal((await work7(tech,query)).rows.length,1);
  assert.equal((await work7(service)).canExport,false);
  for(const actor of [sales,service]) await actor.call(exportPreview7,'POST',{query},403);
  const info=await tech.call(exportPreview7,'POST',{query});
  assert.equal(info.count,21);
  for(const label of ['报价金额（元）','所属业务员','首次提交时间']) assert(!info.columns.includes(label));
  const response=await tech.request(exportSubmit7,'POST',{query,signature:info.signature});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-disposition'),/xlsx/);
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await response.arrayBuffer()));
  const sheet=book.worksheets[0];
  assert.equal(sheet.rowCount,22);
  const cells=sheet.getColumn(info.columns.indexOf('项目名称')+1);
  assert.deepEqual(cells.values.slice(2).sort(),projects.sort());
  cells.eachCell(cell=>assert.equal(cell.formula,undefined));
  const log=await admin.call(log7+'?kind=export&actor=tech');
  assert.equal(log.total,1);assert.equal(log.entries[0].detail.count,21);
  assert(!JSON.stringify(log).includes('报价区域'));
  await tech.call(log7,'GET',undefined,403);
});

test('1E-7E 导出预览后单据变更或撤权拒绝旧请求，额外的阅读组不会扩大导出列',async t=>{
  const {client}=await site(t);
  const [admin,sales,cost,service]=await Promise.all(['admin','sales','cost','service'].map(id=>client(id)));
  const row=await start7(sales,{project:'内部报价'});
  await act(cost,row,'submit',{cabinetQty:'1',_manual:{total:'900'}});
  await act(sales,await sales.call('/records/'+row.id),'submit',{offer:'1250'});
  const initial=await grantsDoc(admin);
  const extra=group('detailOnly',['recordExport'],{members:['service'],fieldMode:'list',fields:['project','quoteNo']});
  const limited=await setGrants(admin,initial,[...initial.groups,extra]);
  const query={tab:'all'};
  assert.equal((await work7(service)).rows[0].amount,'1250');
  const preview=await service.call(exportPreview7,'POST',{query});
  assert.deepEqual(preview.columns,['报价编号','项目名称']);
  const current=await admin.call('/records/'+row.id);
  await act(service,current,'handover',{}, {target:'sales2'});
  await service.call(exportSubmit7,'POST',{query,signature:preview.signature},409);
  const again=await service.call(exportPreview7,'POST',{query});
  await setGrants(admin,limited,initial.groups);
  assert.deepEqual((await admin.call(log7+'?kind=rights')).entries[0].detail.removed,['detailOnly']);
  await service.call(exportSubmit7,'POST',{query,signature:again.signature},403);
  assert.equal((await admin.call(log7+'?kind=export')).total,0);
  const adminView=await admin.call(exportPreview7,'POST',{query});
  const file=await admin.request(exportSubmit7,'POST',{query,signature:adminView.signature});
  assert.equal(file.status,200);
  const {default:ExcelJS}=await import('exceljs'), book=new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await file.arrayBuffer()));
  assert.equal(book.worksheets[0].getRow(2).getCell(adminView.columns.indexOf('报价金额（元）')+1).value,1250);
});

test('1E-7E 明细导出组范围大于查看组时整列隐藏，成员权限预览区分交接和批量',async t=>{
  const {client}=await site(t);
  const [admin,sales,observer]=await Promise.all(['admin','sales','observer'].map(id=>client(id)));
  const r=await start7(sales,{project:'导出权限案例'});
  const initial=await grantsDoc(admin);
  const scope=initial.groups.map(g=>g.id==='read' ? {...g,fieldMode:'list',fields:['quoteNo','project']} : g);
  await setGrants(admin,initial,[...scope,group('wide',['recordExport'],{members:['observer']})]);
  const status=id=>admin.call('/forms/quote/rights/preview?member='+id+'&record='+r.id);
  assert.deepEqual((await status('observer')).actions,['recordExport']);
  assert(!(await status('service')).actions.includes('batchHandover'));
  assert((await status('admin')).actions.includes('batchHandover'));
  const query={tab:'all'};
  const preview=await observer.call(exportPreview7,'POST',{query});
  assert.deepEqual(preview.columns,['报价编号','项目名称']);
  const file=await observer.request(exportSubmit7,'POST',{query,signature:preview.signature});
  const {default:ExcelJS}=await import('exceljs'), book=new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await file.arrayBuffer()));
  const sh=book.worksheets[0];
  assert.equal(sh.columnCount,2);
  assert.equal(sh.getCell('B2').value,'导出权限案例');
  assert.deepEqual(sh.getRow(1).values.slice(1),preview.columns);
});

test('1E-7F 跟踪暂存中标后回退，旧价退出统计，重新批准必须重填成交价', async t => {
  const {sales, admin, open, issue, raw} = await signed6(t, defaultReview);
  const first = await issue([offerRow('a','1','7500')]);
  const followups = [{_row:'f1', followNote:'客户要求调整'}];
  const saved = await act(sales, first, 'save', {result:'won', deal:'7350', followups});
  const board = async () => {
    const month = await admin.call('/boards/monthly'), year = await admin.call('/boards/analysis');
    return [month.cards.find(c=>c.id==='month-won').value, month.comparison.value,
      year.cards.find(c=>c.id==='year-open').value];
  };
  assert.deepEqual(await board(), ['7350','0','0']);
  const options = {target:'business', requestId:randomUUID()};
  const returned = await act(sales, saved, 'back', {}, options);
  assert.equal((await act(sales, saved, 'back', {}, options)).rev, returned.rev);
  for (const key of ['result','deal','dealRate','closedAt','lossReason']) assert.equal(raw()[key], undefined);
  assert.equal(raw().followups[0].followNote, '客户要求调整');
  assert.deepEqual(await board(), ['0','0','7500']);
  const change = (await open(admin)).history.at(-1).changes;
  assert.equal(change.find(c=>c.field==='deal').from, '7350');
  assert.equal(change.find(c=>c.field==='result').from, '结案－中标');
  assert(!raw().opinion && !raw().approvalOpinion);
  assert.equal(returned.history.find(h=>h.from==='approve' && h.to==='track').decision, '同意');
  assert.equal((await sales.request('/records/'+first.id+'/quotation/1/preview')).status, 403);
  const revised = await issue([offerRow('a','1','7200')]);
  assert.equal(revised.quotation.edition, 2);
  assert(!revised.values.closedAt && !revised.values.deal && !revised.values.result);
  assert.deepEqual(await board(), ['0','0','7200']);
  await act(sales, revised, 'submit', {result:'lost'}, {}, 422);
  assert.equal((await open(sales)).rev, revised.rev);
  await act(sales, revised, 'submit', {result:'won',deal:'7150'});
  assert.deepEqual(await board(), ['7150','7150','0']);
});

test('1E-7F 跟踪直接回退核算或备案，保留零金额和原因的受限历史，核算不得查看', async t => {
  for (const target of ['cost','start']) {
    const {sales, cost, admin, open, raw, issue} = await signed6(t, defaultReview);
    const first = await issue([offerRow('b','1','6200')]);
    const values = {result:'lost',deal:'0',lossReason:'仅跟踪岗可见的原因'};
    await act(sales, first, 'back', values, {target});
    const current = await open(admin);
    assert.equal(current.node, target);
    assert(!raw().opinion && !raw().approvalOpinion);
    for (const key of ['result','deal','dealRate','closedAt','lossReason']) assert.equal(raw()[key], undefined);
    const changes = current.history.at(-1).changes;
    assert.equal(changes.find(c=>c.field==='lossReason').from, values.lossReason);
    assert.equal(changes.find(c=>c.field==='deal').from, '0');
    if (target === 'cost') {
      const restricted = await open(cost);
      assert(restricted.canAct);
      assert(!JSON.stringify(restricted.history).includes(values.lossReason));
      assert(!restricted.history.at(-1)?.changes?.some(c=>['result','deal','closedAt'].includes(c.field)));
    }
  }
});

const amounts8 = {
  missingCost:'block', zeroCost:'reason', costNonnegative:true, offerRange:'positive',
  wonRange:'positive', lostDeal:'zero', requireLossReason:true,
};
const review8 = { ...defaultReview, enabled:true, limit:'5', inclusive:true };
async function ready8(t, amounts=amounts8, rule=review8) {
  const env = await detailSite(t,rule,amounts);
  const {cost, sales, review, approval, open} = env;
  await act(cost,await open(cost),'submit',{_manual:{total:'7000'},cabinetQty:'2'});
  await act(sales,await open(sales),'submit',{offerLines:[offerRow('cab','2','5000')]});
  await act(review,await open(review),'submit',{opinion:'ok'});
  await act(approval,await open(approval),'submit',{approvalOpinion:'ok'});
  return env;
}

test('1E-8 规则发布校验枚举、明细和说明权限、触发条件及版本绑定', async t => {
  const {admin,cost,open,sales,old} = await detailSite(t);
  const path = '/forms/quote/', saved = await admin.call(path+'draft');
  const publish = (schema,status=200) => admin.call(path+'publish','POST',{rev:saved.rev,schema},status);
  for(const invalid of [{zeroCost:'skip'},{unexpected:true},{costNonnegative:'true'},{offerRange:'bad'},
    {wonRange:false},{requireLossReason:1},{missingCost:'accept'},{lostDeal:'always'}]) {
    const schema=structuredClone(saved.schema);
    schema.flow.amountRules=invalid;
    assert.match((await publish(schema,422)).issues.join(' '),/金额规则/);
  }
  for (const [node,key] of [['cost','lines'],['cost','lineNote'],['business','offerPrice'],['track','lossReason']]) {
    const schema=structuredClone(saved.schema);
    schema.flow.amountRules=amounts8;
    schema.flow.nodes.find(n=>n.id===node).permissions[key]='hide';
    assert.match((await publish(schema,422)).issues.join(' '),/开放/);
  }
  saved.schema.flow.dealReview={...review8,inclusive:'yes'};
  assert.match((await publish(saved.schema,422)).issues.join(' '),/复批规则/);
  saved.schema.flow.amountRules=amounts8;
  saved.schema.flow.dealReview=review8;
  const current=await publish(saved.schema);
  assert.equal(current.published,4);
  const v3=await open(cost);
  assert.equal(v3.version,3);
  assert.equal(v3.schema.flow.amountRules,undefined);
  await act(cost,v3,'submit',{lines:[costRow('a','1','')],cabinetQty:'1'});
  assert.equal((await open(sales)).node,'business');
  assert.equal(old.version,2);
});

test('1E-8 缺价可暂存，转交、退回及重提都做逐行校验，明确零价需逐行说明', async t => {
  const {cost,sales,review,open,raw,client} = await detailSite(t,review8,amounts8);
  const other=await client('cost2');
  const lines=[costRow('a','1','2100'),costRow('b','1','')];
  const c=await act(cost,await open(cost),'save',{lines,cabinetQty:'2'});
  const bad=await act(cost,c,'submit',{}, {amountRules:{missingCost:'warn'}},422);
  assert.match(bad.issues.join(' '),/第 2 行缺少单价/);
  assert.equal((await open(cost)).rev,c.rev);
  await act(cost,c,'transfer',{}, {target:'cost2'});
  const c2=await open(other);
  await act(other,c2,'submit',{}, {},422);
  lines[1].price='0';
  lines[1].lineNote='   ';
  const blank=await act(other,c2,'submit',{lines,costNote:'不能替代明细备注'}, {},422);
  assert.match(blank.issues.join(' '),/第 2 行单价为 0/);
  lines[1].lineNote='客户提供';
  await act(other,c2,'submit',{lines});
  assert.equal(raw().total,'2100');
  await act(sales,await open(sales),'submit',{_manual:{offer:'6000'}});
  await act(review,await open(review),'submit',{opinion:'costIssue'});
  const again=await open(cost);
  lines[1].price='';
  await act(cost,again,'submit',{lines}, {},422);
  lines[1].price='900';
  await act(cost,again,'submit',{lines});
  assert.equal(raw().total,'3000');
  assert.equal(raw().profit,'3000');
});

test('1E-8 缺价可要求备注且与零价禁用独立，禁止负成本和无效数量', async t => {
  const {cost,open,raw}=await detailSite(t,undefined,{...amounts8,missingCost:'reason',zeroCost:'block'});
  const current=await open(cost);
  const row=costRow('cab','1','');
  for(const [patch,pattern] of [
    [{},/备注/], [{price:'0',lineNote:'无偿'},/单价为 0/],
    [{price:'-0.01'},/单价.*小于 0/], [{qty:'0',price:'1'},/数量.*大于 0/],
  ]) {
    const out=await act(cost,current,'submit',{lines:[{...row,...patch}],cabinetQty:'1'}, {},422);
    assert.match(out.issues.join(' '),pattern);
  }
  await act(cost,current,'submit',{_manual:{total:'0'},cabinetQty:'2',costNote:'说明'}, {},422);
  await act(cost,current,'submit',{cabinetQty:'2',lines:[costRow('a','1','2300'),{...row,lineNote:'并入上项'}]});
  assert.equal(raw().total,'2300');
});

test('1E-8 手填总额、成本复核和逐行报价以最终取整值复核，退回修改后不可绕过', async t => {
  const {cost,sales,review,raw,open}=await detailSite(t,review8,amounts8);
  const c=await open(cost);
  for(const v of ['-100','0']) await act(cost,c,'submit',{_manual:{total:v},cabinetQty:'1'}, {},422);
  await act(cost,c,'submit',{_manual:{total:'0'},cabinetQty:'1',costNote:'客户包料'});
  const biz=await open(sales);
  for(const patch of [
    {_manual:{offer:'-1'}},{_manual:{offer:'0.49'}},{_manual:{offer:'10'},recheck:'-1'},
    {offerLines:[offerRow('a','1','120'),offerRow('b','2','-5')]},
    {offerLines:[offerRow('a','0','11')]},{offerLines:[offerRow('a','1','0.49')]},
  ]) await act(sales,biz,'submit',patch,{},422);
  await act(sales,biz,'submit',{_manual:{offer:'0.50'}});
  assert.equal(raw().offer,'1');
  await act(review,await open(review),'submit',{opinion:'offerIssue'});
  const back=await open(sales);
  await act(sales,back,'submit',{_manual:{offer:'0'}},{},422);
  await act(sales,back,'submit',{offerLines:[offerRow('a','1','6000.51')]});
  assert.equal(raw().offer,'6001');
});

test('1E-8 成交复批严格大于与含等号两种门槛，按金额和比例比较，不涨不降免复批', () => {
  const strict = {...review8,inclusive:false};
  assert.equal(variance(review8,'10000','9500.01').percent,'-4.9999');
  assert.equal(variance(review8,'100000000000000','95000000000000.00000001').needsReview,false);
  assert.equal(variance(strict,'100000000000000','94999999999999.99999999').needsReview,true);
  assert.equal(variance(review8,'0','0').percent,null);
  for (const [price,strictHit,inclusiveHit] of [
    ['9500.00000001',false,false],['9500',false,true],['9499.99999999',true,true],
    ['10800',false,false],['10000',false,false],
  ]) {
    assert.equal(variance(strict,'10000',price).needsReview,strictHit);
    assert.equal(variance(review8,'10000',price).needsReview,inclusiveHit);
  }
  const amount = {...review8,unit:'amount',limit:'500',direction:'either'};
  assert(variance(amount,'10000','10500').needsReview);
  assert(!variance({...amount,inclusive:false},'10000','10500').needsReview);
  assert(!variance({...amount,limit:'0'},'10000','10000').needsReview);
});

test('1E-8 限额边界按批准版送复批，暂存、待审及退回均不提前计入，看板只计最终值', async t => {
  const {sales,approval,admin,review,open,db}=await ready8(t);
  const amounts=async()=>{
    const m=await admin.call('/boards/monthly'),y=await admin.call('/boards/analysis');
    return [m.cards.find(c=>c.id==='month-won').value,m.comparison.value,
      y.cards.find(c=>c.id==='year-open').value];
  };
  const first=await open(sales);
  const before=await amounts();
  for (const deal of ['0','-1']) await act(sales,first,'submit',{result:'won',deal},{dealReason:'无效金额'},422);
  const draft=await act(sales,first,'save',{result:'won',deal:'9500'});
  assert.equal((await open(sales)).values.deal,'9500');
  assert.deepEqual(await amounts(),before);
  const denied=await act(sales,draft,'submit',{}, {dealReason:'   '},422);
  assert.match(denied.message,/成交价触发复批/);
  assert.equal((await open(sales)).rev,draft.rev);
  const next={dealReason:'达到门槛',requestId:randomUUID()};
  await act(sales,draft,'submit',{},next);
  await act(sales,draft,'submit',{},next);
  assert.equal(db.prepare('SELECT count(*) n FROM quote_deal_reviews').get().n,1);
  const pending=await open(approval);
  assert.equal(pending.node,reviewId);
  await act(review,pending,'acceptDeal',{}, {},403);
  assert.deepEqual(await amounts(),before);
  await act(approval,pending,'returnDeal',{}, {comment:'重新确认数量'});
  assert.deepEqual(await amounts(),before);
  const returned=await open(sales);
  assert.equal(returned.node,'track');
  assert(!returned.values.deal);
  await act(sales,returned,'submit',{result:'won',deal:'9600'});
  assert.equal((await open(sales)).phase,'done');
  const [original,won,openAmount]=await amounts();
  assert.equal(original,'9600');
  assert.equal(won,'9600');
  assert.equal(openAmount,'0');
});

test('1E-8 丢标强制零成交与必填原因可独立校验，暂存不污染明细和统计', async t=>{
  const {sales,admin,open,db}=await ready8(t);
  const first=await open(sales);
  const draft=await act(sales,first,'save',{result:'lost',deal:'5700',lossReason:'竞争失利'});
  const board=async()=>{const m=await admin.call('/boards/monthly');return ['month-won','month-lost','lost-detail']
    .map(k=>{const c=m.cards.find(c=>c.id===k);return c.value??c.count});};
  assert.deepEqual(await board(),['0','0',0]);
  const bad=await act(sales,draft,'submit',{}, {dealReason:'伪装复批'},422);
  assert.match(bad.issues.join(' '),/必须填写 0/);
  await act(sales,draft,'submit',{deal:'0',lossReason:'   '}, {},422);
  assert.equal((await open(sales)).rev,draft.rev);
  assert.equal((await act(sales,draft,'submit',{deal:'0'})).phase,'done');
  assert.deepEqual(await board(),['0','10000',1]);
  assert.equal(db.prepare('SELECT count(*) n FROM quote_deal_reviews').get().n,0);
});

test('1E-8 丢标允许记录非零但要求说明，拒绝负数，不触发低价复批，原卡与对照分开',async t=>{
  const {sales,admin,open,db}=await ready8(t,{lostDeal:'reason'});
  const record=await open(sales);
  for(const data of [{deal:'-20',lossReason:'竞价'},{deal:'8400',lossReason:'  '}]){
    await act(sales,record,'submit',{result:'lost',...data},{},422);
  }
  const done=await act(sales,record,'submit',{result:'lost',deal:'8400',lossReason:'记录竞争方价格'});
  assert.equal(done.phase,'done');
  const m=await admin.call('/boards/monthly');
  assert.deepEqual([m.comparison.original,m.comparison.value],['8400','0']);
  assert.equal(db.prepare('SELECT count(*) n FROM quote_deal_reviews').get().n,0);
});
