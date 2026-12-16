import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../server/main.mjs';
import { openStore, version } from '../server/store.mjs';
import { makeFlow, parallelTransitions } from '../shared/model.js';
import { enableFixtures, fixturePassword } from './trial-accounts.mjs';

async function site(t) {
  const db = openStore(':memory:');
  enableFixtures(db);
  let instant = new Date('2026-12-11T05:00:00Z');
  const server = createApp(db, undefined, { recordClock: () => instant }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port + '/api';
  return { db, time: (date) => { instant = new Date(date); }, async as(id) {
    let cookie = '';
    const call = async (path, method = 'GET', body, expected = 200) => {
      const reply = await fetch(origin + path, { method,
        headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (reply.headers.has('set-cookie')) cookie = reply.headers.get('set-cookie').split(';')[0];
      const value = await reply.json();
      assert.equal(reply.status, expected, id + ' ' + path + ' ' + (value.message || '') + ' ' + (value.issues || []).join('、'));
      return value;
    };
    await call('/auth/login', 'POST', { id, password: fixturePassword });
    return call;
  } };
}

const submit = (values, extra = {}) => ({ action: 'submit', requestId: randomUUID(), values, ...extra });
const edit = (user, doc, values, extra = {}, status = 200) => user('/records/' + doc.id, 'PATCH', submit(values, {
  rev: doc.rev, task: doc.taskId, taskRev: doc.taskRev, ...extra,
}), status);
const view = (user, id, task) => user('/records/' + id + (task ? '?task=' + task : ''));
const open = (doc) => (doc.pendingTasks || []).map((t) => t.node).sort();
const sample = {
  hasQuote: 'no', buyer: 'client_a', supplier: 'issuer_a', salesManager: 'sales',
  signedAt: '2026-12-11T09:30', description: 'V26 样单', layout: 'yes', paymentTerms: '样单', urgency: 'regular', deliveryTerms: '样单',
  orderItems: [{ _row: 'row1', job: 'J1', internalCode: 'I1', purchaseNo: 'P1', itemCode: 'SAMPLE-01',
    itemName: '试用机柜', cabinet: 'contract_option_0', spec: '600×800×2000', qty: '2', qtyUnit: 'contract_option_7',
    price: '100.00', deliveryAt: '2026-12-30T09:00', needsDrawing: 'yes' }],
};
const register = (user, values = sample, extra = {}) => user('/records', 'POST', submit(values, { form: 'a1-contract', version: 3, ...extra }), 201);

test('V26 采购空值条件按原规则，结束出口可以与塑粉待办同时命中', () => {
  const db = openStore(':memory:');
  try {
    const s = version(db, 'a1-contract', 3);
    assert.equal(s.flow.nodes.length, 17);
    assert.equal(s.flow.edges.length, 20);
    assert.equal(s.fields.find((f) => f.id === 'earlyPurchase').required, true);
    const next = (values) => parallelTransitions(s, 'materials', values, 'sales').map((n) => n.id).sort();
    assert.deepEqual(next({ nonstandard: 'yes', earlyPurchase: '' }), ['powder', 'purchasePrint']);
    assert.deepEqual(next({ nonstandard: 'yes', earlyPurchase: 'no' }), ['end', 'powder']);
    assert.deepEqual(next({ nonstandard: 'no', earlyPurchase: 'yes' }), ['end']);
    const reviewed = (who, layout) => parallelTransitions(s, 'review', { layout }, who).map((n) => n.id).sort();
    assert.deepEqual(reviewed('sales', ''), ['design']);
    assert.deepEqual(reviewed('a1Legacy', 'yes'), ['design', 'generalManager', 'layoutAssign']);
    assert.equal(s.flow.nodes.find((n) => n.id === 'purchasePrint').actions.printLabel, '采购申请单打印');
  } finally { db.close(); }
});

test('V26 多岗位待办及抄送独立可见，三支路按各自权限办理，最后一项才完结', async (t) => {
  const { as, db, time } = await site(t);
  const [owner, review, design, layout, manager, finance, pmc, tech, powder, procurement] = await Promise.all(
    ['a1Legacy', 'a1Review', 'a1Design', 'a1Layout', 'manager', 'a1Finance', 'a1Pmc', 'tech', 'a1Quality', 'a1Buyer'].map(as));
  // 资料权限与流程发起权分开。先验证默认历史身份不能选客户，再只为这个内存用例配置档案可见范围。
  const denied=await owner('/records','POST',submit(sample,{form:'a1-contract',version:3}),422);
  assert.match(denied.message,/需方.*不可选/);
  const admin=await as('admin');
  for(const catalog of ['customers','issuers']){
    const path='/forms/'+catalog+'/rights',rights=await admin(path);
    rights.groups.push({...rights.groups.find(g=>g.id==='mapped'),id:'testA1',name:'三分支样例档案',
      fieldMode:'all',actions:['read','reference'],roles:[],members:catalog==='customers'?['a1Legacy','a1Finance']:['a1Legacy']});
    await admin(path,'PUT',rights);
  }
  const saved = await register(owner);
  const id = saved.id;
  assert.equal(saved.values.contractNo, 'HT-A-2612001');
  assert.deepEqual(open(saved), ['proof']);
  await edit(owner, saved, {}, {}, 422);
  await edit(owner, saved, { proofed: 'checked' });
  const check = await view(review, id);
  assert.deepEqual(check.backTargets, ['proof']);
  time('2026-12-11T06:01:00Z');
  assert.ok((await review('/notices')).some((n) => n.kind === 'reminder' && n.task === check.taskId && !n.closed));
  await edit(review, check, {}, { action: 'back', target: 'proof', comment: '请复核交货说明' });
  const proof = await view(owner, id);
  assert.equal(proof.pendingTasks[0].returned, true);
  assert.notEqual(proof.taskId, saved.taskId);
  assert.equal(proof.values.contractNo, saved.values.contractNo);
  await edit(owner, proof, { deliveryTerms: '复核后的交货说明' });
  const newReview = await view(review, id);
  db.prepare("UPDATE members SET active=0 WHERE id='a1Layout'").run();
  await edit(review, newReview, { contractAgreed: 'yes' }, {}, 422);
  assert.deepEqual(open(await view(review, id)), ['review']);
  assert.equal((await design('/notices')).some((n) => n.kind === 'task'), false);
  db.prepare("UPDATE members SET active=1 WHERE id='a1Layout'").run();
  const forked = await edit(review, newReview, { contractAgreed: 'yes' });
  assert.deepEqual(open(forked), ['design', 'generalManager', 'layoutAssign']);
  const [techLead, layoutLead, gm] = await Promise.all([view(design, id), view(layout, id), view(manager, id)]);
  assert.deepEqual([techLead.node, layoutLead.node, gm.node], ['design', 'layoutAssign', 'generalManager']);
  for (const [person, task] of [[design, techLead], [layout, layoutLead], [manager, gm]]) {
    assert.ok((await person('/notices')).some((n) => n.task === task.taskId && !n.closed && n.kind === 'task'));
    assert.ok((await person('/records')).find((r) => r.id === id).pendingTasks.some((item) => item.id === task.taskId && item.canAct));
  }
  assert.equal(techLead.values.orderItems[0].price, undefined);
  assert.equal(techLead.values.buyerBilling, undefined);
  const ccPmc = await view(pmc, id);
  assert.equal(ccPmc.canAct, false);
  assert.equal(ccPmc.values.orderItems[0].price, undefined);
  assert.equal((await pmc('/notices')).filter((n) => n.kind === 'cc' && n.node === 'ccPmc').length, 1);
  const copiedFinance = await view(finance, id);
  assert.equal(copiedFinance.canAct, false);
  assert.equal(copiedFinance.values.buyerBilling[0].buyerBill_bank, '示例开户行');
  await edit(design, techLead, { orderItems: [] }, {}, 403);
  await edit(design, techLead, { orderItems: [{ _row: 'row1', price: '10' }] }, {}, 403);
  await Promise.all([
    edit(design, techLead, { designNeeded: 'yes', technicalOwner: 'tech', drawingNotes: '技术支路写入' }),
    edit(layout, layoutLead, { layoutOwner: 'tech' }),
    edit(manager, gm, { contractAgreed: 'yes' }),
  ]);
  const technician = await view(tech, id);
  const own = technician.pendingTasks.filter((p) => p.canAct);
  assert.deepEqual(own.map((p) => p.node).sort(), ['layoutComplete', 'materials']);
  const m = await view(tech, id, own.find((p) => p.node === 'materials').id);
  const l = await view(tech, id, own.find((p) => p.node === 'layoutComplete').id);
  assert.equal(m.values.drawingNotes, '技术支路写入');
  assert.equal(l.values.earlyPurchase, undefined);
  assert.equal((await edit(tech, m, { nonstandard: 'yes' }, {}, 422)).issues.some((p) => p.includes('提前采购')), true);
  await edit(tech, m, { nonstandard: 'yes', earlyPurchase: 'no', powderDetails: '样单色卡' });
  const afterExit = await view(owner, id);
  assert.equal(afterExit.phase, 'active');
  assert.deepEqual(open(afterExit), ['layoutComplete', 'notice', 'powder']);
  assert.equal((await procurement('/records')).some((r) => r.id === id), false);
  await edit(tech, l, { layoutDone: 'done' });
  const notice = await view(owner, id);
  assert.equal(notice.node, 'notice');
  await edit(owner, notice, { noticeConfirmed: 'confirmed' });
  const registerFinance = await view(finance, id);
  const stillActive = await edit(finance, registerFinance, { erpRegistered: 'done' });
  assert.equal(stillActive.phase, 'active');
  assert.deepEqual(open(stillActive), ['powder']);
  const last = await view(powder, id);
  const done = await edit(powder, last, { powderArrived: 'self' });
  assert.equal(done.phase, 'done');
  assert.equal(done.pendingTasks.length, 0);
  assert.equal(done.history.filter((h) => h.finished).length, 1);
  const body = JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(id).body);
  assert.deepEqual([body.contractNo, body.layoutDone, body.erpRegistered, body.powderArrived], ['HT-A-2612001', 'done', 'done', 'self']);
});

test('隔离空值样例经过采购申请单打印和采购确认，塑粉办理独立保留', async (t) => {
  const { as, db } = await site(t);
  const [admin, owner, review, design, tech, buyer, quality] = await Promise.all(
    ['admin', 'sales', 'a1Review', 'a1Design', 'tech', 'a1Buyer', 'a1Quality'].map(as));
  const draft = await admin('/forms/a1-contract/draft');
  const schema = draft.schema;
  // The original version prevents new material submissions with an empty choice.
  schema.fields.find((f) => f.id === 'earlyPurchase').required = false;
  const release = await admin('/forms/a1-contract/publish', 'POST', { rev: draft.rev, schema });
  const entry = await register(owner, { ...sample, layout: '' }, { version: release.published });
  const id = entry.id;
  await edit(owner, entry, { proofed: 'checked' });
  assert.deepEqual(open(await edit(review, await view(review, id), { contractAgreed: 'yes' })), ['design']);
  await edit(design, await view(design, id), { designNeeded: 'no', technicalOwner: 'tech' });
  await edit(tech, await view(tech, id), { nonstandard: 'yes', powderDetails: '样单采购色卡' });
  const print = await view(buyer, id);
  assert.equal(print.node, 'purchasePrint');
  assert.equal(print.permissionNode.actions.printLabel, '采购申请单打印');
  await edit(buyer, print, {}, { action: 'save' }, 403);
  await edit(buyer, print, {}, { print: true });
  const confirm = await view(buyer, id);
  assert.equal(confirm.node, 'purchase');
  assert.equal(confirm.history.some((h) => h.from === 'purchasePrint' && h.print), true);
  assert.equal((await edit(buyer, confirm, { materialInStock: 'stored' })).phase, 'active');
  assert.deepEqual(open(await view(owner, id)), ['powder']);
  assert.equal((await edit(quality, await view(quality, id), { powderArrived: 'self' })).phase, 'done');
  assert.equal(version(db, 'a1-contract', 3).fields.find((f) => f.id === 'earlyPurchase').required, true);
});

async function genericParallel(admin) {
  const created = await admin('/forms', 'POST', { title: '多待办回退试用' }, 201);
  const keys = ['sharedMemo', 'aMemo', 'bMemo'];
  const schema = { ...created.schema, fields: keys.map((id) => ({ id, type: 'text', label: id, tab: created.schema.tabs[0].id })), flow: makeFlow() };
  schema.flow.enabled = true;
  schema.flow.parallel = true;
  const stage = (id, value, permissions, actions) => ({ id, kind: 'stage', label: id, x: 130, y: 120, assign: { mode: 'role', value }, permissions, actions });
  schema.flow.nodes.splice(1, 0,
    stage('branchA', 'cost', { sharedMemo: 'edit', aMemo: 'edit' }),
    stage('branchB', 'approval', { sharedMemo: 'edit', bMemo: 'edit' }),
    stage('branchAEnd', 'review', { aMemo: 'edit' }, { back: 'previous' }));
  schema.flow.edges = [['start', 'branchA'], ['start', 'branchB'], ['branchA', 'branchAEnd'], ['branchAEnd', 'done'], ['branchB', 'done']]
    .map(([from, to], i) => ({ id: 'edge' + i, from, to }));
  const release = await admin('/forms/' + created.id + '/publish', 'POST', { rev: created.rev, schema });
  return { form: created.id, version: release.published };
}

test('后台逐任务控制修订，分支回退后旁路待办保留，相同字段冲突可见', async (t) => {
  const { as, db } = await site(t);
  const [admin, owner, a, a2, b, review] = await Promise.all(['admin', 'sales', 'cost', 'cost2', 'approval', 'review'].map(as));
  const form = await genericParallel(admin);
  const entry = await owner('/records', 'POST', submit({}, form), 201);
  const id = entry.id;
  const [firstA, sameA, firstB] = await Promise.all([view(a, id), view(a2, id), view(b, id)]);
  assert.equal(firstA.taskId, sameA.taskId);
  const token = randomUUID();
  await edit(a, firstA, { sharedMemo: 'A 的修改', aMemo: 'A 已完成' }, { requestId: token });
  await edit(a, firstA, {}, { requestId: token });
  await edit(a2, sameA, { aMemo: '不能覆盖' }, {}, 409);
  const conflict = await edit(b, firstB, { sharedMemo: '冲突' }, {}, 409);
  assert.deepEqual(conflict.issues, ['sharedMemo']);
  const savedB = await edit(b, firstB, { bMemo: 'B 保留的内容' }, { action: 'save' });
  const aEnd = await view(review, id);
  assert.equal(aEnd.node, 'branchAEnd');
  await edit(review, aEnd, { aMemo: '请重办后保留的内容' }, { action: 'back', target: 'branchA' });
  const pendingB = await view(b, id);
  assert.equal(pendingB.taskId, savedB.taskId);
  assert.equal(pendingB.taskRev, savedB.taskRev);
  assert.equal(pendingB.values.bMemo, 'B 保留的内容');
  await edit(review, aEnd, {}, {}, 409);
  const reopenedA = await view(a, id);
  assert.notEqual(reopenedA.taskId, firstA.taskId);
  assert.equal(reopenedA.pendingTasks.find((p) => p.id === reopenedA.taskId).returned, true);
  assert.equal(reopenedA.values.aMemo, '请重办后保留的内容');
  await edit(b, pendingB, {});
  assert.deepEqual(open(await view(owner, id)), ['branchA']);
  await edit(a, reopenedA, { aMemo: '重办完成' });
  const again = await view(review, id);
  await edit(review, again, {});
  assert.equal((await view(owner, id)).phase, 'done');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM flow_tasks WHERE record=? AND status='open'").get(id).n, 0);
});

test('V26 试用账号可在发起后撤回，再终止和恢复时保持任务历史及合同号', async (t) => {
  const { as } = await site(t);
  const [owner, service] = await Promise.all(['sales', 'service'].map(as));
  const entry = await register(owner, { ...sample, layout: '' });
  assert.equal(entry.canWithdraw, true);
  const returned = await edit(owner, entry, undefined, { action: 'withdraw' });
  assert.equal(returned.phase, 'draft');
  assert.equal(returned.values.contractNo, entry.values.contractNo);
  await edit(owner, returned, {});
  const manager = await view(service, entry.id);
  const stopped = await edit(service, manager, undefined, { action: 'terminate' });
  assert.equal(stopped.phase, 'stopped');
  const active = await edit(service, stopped, undefined, { action: 'reactivate' });
  assert.deepEqual(open(active), ['proof']);
  assert.equal(active.values.contractNo, entry.values.contractNo);
});
