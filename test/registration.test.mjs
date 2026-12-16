import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createApp } from '../server/main.mjs';
import { openStore } from '../server/store.mjs';
import { enableFixtures, fixturePassword } from './trial-accounts.mjs';
import { contractNumberSources, upperRmb } from '../shared/registration.js';

const december = '2026-12-31T15:59:59.999Z';
const january = '2026-12-31T16:00:00.000Z';

function database() {
  const dir = mkdtempSync(join(tmpdir(), 'form-studio-registration-'));
  const path = join(dir, 'test.sqlite');
  return { path, remove() {
    for (const file of [path, path + '-wal', path + '-shm']) {
      try { unlinkSync(file); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    rmdirSync(dir);
  } };
}

async function listen(db, time = () => new Date(december)) {
  const server = createApp(db, undefined, { recordClock: time }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function session(port, actor) {
  let cookie = '';
  const call = async (path, method = 'GET', body, status = 200) => {
    const reply = await fetch('http://127.0.0.1:' + port + '/api' + path, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (reply.headers.has('set-cookie')) cookie = reply.headers.get('set-cookie').split(';')[0];
    const result = await reply.json();
    assert.equal(reply.status, status, path + ' ' + result.message + ' ' + (result.issues || []).join('、'));
    return result;
  };
  await call('/auth/login', 'POST', { id: actor, password: fixturePassword });
  return call;
}

const entry = (values, extra = {}) => ({
  form: 'a1-contract', version: 2, action: 'submit', requestId: randomUUID(), values, ...extra,
});
const legacyFields = {
  hasQuote: 'no', buyer: 'client_a', supplier: 'issuer_a', salesManager: 'sales',
  signedAt: '2027-01-04T08:00', description: '隔离合同样单',
};
const line = {
  job: 'J-01', internalCode: 'I-01', purchaseNo: 'P-01', itemCode: 'SAMPLE-01', refreshName: 'refresh',
  itemName: '机柜', cabinet: 'contract_option_0', spec: '600×800×2000', qty: '4', canceledQty: '1',
  qtyUnit: 'contract_option_7', price: '100.20', deliveryAt: '2027-01-20T12:30', needsDrawing: 'no',
};
const details = {
  ...legacyFields, paymentTerms: '按约付款', urgency: 'regular', deliveryTerms: '示例联系人收货',
  orderItems: [{ ...line, _row: 'row_a' }, { ...line, _row: 'row_b', itemCode: '无匹配试用编码', qty: '2', canceledQty: '0', price: '50.00' }],
};

test('A1 发布版含完整设计字段，两方带值、明细取消量、大写、产品编码和报价状态可重开', async (t) => {
  const db = openStore(':memory:', { installParallelContract: false });
  enableFixtures(db);
  const server = await listen(db);
  t.after(async () => { await server.close(); db.close(); });
  const [sales, admin] = await Promise.all(['sales', 'admin'].map((id) => session(server.port, id)));
  const live = await sales('/forms/a1-contract/live');
  assert.equal(live.version, 2);
  assert.equal(live.schema.tabs.length, 12);
  assert.equal(live.schema.fields.find((f) => f.id === 'orderItems').columns.length, 40);
  assert.equal(live.schema.fields.find((f) => f.id === 'purchaseRequestedAt').visibleWhen.mode, 'any');
  assert.equal(live.initialValues.registrar, 'sales');
  assert.equal(live.initialValues.registeredAt, '2026-12-31T23:59:59');
  const quote = await sales('/records', 'POST', {
    form: 'quote', version: 2, action: 'submit', requestId: randomUUID(), values: {
      project: '合同引用报价', projectType: 'sheet', customer: 'client_a', issuer: 'issuer_a', estimator: 'cost', approver: 'approval',
    },
  }, 201);
  await sales('/records', 'POST', entry({ ...details, supplierBilling: [] }), 403);
  await sales('/records', 'POST', entry({ ...details, orderItems: [{ ...line, _row: 'over', canceledQty: '5' }] }), 422);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monthly_serials').get().n, 0);
  await sales('/records', 'POST', entry({ ...details, orderItems: [{ ...line, _row: 'wrong', qtyUnit: 'contract_option_0' }] }), 422);
  const payload = entry({ ...details, hasQuote: 'yes', quoteRef: quote.id,
    buyerContacts: [{ _row: 'contact_example', buyerContact_name: '本单指定联系人', buyerContact_phone: '000-12345678' }],
  });
  const result = await sales('/records', 'POST', payload, 201);
  const retry = await sales('/records', 'POST', payload, 201);
  assert.equal(retry.id, result.id);
  assert.equal(result.values.contractNo, 'HT-A-2612001');
  assert.equal(result.values.buyerContacts[0].buyerContact_name, '本单指定联系人');
  assert.equal(result.values.buyerBilling[0].buyerBill_tax, '演示税号');
  assert.equal(result.values.supplierContacts[0].supplierContact_name, '示例联系人');
  assert.equal(result.values.supplierBilling[0].supplierBill_bank, '示例开户行');
  assert.equal(result.values.contractTotal, '400.60');
  assert.equal(result.values.amountWords, '肆佰元陆角整');
  assert.equal(upperRmb('100010001.02'), '壹亿零壹万零壹元零贰分');
  assert.deepEqual(result.values.orderItems.map((row) => [row.netQty, row.subtotal, row.productCode, row.codeDetails]), [
    ['3', '300.60', 'ST.HT-A-2612001-1', '试用产品名称明细 01'],
    ['2', '100.00', 'ST.HT-A-2612001-2', '无匹配试用编码'],
  ]);
  assert.equal(result.values._refs.quoteRef.record, quote.id);
  const issuer = await admin('/records/issuer_a');
  await admin('/records/issuer_a', 'PATCH', { action: 'submit', rev: issuer.rev, requestId: randomUUID(),
    values: { contractCode: 'CHANGED', billing: [{ _row: 'billing_example', billing_bank: '另一个试用银行' }] },
  });
  const reopened = await sales('/records/' + result.id);
  assert.equal(reopened.values.contractNo, 'HT-A-2612001');
  assert.equal(reopened.values.supplierBilling[0].supplierBill_bank, '示例开户行');
  assert.equal(reopened.history[0].changes[0].to, 'HT-A-2612001');
  await sales('/records/' + result.id, 'PATCH', { action: 'save', rev: reopened.rev, requestId: randomUUID(), values: { supplier: 'issuer_b' } }, 403);
  const after = await sales('/records/' + quote.id);
  assert.equal(after.updated, quote.updated);
  assert.equal(db.prepare("SELECT json_extract(body,'$.orderStatus') AS state FROM records WHERE id=?").get(quote.id).state, '未下单');
  const storedDetails = JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(result.id).body);
  assert.equal(storedDetails.orderItems[0].drawingState, '-1');
  assert.equal(storedDetails.orderItems[0].needsDrawingMarker, '0');
  assert.equal(storedDetails.orderItems[0].lineJoinKey, 'HT-A-2612001机柜工控柜600×800×2000');
  assert.equal(storedDetails.orderItems[0].noDrawingText, 'J-01♀P-01♀机柜♀工控柜♀600×800×2000♀4♀台♀2027-01-20♂');
});

async function numberServer(path) {
  const code = `
    import { parentPort, workerData } from 'node:worker_threads';
    import { createApp } from ${JSON.stringify(new URL('../server/main.mjs', import.meta.url).href)};
    import { openStore } from ${JSON.stringify(new URL('../server/store.mjs', import.meta.url).href)};
    let at = workerData.at;
    const db = openStore(workerData.path, { installParallelContract: false });
    const server = createApp(db, undefined, { recordClock: () => new Date(at) });
    const listener = server.listen(0, '127.0.0.1', () => parentPort.postMessage(listener.address().port));
    parentPort.on('message', (next) => { at = next; parentPort.postMessage('clock-set'); });
  `;
  const worker = new Worker(code, { eval: true, workerData: { path, at: december } });
  const [port] = await once(worker, 'message');
  return { port, close: () => worker.terminate(), async clock(at) { worker.postMessage(at); await once(worker, 'message'); } };
}

test('四张发布表跨 SQLite 连接并发共享月号，重试、跨月、尾号和草稿固定月份', async (t) => {
  const temp = database();
  const db = openStore(temp.path, { installParallelContract: false });
  enableFixtures(db);
  db.close();
  const servers = [];
  t.after(async () => { await Promise.all(servers.map((worker) => worker.close())); temp.remove(); });
  servers.push(await numberServer(temp.path));
  servers.push(await numberServer(temp.path));
  const [admin, sales, sales2, vendor] = await Promise.all([
    session(servers[0].port, 'admin'), session(servers[0].port, 'sales'),
    session(servers[1].port, 'sales2'), session(servers[1].port, 'service'),
  ]);
  const live = await sales('/forms/a1-contract/live');
  const sample = structuredClone(live.schema);
  sample.tabs = [{ id: 'main', title: '编号测试' }];
  sample.fields = sample.fields.filter((f) => ['supplier', 'registeredAt', 'supplierCode', 'contractNo', 'contractMonth', 'contractSequence', 'monthlyKey'].includes(f.id)).map((f) => ({ ...f, tab: 'main', tableMappings: undefined }));
  const serial = sample.fields.find((f) => f.id === 'contractNo').serial;
  delete serial.trigger;
  delete serial.refreshValue;
  const forms = [{ id: 'a1-contract', version: 2 }];
  for (const [, title] of contractNumberSources.slice(1)) {
    const draft = await admin('/forms', 'POST', { title }, 201);
    const release = await admin('/forms/' + draft.id + '/publish', 'POST', { rev: draft.rev, schema: { ...sample, title } });
    forms.push({ id: draft.id, version: release.published });
  }
  const baselines = '/number-groups/contracts/baselines';
  const put = (form, highest) => ({ form, highest, period: '2026-12' });
  await sales(baselines, 'PUT', put('a1-contract', 50), 403);
  for (const [i, [form]] of contractNumberSources.entries()) await admin(baselines, 'PUT', put(form, [12, 18, 7, 9][i]));
  const issue = (caller, form, lookupValue, more = {}) => caller('/numbers', 'POST', {
    form: form.id, version: form.version, field: 'contractNo', requestId: randomUUID(), lookupValue, ...more,
  });
  const token = randomUUID();
  const numbers = await Promise.all(forms.map((form, i) => issue([sales, sales2, admin, vendor][i], form, i % 2 ? 'issuer_b' : 'issuer_a', i ? {} : { requestId: token, dateValue: '2050-01-01' })));
  assert.deepEqual(numbers.map((x) => x.values.contractNo.slice(-3)).sort(), ['019', '020', '021', '022']);
  assert.equal(numbers.every((r) => /HT-[AB]-2612\d{3}/.test(r.values.contractNo)), true);
  assert.equal((await issue(sales, forms[0], 'issuer_a', { requestId: token })).ticket, numbers[0].ticket);
  const draft = await sales('/records', 'POST', entry({ ...legacyFields }, {
    action: 'save', tickets: { contractNo: numbers[0].ticket },
  }), 201);
  assert.equal(draft.values.registeredAt, '2026-12-31T23:59:59');
  assert.equal(draft.values.contractNo, numbers[0].values.contractNo);
  await sales2('/records', 'POST', entry(details, { tickets: { contractNo: numbers[0].ticket } }), 409);
  const decTicket = await issue(sales2, forms[0], 'issuer_b');
  assert.equal(decTicket.values.contractNo, 'HT-B-2612023');
  await Promise.all(servers.map((worker) => worker.clock(january)));
  const after = await sales2('/records', 'POST', entry({ ...details, supplier: 'issuer_b' }, { tickets: { contractNo: decTicket.ticket } }), 201);
  assert.equal(after.values.contractNo, 'HT-B-2701001');
  assert.equal(after.values.registeredAt, '2027-01-01T00:00:00');
  const previous = await sales('/records/' + draft.id, 'PATCH', entry(details, { rev: draft.rev }));
  assert.equal(previous.values.contractNo, draft.values.contractNo);
  const missing = await sales('/numbers', 'POST', { form: 'a1-contract', version: 2, field: 'contractNo', requestId: randomUUID() }, 422);
  assert.match(missing.message, /供方/);
  await admin(baselines, 'PUT', { form: 'a4-parts', highest: 999, period: '2027-01' });
  const exhausted = await sales('/records', 'POST', entry(details), 422);
  assert.match(exhausted.message, /用尽/);
});

test('原发布版的手填合同与草稿在升级和复启后可重开，既有号码继续防重', async (t) => {
  const temp = database();
  let db = openStore(temp.path, { installContractRegistration: false });
  let server = await listen(db);
  t.after(async () => { if (server) await server.close(); if (db) db.close(); temp.remove(); });
  enableFixtures(db);
  let sales = await session(server.port, 'sales');
  const one = await sales('/records', 'POST', entry({ ...legacyFields, contractNo: 'HT-A-2612001' }, { version: 1 }), 201);
  const two = await sales('/records', 'POST', entry({ ...legacyFields, contractNo: '手填-TEST' }, { version: 1, action: 'save' }), 201);
  await server.close();
  server = null;
  db.close();
  db = openStore(temp.path, { installParallelContract: false });
  server = await listen(db);
  sales = await session(server.port, 'sales');
  const old = await sales('/records/' + one.id);
  assert.equal(old.values.contractNo, 'HT-A-2612001');
  assert.equal(old.schema.tabs.length, 3);
  assert.equal(old.version, 1);
  assert.equal(old.schema.fields.find((f) => f.id === 'contractNo').type, 'text');
  const oldDraft = await sales('/records/' + two.id);
  assert.equal(oldDraft.phase, 'draft');
  const submitted = await sales('/records/' + two.id, 'PATCH', entry(legacyFields, { rev: oldDraft.rev }));
  assert.equal(submitted.version, 1);
  assert.equal(submitted.values.contractNo, '手填-TEST');
  const next = await sales('/records', 'POST', entry(details), 201);
  assert.equal(next.version, 2);
  assert.equal(next.values.contractNo, 'HT-A-2612002');
  assert.equal((await sales('/records/' + one.id)).values.contractNo, old.values.contractNo);
});
