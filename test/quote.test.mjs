import { enableFixtures, fixturePassword } from './trial-accounts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import {
  openStore,
  version,
  formRow,
  getRecord,
  present,
  sourcesFor,
  transaction,
} from '../server/store.mjs';
import { installQuote } from '../server/quote-upgrade.mjs';
import { writeRecord } from '../server/record-actions.mjs';
import { fullQuote } from '../server/quote-definition.mjs';
import { reserve } from '../server/serials.mjs';
import { createApp } from '../server/main.mjs';
import { boardRows, matchesWindow, summarize } from '../server/boards.mjs';
import { boardDefinitions } from '../shared/boards.js';
import { access, calculate, people } from '../shared/model.js';
import { businessTime } from '../shared/participants.js';
import { checkSchema } from '../shared/validation.js';

const actor = (id) => people.find((p) => p.id === id);
const fixture = (t) => {
  const db = openStore(':memory:');
  t.after(() => db.close());
  return db;
};
const details = {
  project: '验收样单',
  projectType: 'assembly',
  customer: 'client_a',
  issuer: 'issuer_a',
  estimator: 'cost',
  approver: 'approval',
};
const raw = (db, r) => JSON.parse(getRecord(db, r.id).body);
const view = (db, r, id) => present(db, getRecord(db, r.id), actor(id));
function act(db, id, r, action, values = {}, extra = {}) {
  return writeRecord(db, actor(id), r?.id, {
    form: 'quote',
    version: 2,
    rev: r?.rev,
    action,
    values,
    requestId: randomUUID(),
    ...extra,
  });
}
const start = (db, values = {}) => act(db, 'sales', null, 'submit', { ...details, ...values });
const costValues = { _manual: { total: '80' }, cabinetQty: '2' };
function toReview(db) {
  let r = start(db);
  r = act(db, 'cost', r, 'submit', costValues);
  return act(db, 'sales', r, 'submit', { offer: '100' });
}
test('升级保留 1A 在途版与用户草稿，V3 模板可发布且升级可重复执行', (t) => {
  const db = openStore(':memory:', { installFullQuote: false });
  t.after(() => db.close());
  const v1 = version(db, 'quote', 1);
  const existing = writeRecord(db, actor('sales'), null, {
    form: 'quote',
    version: 1,
    action: 'save',
    values: { project: '旧草稿' },
    requestId: randomUUID(),
  });
  db.prepare("UPDATE forms SET draft=? WHERE id='quote'").run(
    JSON.stringify({ ...v1, description: '独立修改' }),
  );
  for (let i = 0; i < 2; i++)
    transaction(db, () => installQuote(db, sourcesFor, new Date().toISOString()));
  assert.equal(formRow(db, 'quote').published, 2);
  assert.equal(JSON.parse(formRow(db, 'quote').draft).description, '独立修改');
  assert.equal(view(db, existing, 'sales').version, 1);
  assert.deepEqual(version(db, 'quote', 1), v1);
  const s = version(db, 'quote', 2);
  assert.deepEqual(
    s.tabs.map((t) => t.title),
    ['报价备案', '成本核算', '商务报价', '报价审核', '项目跟踪', '辅助'],
  );
  assert.equal(s.fields.length, 54);
  assert.equal(s.fields.filter((f) => f.type !== 'heading').length, 46);
  assert.deepEqual(s.flow.nodes.map((n) => n.kind).sort(), [
    'cc',
    'cc',
    'end',
    'stage',
    'stage',
    'stage',
    'stage',
    'stage',
    'start',
  ]);
  assert.equal(s.flow.edges.length, 11);
  assert.equal(s.flow.edges.filter((e) => e.disabled).length, 1);
  assert.deepEqual(checkSchema(s, sourcesFor(db)), []);
  const bad = structuredClone(s);
  bad.flow.edges.find((e) => e.disabled).disabled = false;
  bad.flow.edges.find((e) => e.id === 'e8').when = { field: 'deleted', op: 'eq', value: 'no' };
  assert.match(checkSchema(bad, sourcesFor(db)).join(' '), /已删除字段/);
});
test('报价编号按北京时间重置，刷新互异，同一请求幂等，额度用尽拒绝重号', (t) => {
  const db = fixture(t),
    f = fullQuote.fields.find((f) => f.id === 'quoteNo'),
    stamp = '2026-02-01T15:59:59Z',
    midnight = '2026-02-01T16:00:00Z';
  const take = (key, date, id = 'sales', field = f) =>
    transaction(db, () => reserve(db, 'quote', 2, field, id, key, null, date));
  const one = take('first', stamp);
  assert.equal(one.value, 'BJ260201001');
  assert.equal(take('first', stamp).ticket, one.ticket);
  assert.equal(take('refresh', stamp).value, 'BJ260201002');
  assert.equal(take('next', midnight).value, 'BJ260202001');
  const small = { ...f, id: 'small', serial: { ...f.serial, digits: 1 } };
  for (let i = 1; i <= 9; i++) take('small' + i, stamp, 'sales', small);
  assert.match(take('small10', stamp, 'sales', small).value, /0$/);
  assert.throws(() => take('small11', stamp, 'sales', small), /位数已用尽/);
  const day = '2027-02-03T08:00:00Z';
  db.prepare('INSERT INTO serials VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    'cap',
    'quote',
    2,
    'quoteNo',
    '270203',
    999,
    'BJ270203999',
    'sales',
    'cap',
    null,
  );
  assert.equal(take('last-suffix', day).value, 'BJ270203000');
  assert.throws(() => take('after-final', day), /用尽/);
  const expired = take('yesterday', '2000-01-01T00:00:00Z');
  const draft = act(db, 'sales', null, 'save', {}, { tickets: { quoteNo: expired.ticket } });
  assert.notEqual(draft.values.quoteNo, expired.value);
  const stolen = take('other-person', new Date(), 'sales2');
  assert.throws(
    () => act(db, 'sales', draft, 'save', {}, { tickets: { quoteNo: stolen.ticket } }),
    /属于其他单据/,
  );
  assert.throws(() => act(db, 'sales', draft, 'save', { dailySeq: '999' }), /无权写入/);
});
test('小计、正数复核回退、两种比率及手工覆写按原口径执行', () => {
  const calc = (data) => calculate(fullQuote.fields, data).values;
  const base = {
    lines: [
      { qty: '2.5', price: '20.00' },
      { qty: '2', price: '15' },
    ],
    offer: '100',
    deal: '72',
  };
  let v = calc(base);
  assert.equal(v.lines[0].subtotal, '50');
  assert.equal(v.total, '80');
  assert.equal(v.profit, '20');
  assert.equal(v.quotedRate, '125');
  assert.equal(v.dealRate, '90');
  v = calc({ ...base, recheck: '90' });
  assert.equal(v.profit, '10');
  assert.equal(v.quotedRate, '111.11111111');
  assert.equal(v.dealRate, '90');
  assert.equal(calc({ ...base, recheck: '-1' }).quotedRate, '125');
  assert.equal(calc({ ...base, _manual: { profit: '18.125' } }).profit, '18.125');
  v = calc({ offer: '4', deal: '72', lines: [] });
  assert.equal(v.quotedRate, '0');
  assert.equal(v.dealRate, '0');
  assert.equal(calc({ ...base, offer: '', recheck: '90' }).profit, '-90');
  v = calc({ ...base, offer: '100.51', recheck: '3.1234567891' });
  assert.equal(v.profit, '97.87654321');
  assert.equal(v.quotedRate, '3233.59683807');
});
test('客户联动、权限、两种审核退回、双人候选、批准异常、手动回退与中标结案', (t) => {
  const db = fixture(t);
  let d = act(db, 'sales', null, 'save', details);
  const first = d.values.quoteNo;
  const ticket = transaction(db, () =>
    reserve(
      db,
      'quote',
      2,
      fullQuote.fields.find((f) => f.id === 'quoteNo'),
      'sales',
      'refresh-request',
      d.id,
    ),
  );
  d = act(
    db,
    'sales',
    d,
    'submit',
    { customer: 'client_b', numberAction: 'refresh' },
    { tickets: { quoteNo: ticket.ticket } },
  );
  assert.notEqual(d.values.quoteNo, first);
  assert.equal(d.assigned, 'user:cost');
  assert.equal(raw(db, d).owner, 'sales2');
  assert.equal(raw(db, d).customerShort, '星桥制造');
  assert.equal(raw(db, d).projectGroup, '成套起重');
  assert.equal(raw(db, d).secondApprover, 'approval2');
  assert.equal(raw(db, d).orderStatus, '未下单');
  assert.ok(view(db, d, 'manager').history.at(-1).copied.includes('manager'));
  assert.ok(!('total' in view(db, d, 'manager').values));
  assert.throws(() => view(db, d, 'tech'), /没有查看/);
  assert.equal(
    access(
      fullQuote,
      view(db, d, 'cost').permissionNode,
      fullQuote.fields.find((f) => f.id === 'lines'),
    ),
    'hide',
  );
  assert.throws(() => act(db, 'cost', d, 'submit', { lines: [] }), /无权写入/);
  assert.throws(
    () => act(db, 'cost', d, 'submit', { _manual: { total: '80' } }),
    (e) => e.issues.some((x) => x.includes('柜子数量')),
  );
  d = act(db, 'cost', d, 'submit', costValues);
  assert.equal(raw(db, d).costActor, '陈宁');
  assert.ok(raw(db, d).costAt);
  assert.equal(d.assigned, 'user:sales');
  d = act(db, 'sales', d, 'submit', { offer: '100.49', recheck: '90', _manual: { profit: '11' } });
  assert.equal(raw(db, d).offer, '100');
  assert.equal(raw(db, d).profit, '11');
  assert.equal(d.history.at(-1).changes[0].to, '11');
  assert.throws(
    () => act(db, 'review', d, 'submit', { _manual: { profit: '2' }, opinion: 'ok' }),
    /不允许覆写/,
  );
  d = act(db, 'review', d, 'submit', { opinion: 'costIssue' }, { comment: '核对成本' });
  assert.equal(d.node, 'cost');
  d = act(db, 'cost', d, 'submit');
  d = act(db, 'sales', d, 'submit');
  assert.equal(raw(db, d).opinion, undefined);
  d = act(db, 'review', d, 'submit', { opinion: 'offerIssue' });
  assert.equal(d.node, 'business');
  d = act(db, 'sales', d, 'submit', { _manual: { profit: '' } });
  assert.equal(raw(db, d).profit, '10');
  d = act(db, 'review', d, 'submit', { opinion: 'ok' }, { print: true });
  assert.equal(d.node, 'approve');
  assert.equal(d.assigned, 'users:approval,approval2');
  assert.deepEqual(view(db, d, 'approval2').backTargets, ['start', 'cost', 'business']);
  d = act(db, 'approval2', d, 'save', { approvalOpinion: 'no' });
  const rev = d.rev;
  assert.throws(() => act(db, 'approval2', d, 'submit'), /已删除字段/);
  assert.equal(getRecord(db, d.id).rev, rev);
  d = act(db, 'approval2', d, 'back', {}, { target: 'business' });
  assert.equal(d.node, 'business');
  d = act(db, 'sales', d, 'submit');
  d = act(db, 'review', d, 'submit', { opinion: 'ok' });
  assert.equal(raw(db, d).approvalOpinion, undefined);
  const before = d;
  d = act(db, 'approval', d, 'submit', { approvalOpinion: 'ok' });
  assert.throws(() => act(db, 'approval2', before, 'submit', { approvalOpinion: 'ok' }));
  assert.equal(d.node, 'track');
  d = act(db, 'sales', d, 'save', {
    followups: [{ _row: 'a', followAt: '2026-12-01T09:00:11', followNote: '已收到回复' }],
  });
  assert.throws(
    () => act(db, 'sales', d, 'submit'),
    (e) => e.issues.some((x) => x.includes('报价结案')),
  );
  d = act(db, 'sales', d, 'submit', { result: 'won', deal: '72' });
  assert.equal(d.phase, 'done');
  assert.equal(raw(db, d).dealRate, '90');
  assert.ok(raw(db, d).closedAt);
  assert.equal(d.values.followups[0].followNote, '已收到回复');
  assert.equal(d.history.filter((h) => h.action === '提交' && h.from === 'review').length, 4);
});
test('撤回、成本转交、交接人接手、流程结束与激活、跟踪丢标和提醒', (t) => {
  const db = fixture(t);
  const target = businessTime(new Date(Date.now() + 6 * 3600000));
  let d = start(db, { due: target });
  assert.equal(view(db, d, 'sales').canWithdraw, true);
  assert.equal(view(db, d, 'cost').deadline, new Date(target + '+08:00').toISOString());
  const firstNotices = db
    .prepare("SELECT * FROM notices WHERE record=? AND kind='reminder'")
    .all(d.id);
  assert.equal(firstNotices.filter((n) => n.actor === 'cost').length, 4);
  assert.equal(firstNotices.filter((n) => n.actor === 'review').length, 2);
  d = act(db, 'sales', d, 'withdraw');
  assert.equal(d.phase, 'draft');
  assert.equal(db.prepare("SELECT count(*) n FROM notices WHERE kind='reminder'").get().n, 0);
  d = act(db, 'sales', d, 'submit');
  d = act(db, 'cost', d, 'transfer', {}, { target: 'cost2' });
  assert.equal(d.assigned, 'user:cost2');
  assert.throws(() => act(db, 'cost', d, 'submit', costValues), /未分配/);
  assert.equal(view(db, d, 'sales').canWithdraw, false);
  d = act(db, 'service', d, 'handover', {}, { target: 'sales2' });
  d = act(db, 'cost2', d, 'submit', costValues);
  assert.equal(d.assigned, 'users:sales,sales2');
  d = act(db, 'sales2', d, 'submit', { offer: '95' });
  const due = view(db, d, 'review').deadline;
  assert.equal(new Date(due) - new Date(d.updated), 86400000);
  d = act(db, 'review', d, 'terminate');
  assert.equal(d.phase, 'stopped');
  // The source department group can reactivate its own submissions. A handover alone does not grant that operation.
  assert.equal(view(db,d,'sales').canReactivate,true);
  assert.throws(() => act(db, 'sales2', d, 'reactivate'));
  d = act(db, 'service', d, 'reactivate');
  assert.equal(d.node, 'review');
  assert.equal(d.phase, 'active');
  d = act(db, 'review', d, 'submit', { opinion: 'ok' });
  d = act(db, 'approval2', d, 'submit', { approvalOpinion: 'ok' });
  assert.equal(d.assigned, 'users:sales,sales2');
  assert.throws(
    () => act(db, 'sales2', d, 'submit', { result: 'lost' }),
    (e) => e.issues.some((x) => x.includes('成交价格')),
  );
  d = act(db, 'sales2', d, 'submit', { result: 'lost', deal: '0', lossReason: '客户取消招标' });
  assert.equal(d.phase, 'done');
  assert.equal(raw(db, d).dealRate, '0');
});
test('两张看板分别按提交与更新时间，显式限制明细与导出，保留失效组件', (t) => {
  const db = fixture(t),
    date = '2026-12-10T00:00:00Z';
  const rows = [
    {
      submitted: '2025-10-01T00:00:00Z',
      updated: '2026-12-01T00:00:00Z',
      offer: '100',
      deal: '90',
      result: 'won',
      status: 'done',
      projectType: '成套',
      customerShort: '甲',
      updatedMonth: '2026-12',
    },
    {
      submitted: '2026-12-01T00:00:00Z',
      updated: '2026-12-02T00:00:00Z',
      offer: '42.5',
      deal: '0',
      result: 'lost',
      status: 'done',
      projectType: '钣金',
      customerShort: '乙',
      updatedMonth: '2026-12',
    },
    {
      submitted: '2026-11-02T00:00:00Z',
      updated: '2026-11-30T16:10:00Z',
      offer: '20',
      deal: '3',
      result: '',
      status: 'active',
      projectType: '起重',
      customerShort: '乙',
      updatedMonth: '2026-12',
    },
  ];
  const sum = (id) =>
    Object.fromEntries(summarize(boardDefinitions[id].cards, rows, {}, date).map((c) => [c.id, c]));
  const m = sum('monthly'),
    a = sum('analysis');
  assert.equal(Object.keys(m).length, 10);
  assert.equal(Object.keys(a).length, 9);
  assert.equal(m['month-offer'].value, '162.5');
  assert.equal(m['month-won'].value, '93');
  assert.equal(m['month-lost'].value, '42.5');
  assert.equal(m['won-detail'].count, 1);
  assert.equal(m['lost-detail'].count, 1);
  assert.equal(m['active-type'].value, '20');
  assert.equal(m['open-client'].value, '20');
  assert.equal(m['open-manager'].kind, 'issue');
  assert.equal(a['year-offer'].value, '62.5');
  assert.equal(a['year-won'].value, '93');
  assert.equal(a['year-open'].value, '20');
  assert.equal(a['won-type'].value, '100');
  assert.equal(matchesWindow('2025-12-09T15:59:59Z', 'year', date), false);
  assert.equal(matchesWindow('2025-12-09T16:00:00Z', 'year', date), true);
  let d = toReview(db);
  d = act(db, 'review', d, 'submit', { opinion: 'ok' });
  d = act(db, 'approval', d, 'submit', { approvalOpinion: 'ok' });
  d = act(db, 'sales', d, 'submit', { result: 'won', deal: '75' });
  const real = (id) => summarize(boardDefinitions.monthly.cards, boardRows(db, actor(id)));
  assert.equal(real('admin').find((c) => c.id === 'won-detail').count, 1);
  assert.equal(real('tech').find((c) => c.id === 'month-offer').value, '0');
  assert.equal(real('manager').find((c) => c.id === 'won-detail').count, 1);
  assert.equal(real('approval2').find((c) => c.id === 'won-detail').count, 0);
});
test('HTTP 入口并发取号、幂等提交、流式附件下载、通知和汇总导出', async (t) => {
  const db = fixture(t),
    server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  enableFixtures(db);
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    async function client(name) {
      let cookie = '';
      async function req(path, method = 'GET', body, headers = {}) {
        const isBytes = Buffer.isBuffer(body);
        const res = await fetch(base + path, {
          method,
          headers: {
            Cookie: cookie,
            ...(body && !isBytes ? { 'Content-Type': 'application/json' } : {}),
            ...headers,
          },
          body: body ? (isBytes ? body : JSON.stringify(body)) : undefined,
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        return res;
      }
      assert.equal((await req('/auth/login','POST',{id:name,password:fixturePassword})).status,200);
      return req;
    }
    const [sales, tech, cost, admin] = await Promise.all(
      ['sales', 'tech', 'cost', 'admin'].map(client),
    );
    const ask = (requestId) =>
      sales('/numbers', 'POST', { form: 'quote', version: 2, field: 'quoteNo', requestId }).then(
        (r) => r.json(),
      );
    const [a, b, c] = await Promise.all([
      ask('duplicate-request'),
      ask('duplicate-request'),
      ask('different-request'),
    ]);
    assert.equal(a.ticket, b.ticket);
    assert.notEqual(a.ticket, c.ticket);
    const file = Buffer.alloc(1048576 + 119, 0x66);
    const filePath = '/files/content?form=quote&ver=2&field=files';
    const meta = {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent('工程图纸.txt'),
    };
    assert.equal((await tech(filePath, 'POST', file, meta)).status, 403);
    const up = await sales(filePath, 'POST', file, meta);
    assert.equal(up.status, 201);
    const f = await up.json();
    assert.equal(f.size, file.length);
    const tooMany = await sales('/records', 'POST', {
      form: 'quote',
      version: 2,
      action: 'save',
      values: { files: Array(11).fill(f) },
      requestId: randomUUID(),
    });
    assert.equal(tooMany.status, 422);
    const post = {
      form: 'quote',
      version: 2,
      values: { ...details, files: [f] },
      tickets: { quoteNo: a.ticket },
      action: 'submit',
      requestId: randomUUID(),
    };
    const r = await sales('/records', 'POST', post);
    assert.equal(r.status, 201);
    const d = await r.json(),
      repeat = await (await sales('/records', 'POST', post)).json();
    assert.equal(d.id, repeat.id);
    assert.equal(d.rev, repeat.rev);
    const forbidden = await tech('/files/' + f.id);
    assert.equal(forbidden.status, 403);
    const down = await cost('/files/' + f.id);
    assert.equal(down.status, 200);
    assert.deepEqual(Buffer.from(await down.arrayBuffer()), file);
    assert.equal((await tech('/records/' + d.id)).status, 403);
    const notice = (await (await cost('/notices')).json()).find(
      (n) => n.record === d.id && n.kind === 'task',
    );
    assert.ok(notice);
    await cost('/notices/' + notice.id + '/read', 'POST', {});
    assert.equal((await (await cost('/notices')).json()).find((n) => n.id === notice.id).seen, 1);
    const board = await (await admin('/boards/monthly')).json();
    assert.equal(board.cards.length, 10);
    assert.match(await (await admin('/boards/monthly/export/month-offer')).text(), /指标,金额/);
    assert.equal((await admin('/boards/monthly/export/won-detail')).status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
