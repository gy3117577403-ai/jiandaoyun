import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { test } from 'node:test';
import { createApp } from '../server/main.mjs';
import { directory } from '../server/accounts.mjs';
import { publishDefinition } from '../server/publishing.mjs';
import { writeRecord } from '../server/record-actions.mjs';
import { openStore, transaction, version } from '../server/store.mjs';
import { enableFixtures, fixturePassword } from './trial-accounts.mjs';

const december = '2026-12-31T15:59:58.000Z';
const january = '2026-12-31T16:00:10.000Z';
const form = 'a1-contract';
const contract = (quote = '', fields = {}) => ({
  hasQuote: quote ? 'yes' : 'no', quoteRef: quote, buyer: 'client_a', supplier: 'issuer_a', salesManager: 'sales',
  signedAt: '2026-12-31T09:30', description: '报价回写试用合同', paymentTerms: '样单', urgency: 'regular', deliveryTerms: '样单',
  orderItems: [{ _row: 'line', job: 'JW', internalCode: 'IW', purchaseNo: 'PW', itemCode: 'SAMPLE-01',
    itemName: '试用机柜', cabinet: 'contract_option_0', spec: '600×800×2000', qty: '2', qtyUnit: 'contract_option_7',
    price: '100.00', deliveryAt: '2027-01-12T09:00', needsDrawing: 'yes' }],
  ...fields,
});

const submit = (values, extra = {}) => ({ action: 'submit', requestId: randomUUID(), values, ...extra });
const register = (quote, ver, fields, extra) => submit(contract(quote, fields), { form, version: ver, ...extra });
const get = (client, id) => client('/records/' + id);
const edit = (client, doc, values, extra = {}, status = 200) => client('/records/' + doc.id, 'PATCH', submit(values, {
  rev: doc.rev, task: doc.taskId, taskRev: doc.taskRev, ...extra,
}), status);
const read = (db, id) => db.prepare('SELECT * FROM records WHERE id=?').get(id);
const state = (db, id) => JSON.parse(read(db, id).body).orderStatus;
const events = (admin) => admin('/forms/' + form + '/writeback');
const total = (db, table) => db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n;
const quoteValues = (project = '隔离报价') => ({
  project, projectType: 'sheet', customer: 'client_a', issuer: 'issuer_a', estimator: 'cost', approver: 'approval',
});
const quoteBody = (project) => submit(quoteValues(project), { form: 'quote', version: 2 });
const quote = (client, project) => client('/records', 'POST', quoteBody(project), 201);

async function site(t) {
  const db = openStore(':memory:');
  enableFixtures(db);
  let stamp = december;
  const server = createApp(db, undefined, { recordClock: () => new Date(stamp) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((done) => server.close(done));
    db.close();
  });
  return {
    db,
    time: (date) => { stamp = date; },
    async as(id) {
      let cookie = '';
      const origin = 'http://127.0.0.1:' + server.address().port + '/api';
      async function call(path, method = 'GET', body, expected = 200) {
        const res = await fetch(origin + path, { method,
          headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        const result = await res.json();
        assert.equal(res.status, expected, id + ' ' + path + ' ' + (result.message || '') + ' ' + (result.issues || []).join('、'));
        return result;
      }
      await call('/auth/login', 'POST', { id, password: fixturePassword });
      return call;
    },
  };
}

async function publish(admin, overrides, expected = 200) {
  const d = await admin('/forms/' + form + '/draft');
  const rule = { ...d.schema.writeback, enabled: true, event: 'submit', node: 'start', returnMode: 'restore', ...overrides };
  return admin('/forms/' + form + '/publish', 'POST', { rev: d.rev, schema: { ...d.schema, writeback: rule } }, expected);
}

test('原站待核配置默认停用，未选时点不能启用，权限及无报价兼容', async (t) => {
  const { db, as } = await site(t);
  const [admin, sales, other] = await Promise.all(['admin', 'sales', 'sales2'].map(as));
  const draft = await admin('/forms/' + form + '/draft');
  assert.equal(draft.published, 3);
  assert.equal(draft.publishedWriteback, false);
  assert.equal(draft.schema.writeback.event, '');
  assert.equal(draft.schema.writeback.enabled, false);
  assert.equal(version(db, form, 3).writeback, undefined);
  assert.match((await publish(admin, { event: '' }, 422)).issues.join('、'), /回写触发节点/);
  const q = await quote(sales);
  const previous = await sales('/records', 'POST', register(q.id, 3), 201);
  assert.equal(previous.values._refs.quoteRef.record, q.id);
  assert.equal(state(db, q.id), '未下单');
  const release = await publish(admin);
  assert.equal(release.publishedWriteback, true);

  await other('/forms/' + form + '/writeback', 'GET', undefined, 403);
  await other('/records', 'POST', register(q.id, release.published), 403);
  const noQuote = await sales('/records', 'POST', register('', release.published), 201);
  const noReference = await sales('/records', 'POST', register('', release.published, { hasQuote: 'yes' }), 201);
  assert.ok(noQuote.id && noReference.id);
  assert.equal(total(db, 'writeback_links'), 0);
  assert.deepEqual(await events(admin), []);
});

test('触发回写和重放仅写一次，取消同报价候选并保留历史快照和看板日期', async (t) => {
  const { db, as, time } = await site(t);
  const [admin, sales] = await Promise.all(['admin', 'sales'].map(as));
  const q = await quote(sales);
  const before = read(db, q.id);
  const rel = await publish(admin);
  const priorCandidates = (await sales('/forms/' + form + '/live')).sources.quote.rows;
  assert.equal(priorCandidates.find((r) => r.id === q.id).unavailableFor, undefined);
  time(january);
  const request = register(q.id, rel.published);
  const first = await sales('/records', 'POST', request, 201);
  const replay = await sales('/records', 'POST', request, 201);
  assert.equal(first.id, replay.id);
  const after = read(db, q.id);
  assert.deepEqual(JSON.parse(after.body), { ...JSON.parse(before.body), orderStatus: '已下单' });
  assert.equal(after.rev, before.rev + 1);
  assert.equal(after.history, before.history);
  assert.equal(after.updated, before.updated);
  assert.equal(total(db, 'writeback_links'), 1);
  const log = await events(admin);
  assert.deepEqual(log.map((e) => [e.action, e.node, e.actor, e.before, e.after]), [['apply', 'start', 'sales', '未下单', '已下单']]);
  assert.equal(log[0].at, january);
  assert.deepEqual((await sales('/forms/' + form + '/live')).sources.quote.rows.find((r) => r.id === q.id).unavailableFor, ['quoteRef']);
  const reopened = await get(sales, first.id);
  assert.deepEqual(reopened.values._refs.quoteRef, first.values._refs.quoteRef);
  assert.equal(reopened.sources.quote.rows.find((r) => r.id === q.id).unavailableFor, undefined);
  assert.equal(reopened.sources.quote.rows.find((r) => r.id === q.id).values.orderStatus, undefined);
  await sales('/records', 'POST', register(q.id, rel.published), 409);
  assert.equal(total(db, 'writeback_events'), 1);
});

test('撤回越过触发点恢复原值并释放占用，重提和普通退回按配置处理', async (t) => {
  const { db, as } = await site(t);
  const [admin, sales, review] = await Promise.all(['admin', 'sales', 'a1Review'].map(as));
  const q = await quote(sales);
  const rel = await publish(admin, { allowBlank: true });
  const empty = JSON.parse(read(db, q.id).body);
  delete empty.orderStatus;
  db.prepare('UPDATE records SET body=? WHERE id=?').run(JSON.stringify(empty), q.id);
  const first = await sales('/records', 'POST', register(q.id, rel.published), 201);
  const returned = await edit(sales, first, undefined, { action: 'withdraw' });
  assert.equal(returned.phase, 'draft');
  assert.equal(Object.hasOwn(JSON.parse(read(db, q.id).body), 'orderStatus'), false);
  assert.equal(total(db, 'writeback_links'), 0);
  const resent = await edit(sales, returned, {});
  assert.equal(resent.values.contractNo, first.values.contractNo);
  assert.equal(state(db, q.id), '已下单');
  await edit(sales, resent, { proofed: 'checked' });
  const reviewTask = await get(review, resent.id);
  await edit(review, reviewTask, {}, { action: 'back', target: 'proof', comment: '回到校对' });
  assert.equal(state(db, q.id), '已下单');
  assert.deepEqual((await events(admin)).map((e) => e.action), ['apply', 'restore', 'apply']);
  assert.equal(total(db, 'writeback_links'), 1);

  const retain = await publish(admin, { returnMode: 'retain' });
  const q2 = await quote(sales, '保留占用样例');
  const claimed = await sales('/records', 'POST', register(q2.id, retain.published), 201);
  const held = await edit(sales, claimed, undefined, { action: 'withdraw' });
  assert.equal(state(db, q2.id), '已下单');
  await edit(sales, held, { hasQuote: 'no' }, { action: 'save' }, 409);
  await edit(sales, held, {});
  assert.equal((await events(admin)).filter((e) => e.target === q2.id).length, 1);

  const proofRule = await publish(admin, { node: 'proof' });
  const q3 = await quote(sales, 'V26 手动回退样例');
  const proof = await sales('/records', 'POST', register(q3.id, proofRule.published), 201);
  assert.equal(state(db, q3.id), '未下单');
  await edit(sales, proof, { proofed: 'checked' });
  assert.equal(state(db, q3.id), '已下单');
  await edit(review, await get(review, proof.id), {}, { action: 'back', target: 'proof', comment: '回退校对后重新确认' });
  assert.equal(state(db, q3.id), '未下单');
  const redo = await get(sales, proof.id);
  assert.equal(redo.values.contractNo, proof.values.contractNo);
  await edit(sales, redo, {});
  assert.deepEqual((await events(admin)).filter((e) => e.target === q3.id).map((e) => e.action), ['apply', 'restore', 'apply']);
});

test('晚于登记的触发节点用原引用权限办理，同一报价失败的一单留在原节点', async (t) => {
  const { db, as } = await site(t);
  const [admin, sales, review] = await Promise.all(['admin', 'sales', 'a1Review'].map(as));
  const q = await quote(sales);
  const rel = await publish(admin, { node: 'review' });
  const [one, two] = await Promise.all([
    sales('/records', 'POST', register(q.id, rel.published), 201),
    sales('/records', 'POST', register(q.id, rel.published), 201),
  ]);
  await edit(sales, one, { proofed: 'checked' });
  await edit(sales, two, { proofed: 'checked' });
  assert.equal(state(db, q.id), '未下单');
  assert.equal(total(db, 'writeback_links'), 0);
  const firstReview = await get(review, one.id);
  const secondReview = await get(review, two.id);
  assert.equal(firstReview.values._refs?.quoteRef, undefined);
  await edit(review, firstReview, { contractAgreed: 'yes' });
  await edit(review, secondReview, { contractAgreed: 'yes' }, {}, 409);
  assert.equal(state(db, q.id), '已下单');
  const unchanged = await get(review, two.id);
  assert.equal(unchanged.taskId, secondReview.taskId);
  assert.equal(unchanged.rev, secondReview.rev);
  assert.deepEqual(unchanged.pendingTasks.map((task) => task.node), ['review']);
  assert.deepEqual((await events(admin)).map((e) => [e.node, e.actor]), [['review', 'a1Review']]);
});

test('整单完成事件等待所有分支并按配置刷新业务更新时间', async (t) => {
  const { db, as, time } = await site(t);
  const [admin, sales, review, design, tech, powder] = await Promise.all(['admin', 'sales', 'a1Review', 'a1Design', 'tech', 'a1Quality'].map(as));
  const q = await quote(sales);
  const rel = await publish(admin, { event: 'finish', touchUpdated: true });
  const entry = await sales('/records', 'POST', register(q.id, rel.published), 201);
  await edit(sales, entry, { proofed: 'checked' });
  await edit(review, await get(review, entry.id), { contractAgreed: 'yes' });
  await edit(design, await get(design, entry.id), { designNeeded: 'yes', technicalOwner: 'tech' });
  const materials = await edit(tech, await get(tech, entry.id), { nonstandard: 'yes', earlyPurchase: 'no' });
  assert.equal(materials.phase, 'active');
  assert.equal(state(db, q.id), '未下单');
  time(january);
  await edit(powder, await get(powder, entry.id), { powderArrived: 'self' });
  assert.equal((await get(sales, entry.id)).phase, 'done');
  assert.equal(state(db, q.id), '已下单');
  assert.equal(read(db, q.id).updated, january);
  assert.deepEqual((await events(admin)).map((e) => e.node), ['powder']);
});

test('目标写入之后模拟审计失败，两表状态、待办、编号和请求凭据一并回滚', async (t) => {
  const { db, as } = await site(t);
  const [admin, sales] = await Promise.all(['admin', 'sales'].map(as));
  const q = await quote(sales);
  const original = read(db, q.id);
  const rel = await publish(admin);
  const request = register(q.id, rel.published);
  const forceFailure = () => db.exec(`CREATE TRIGGER isolated_writeback_failure BEFORE INSERT ON writeback_events
    BEGIN SELECT RAISE(ABORT, 'simulated isolated writeback audit failure'); END;`);
  const allowWrites = () => db.exec('DROP TRIGGER isolated_writeback_failure');
  forceFailure();
  assert.throws(() => writeRecord(db, { id: 'sales' }, null, request, january), /simulated isolated/);
  assert.deepEqual(read(db, q.id), original);
  for (const table of ['flow_tasks', 'monthly_serials', 'writeback_events', 'writeback_links'])
    assert.equal(total(db, table), 0);
  assert.equal(db.prepare('SELECT 1 FROM records WHERE form=?').get(form), undefined);
  assert.equal(db.prepare('SELECT 1 FROM requests WHERE token=?').get(request.requestId), undefined);
  allowWrites();
  const accepted = await sales('/records', 'POST', request, 201);
  const beforeWithdraw = read(db, accepted.id);
  const beforeTarget = read(db, q.id);
  const withdrawal = submit(undefined, {
    action: 'withdraw', rev: accepted.rev, task: accepted.taskId, taskRev: accepted.taskRev,
  });
  forceFailure();
  assert.throws(() => writeRecord(db, { id: 'sales' }, accepted.id, withdrawal, january), /simulated isolated/);
  assert.deepEqual(read(db, accepted.id), beforeWithdraw);
  assert.deepEqual(read(db, q.id), beforeTarget);
  assert.equal(db.prepare('SELECT status FROM flow_tasks WHERE id=?').get(accepted.taskId).status, 'open');
  assert.equal(total(db, 'writeback_links'), 1);
  assert.equal(total(db, 'writeback_events'), 1);
  allowWrites();
  await sales('/records/' + accepted.id, 'PATCH', withdrawal);
  assert.equal(state(db, q.id), '未下单');
  assert.equal(total(db, 'writeback_links'), 0);
});

test('两个 SQLite 连接同时提交引用同一报价，仅一份合同取得占用', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'form-studio-writeback-'));
  const path = join(dir, 'test.sqlite');
  const db = openStore(path);
  const workers = [];
  t.after(async () => {
    await Promise.all(workers.map((worker) => worker.terminate()));
    db.close();
    for (const file of [path, path + '-wal', path + '-shm']) {
      try { unlinkSync(file); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    rmdirSync(dir);
  });
  const draft = db.prepare('SELECT * FROM forms WHERE id=?').get(form);
  const schema = JSON.parse(draft.draft);
  schema.writeback = { ...schema.writeback, enabled: true, event: 'submit', node: 'start', returnMode: 'restore' };
  const published = transaction(db, () => {
    const v = publishDefinition(db, form, schema, directory(db), december);
    db.prepare('UPDATE forms SET published=?,draft=? WHERE id=?').run(v, JSON.stringify(schema), form);
    return v;
  });
  const q = writeRecord(db, { id: 'sales' }, null, quoteBody(), december);
  const gate = new SharedArrayBuffer(4);
  const code = `
    import { parentPort, workerData } from 'node:worker_threads';
    import { openStore } from ${JSON.stringify(new URL('../server/store.mjs', import.meta.url).href)};
    import { writeRecord } from ${JSON.stringify(new URL('../server/record-actions.mjs', import.meta.url).href)};
    const db = openStore(workerData.path);
    parentPort.postMessage('ready');
    Atomics.wait(new Int32Array(workerData.gate), 0, 0, 5000);
    try {
      const result = writeRecord(db, { id: workerData.actor }, null, workerData.request, workerData.stamp);
      parentPort.postMessage({ result: result.id });
    } catch (error) {
      parentPort.postMessage({ status: error.status, message: error.message });
    } finally { db.close(); }
  `;
  const calls = ['sales', 'service'].map((actor) => {
    const worker = new Worker(code, { eval: true, workerData: {
      path, actor, gate, request: register(q.id, published), stamp: january,
    } });
    workers.push(worker);
    return once(worker, 'message').then(([ready]) => {
      assert.equal(ready, 'ready');
      return { result: once(worker, 'message') };
    });
  });
  const ready = await Promise.all(calls);
  Atomics.store(new Int32Array(gate), 0, 1);
  Atomics.notify(new Int32Array(gate), 0);
  const results = (await Promise.all(ready.map((w) => w.result))).flat();
  assert.equal(results.filter((r) => r.result).length, 1);
  assert.deepEqual(results.filter((r) => r.status).map((r) => r.status), [409]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM records WHERE form=?').get(form).n, 1);
  assert.equal(state(db, q.id), '已下单');
  assert.equal(total(db, 'writeback_links'), 1);
  assert.equal(total(db, 'writeback_events'), 1);
});
