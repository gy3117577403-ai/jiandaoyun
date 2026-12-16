import { enableFixtures, fixturePassword } from './trial-accounts.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/main.mjs';
import { openStore, sourcesFor } from '../server/store.mjs';
import { blankSchema, makeField, calculate, nextTransition } from '../shared/model.js';
import { checkSchema } from '../shared/validation.js';
import { initialForms } from '../server/seed.mjs';

async function site(t, path = ':memory:') {
  const db = openStore(path, { installFullQuote: false }),
    srv = createApp(db).listen(0, '127.0.0.1');
  await once(srv, 'listening');
  enableFixtures(db);
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await new Promise((resolve) => srv.close(resolve));
    db.close();
  }
  t.after(close);
  const origin = 'http://127.0.0.1:' + srv.address().port;
  async function client(user) {
    let cookie = '';
    async function call(path, method = 'GET', body, status = 200) {
      const r = await fetch(origin + '/api' + path, {
        method,
        headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
      const json = await r.json();
      assert.equal(r.status, status, path + ': ' + JSON.stringify(json).slice(0, 350));
      return json;
    }
    await call('/auth/login','POST',{id:user,password:fixturePassword});
    return { call, cookie };
  }
  return { db, client, origin, close };
}
const key = () => crypto.randomUUID();
const body = (rev, action, values) => ({ rev, action, values, requestId: key() });
test('重办时可保留分支选项，审核轨迹保留原决定', async (t) => {
  const { client } = await site(t);
  const [admin, sales, cost, review] = await Promise.all(
    ['admin', 'sales', 'cost', 'review'].map(client),
  );
  const draft = await admin.call('/forms/quote/draft');
  draft.schema.flow.nodes.find((node) => node.id === 'review').reselectOnReturn = false;
  const live = await admin.call('/forms/quote/publish', 'POST', {
    rev: draft.rev,
    schema: draft.schema,
  });
  let record = await sales.call(
    '/records',
    'POST',
    {
      form: 'quote',
      version: live.published,
      action: 'submit',
      requestId: key(),
      values: { project: '复办选择', customer: 'client_b', estimator: 'cost' },
    },
    201,
  );
  const path = '/records/' + record.id;
  record = await cost.call(
    path,
    'PATCH',
    body(record.rev, 'submit', { lines: [{ _row: 'part', qty: '1', price: '100' }] }),
  );
  record = await sales.call(path, 'PATCH', body(record.rev, 'submit', { offer: '150' }));
  record = await review.call(path, 'PATCH', body(record.rev, 'submit', { opinion: 'offerIssue' }));
  record = await sales.call(path, 'PATCH', body(record.rev, 'submit', { offer: '140' }));
  const again = await review.call(path);
  assert.equal(again.node, 'review');
  assert.equal(again.values.opinion, 'offerIssue');
  assert.ok(again.history.some((h) => h.decision === '不同意－报价问题'));
});

test('本机数据库关闭重开可恢复草稿、记录与附件', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'form-studio-1a-store-'));
  const path = join(dir, 'studio.sqlite');
  let first, second;
  try {
    first = await site(t, path);
    const admin = await first.client('admin');
    const design = await admin.call('/forms/archive/draft');
    design.schema.description = '重启前保存的设计草稿';
    await admin.call('/forms/archive/draft', 'PUT', { rev: design.rev, schema: design.schema });
    const file = await admin.call(
      '/files',
      'POST',
      { name: '资料.txt', data: Buffer.from('可重开').toString('base64') },
      201,
    );
    const record = await admin.call(
      '/records',
      'POST',
      {
        form: 'archive',
        version: 1,
        action: 'submit',
        requestId: key(),
        values: { docName: '重启验收', docNo: 'A-01', docs: [file] },
      },
      201,
    );
    await first.close();
    second = await site(t, path);
    const reader = await second.client('admin');
    const reopened = await reader.call('/records/' + record.id);
    assert.equal(reopened.values.docName, '重启验收');
    assert.equal(reopened.version, 1);
    assert.equal(
      (await reader.call('/forms/archive/draft')).schema.description,
      '重启前保存的设计草稿',
    );
    assert.notEqual(reopened.schema.description, '重启前保存的设计草稿');
    const downloaded = await fetch(second.origin + '/api/files/' + file.id, {
      headers: { Cookie: reader.cookie },
    });
    assert.equal(await downloaded.text(), '可重开');
  } finally {
    await second?.close();
    await first?.close();
    for (const suffix of ['', '-shm', '-wal', '-journal']) rmSync(path + suffix, { force: true });
    rmdirSync(dir);
  }
});
test('资料带值、重复提交、两条退回、字段授权及在途版本', async (t) => {
  const { client } = await site(t);
  const [a, s, c, r, p] = await Promise.all(
    ['admin', 'sales', 'cost', 'review', 'approval'].map(client),
  );
  await s.call('/forms/quote/draft', 'GET', null, 403);
  const first = {
    form: 'quote',
    version: 1,
    action: 'save',
    values: { project: '核对工程', customer: 'client_a', estimator: 'cost' },
    requestId: key(),
  };
  const [draft, retry] = await Promise.all([
    s.call('/records', 'POST', first, 201),
    s.call('/records', 'POST', first, 201),
  ]);
  assert.equal(draft.id, retry.id);
  assert.equal(draft.values.customerShort, '云川装备');
  assert.equal(draft.values.owner, 'sales');
  assert.ok(!('lines' in draft.values));
  const path = '/records/' + draft.id;
  const changed = await s.call(path, 'PATCH', body(draft.rev, 'save', { customer: 'client_b' }));
  assert.equal(changed.values.customerShort, '星桥制造');
  assert.equal(changed.values.owner, 'sales2');
  await s.call(path, 'PATCH', body(draft.rev, 'save', {}), 409);
  const submit = body(changed.rev, 'submit', {});
  const sent = await s.call(path, 'PATCH', submit);
  const repeat = await s.call(path, 'PATCH', submit);
  assert.equal(sent.node, 'cost');
  assert.equal(repeat.rev, sent.rev);
  assert.equal(sent.assigned, 'user:cost');
  const design = await a.call('/forms/quote/draft');
  design.schema.fields.find((f) => f.id === 'lines').columns.find((f) => f.id === 'price').label =
    '成本单价';
  const posted = await a.call('/forms/quote/publish', 'POST', {
    schema: design.schema,
    rev: design.rev,
  });
  assert.equal(posted.published, 2);
  assert.equal((await s.call('/forms/quote/live')).version, 2);
  await a.call('/forms/quote/draft', 'PUT', { schema: design.schema, rev: design.rev }, 409);
  await s.call(path, 'PATCH', body(sent.rev, 'submit', { lines: [] }), 403);
  const lines = [
    { _row: 'r1', qty: '2', price: '300' },
    { _row: 'r2', qty: '1', price: '150' },
  ];
  let record = await c.call(path, 'PATCH', body(sent.rev, 'save', { lines }));
  assert.equal(record.values.total, '750.00');
  assert.equal(record.version, 1);
  assert.equal(
    record.schema.fields.find((f) => f.id === 'lines').columns.find((f) => f.id === 'price').label,
    '单价',
  );
  lines[0].qty = '3';
  record = await c.call(path, 'PATCH', body(record.rev, 'submit', { lines }));
  assert.equal(record.node, 'business');
  assert.equal(record.values.total, '1050.00');
  record = await s.call(path, 'PATCH', body(record.rev, 'submit', { offer: '1300' }));
  assert.equal(record.node, 'review');
  await r.call(path, 'PATCH', body(record.rev, 'save', { lines: [] }), 403);
  await r.call(path, 'PATCH', body(record.rev, 'save', { total: '1' }), 403);
  record = await r.call(path, 'PATCH', body(record.rev, 'submit', { opinion: 'costIssue' }));
  assert.equal(record.node, 'cost');
  record = await c.call(path, 'PATCH', body(record.rev, 'submit', {}));
  record = await s.call(path, 'PATCH', body(record.rev, 'submit', {}));
  assert.ok(!record.values.opinion);
  record = await r.call(path, 'PATCH', body(record.rev, 'submit', { opinion: 'offerIssue' }));
  assert.equal(record.node, 'business');
  record = await s.call(path, 'PATCH', body(record.rev, 'submit', { offer: '1200' }));
  record = await r.call(path, 'PATCH', body(record.rev, 'submit', { opinion: 'ok' }));
  assert.equal(record.assigned, 'role:approval');
  record = await p.call(path, 'PATCH', body(record.rev, 'submit', { approvalMemo: '确认' }));
  assert.equal(record.phase, 'done');
  assert.equal(record.version, 1);
  assert.deepEqual(
    record.history.filter((h) => h.decision).map((h) => h.decision),
    ['不同意－成本问题', '不同意－报价问题', '同意'],
  );
  const list = await s.call('/records');
  assert.equal(list.filter((x) => x.form === 'quote').length, 1);
});
test('失效引用、循环公式和断开的节点被拒绝发布，草稿与已发布版隔离', async (t) => {
  const { client, db } = await site(t),
    a = await client('admin'),
    d = await a.call('/forms/quote/draft');
  d.schema.fields = d.schema.fields.filter((f) => f.id !== 'opinion');
  const saved = await a.call('/forms/quote/draft', 'PUT', { rev: d.rev, schema: d.schema });
  assert.equal(saved.changed, true);
  const err = await a.call(
    '/forms/quote/publish',
    'POST',
    { rev: saved.rev, schema: d.schema },
    422,
  );
  assert.ok(err.issues.some((x) => x.includes('报价审核') && x.includes('已删除字段')));
  assert.ok((await a.call('/forms/quote/live')).schema.fields.some((f) => f.id === 'opinion'));
  const q = structuredClone(initialForms.at(-1)[1]);
  const line = q.fields.find((f) => f.id === 'lines');
  line.columns.at(-1).rule.a = 'subtotal';
  q.flow.edges = q.flow.edges.filter((e) => e.from !== 'cost');
  q.flow.nodes.find((n) => n.id === 'cost').assign.value = 'missing';
  const problems = checkSchema(q, sourcesFor(db));
  assert.ok(problems.some((x) => x.includes('公式循环')));
  assert.ok(problems.some((x) => x.includes('没有出口')));
  assert.ok(problems.some((x) => x.includes('办理人')));
});
test('从空白定义发布文件备案，附件鉴权、持久化读取及普通登记', async (t) => {
  const { client, origin } = await site(t),
    a = await client('admin'),
    s = await client('sales'),
    c = await client('cost');
  const d = await a.call('/forms', 'POST', { title: '验收文件备案' }, 201);
  const schema = d.schema;
  const tab = schema.tabs[0].id;
  const fields = ['文件名称', '文件编号', '版本号'].map((label) => makeField('text', tab, label));
  const file = makeField('file', tab, '附件'),
    state = makeField('select', tab, '有效性');
  state.options = [
    { id: 'on', label: '有效' },
    { id: 'off', label: '失效' },
  ];
  fields[0].required = true;
  schema.fields = [...fields, state, file];
  const published = await a.call('/forms/' + d.id + '/publish', 'POST', { rev: d.rev, schema });
  assert.equal(published.published, 1);
  const uploaded = await s.call(
    '/files',
    'POST',
    { name: '示例.txt', data: Buffer.from('测试文件').toString('base64') },
    201,
  );
  const req = {
    form: d.id,
    version: 1,
    action: 'submit',
    values: { [file.id]: [uploaded] },
    requestId: key(),
  };
  await s.call('/records', 'POST', req, 422);
  req.values[fields[0].id] = '文件甲';
  req.values[state.id] = 'on';
  const rec = await s.call('/records', 'POST', req, 201);
  assert.equal(rec.phase, 'stored');
  const reloaded = await s.call('/records/' + rec.id);
  assert.equal(reloaded.values[file.id][0].name, '示例.txt');
  await c.call('/records/' + rec.id, 'GET', null, 403);
  const noFile = await fetch(origin + '/api/files/' + uploaded.id, {
    headers: { Cookie: c.cookie },
  });
  assert.equal(noFile.status, 403);
  const yesFile = await fetch(origin + '/api/files/' + uploaded.id, {
    headers: { Cookie: s.cookie },
  });
  assert.equal(await yesFile.text(), '测试文件');
});
test('小数、空输入、零与手工覆写的计算语义', () => {
  const s = structuredClone(initialForms.at(-1)[1]);
  const cols = s.fields.find((f) => f.id === 'lines').columns;
  cols.at(-1).allowOverride = true;
  let data = calculate(s.fields, {
    lines: [
      { qty: '2', price: '0.15' },
      { qty: '0', price: '3' },
    ],
  }).values;
  assert.equal(data.total, '0.30');
  assert.equal(data.lines[1].subtotal, '0.00');
  data = calculate(s.fields, {
    lines: [
      { qty: '', price: '3' },
      { qty: '2', price: '3', _manual: { subtotal: '5' } },
    ],
  }).values;
  assert.equal(data.lines[0].subtotal, '');
  assert.equal(data.total, '5.00');
});
test('只读金额可回显，隐藏源字段时沿用服务端的计算结果', () => {
  const schema = initialForms.at(-1)[1];
  const node = { kind: 'stage', permissions: { lines: 'hide' } };
  const persisted = calculate(schema.fields, { total: '750.00' }, { schema, node }).values;
  assert.equal(persisted.total, '750.00');
  assert.ok(!('lines' in persisted));
  const masked = { lines: [{ qty: '2', subtotal: '600.00' }], total: '600.00' };
  const result = calculate(schema.fields, masked, {
    schema,
    node: { kind: 'stage', permissions: { price: 'hide' } },
  }).values;
  assert.equal(result.lines[0].subtotal, '600.00');
  assert.equal(result.total, '600.00');
});
test('数值条件按十进制比较，同目的地保留实际命中的判断', () => {
  const schema = structuredClone(initialForms.at(-1)[1]);
  schema.flow.edges = [
    {
      id: 'amount',
      from: 'review',
      to: 'approve',
      when: { field: 'offer', op: 'eq', value: '1200' },
    },
    { id: 'other', from: 'review', to: 'approve' },
  ];
  assert.equal(nextTransition(schema, 'review', { offer: '1200.00' }).edge.id, 'amount');
  assert.equal(nextTransition(schema, 'review', { offer: '1000' }).edge.id, 'other');
});
