import express from 'express';
import { writeRecord } from './record-actions.mjs';
import { reserve, serialValues } from './serials.mjs';
import { listBaselines, monthlyValues, reserveMonthly, setBaseline } from './monthly-numbers.mjs';
import { registerFiles } from './stream-files.mjs';
import { registerBoards } from './boards.mjs';
import { authenticate, registerAccounts, isAdmin } from './accounts.mjs';
import { grants, registerPolicies } from './policy.mjs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { blankSchema, access, defaultValues, lookupChange } from '../shared/model.js';
import { candidate, numberContext } from '../shared/registration.js';
import { getTask, parallelFlow, taskAssigned } from './parallel-tasks.mjs';
import { publishDefinition } from './publishing.mjs';
import { recentWritebackEvents } from './writeback.mjs';
import { setupQuoteTrial } from './quote-trial.mjs';
import { registerQuotations } from './quotation-routes.mjs';
import { registerQuoteLog } from './quote-log.mjs';
import { registerQuoteDirectory } from './quote-directory.mjs';
import {registerDesign} from './design-actions.mjs';
import {DESIGN} from '../shared/design-confirm.js';
import {registerAssembly} from './a2-api.mjs';
import {registerKit} from './kit-api.mjs';
import {registerShipping} from './shipping-actions.mjs';
import {registerStock} from './stock-actions.mjs';
import {registerProduction} from './production-actions.mjs';
import { registerOrders } from './orders.mjs';
import { registerPricing } from './pricing.mjs';
import { registerQuoteWork } from './quote-work.mjs';
import { registerQuoteOperations } from './quote-operations.mjs';
import {
  openStore,
  transaction,
  version,
  formRow,
  now,
  sourcesFor,
  fail,
  newKey,
  recordContext,
  recordDeadline,
  entryNode,
  mayStart,
  getRecord,
  present,
  recordList,
  allowedFile,
} from './store.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
import {registerSuite} from './suite-actions.mjs';

function formatDraft(db, f) {
  const pub = f.published ? version(db, f.id, f.published) : null;
  return {
    id: f.id,
    schema: JSON.parse(f.draft),
    rev: f.rev,
    published: f.published,
    changed: !pub || JSON.stringify(pub) !== f.draft,
    publishedWriteback: pub?.writeback?.enabled === true,
    ...(f.id==='a1-contract'&&{publishedOrders:pub?.orderSync?.enabled===true}),
    updated: f.updated,
  };
}
function checkIncoming(s) {
  if (
    !s ||
    typeof s.title !== 'string' ||
    s.title.length > 100 ||
    !Array.isArray(s.tabs) ||
    !Array.isArray(s.fields) ||
    !s.flow ||
    !Array.isArray(s.flow.nodes) ||
    !Array.isArray(s.flow.edges)
  )
    fail(400, '表单结构无效');
  if (
    s.fields.length > 300 ||
    s.tabs.length > 40 ||
    s.flow.nodes.length > 150 ||
    s.flow.edges.length > 450
  )
    fail(422, '原型配置规模超出范围');
}
export function createApp(db, assets = resolve(root, 'dist'), { clock, recordClock = () => new Date() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.hostname;
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host))
      return res.status(403).send('本机访问');
    if (req.path.startsWith('/api/')) {
      res.set('Cache-Control', 'no-store');
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        req.headers.origin &&
        req.headers.origin !== 'http://' + req.headers.host
      )
        return res.status(403).json({ message: '来源不匹配' });
      req.user = authenticate(db, req);
      if (
        !req.user &&
        !['/api/auth/status', '/api/auth/setup', '/api/auth/login'].includes(req.path)
      )
        return res.status(401).json({ message: '请登录独立工作室' });
    }
    next();
  });
  app.use(express.json({ limit: '8mb' }));
  // Invalidation only. Each client reads data again under its own live permissions.
  const feeds=new Set();
  app.get('/api/quote-changes',(req,res)=>{
    res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
    res.write('retry: 5000\n\n');
    feeds.add(res);
    const heartbeat=setInterval(()=>res.write(': keepalive\n\n'),25000);
    res.once('close',()=>{clearInterval(heartbeat);feeds.delete(res);});
  });
  app.use((req,res,next)=>{
    if(['POST','PATCH','PUT'].includes(req.method) && /^\/api\/(records|members|quote-operations|forms|life)(\/|$)/.test(req.path)){
      res.once('finish',()=>{if(res.statusCode<300) for(const conn of feeds) conn.write('data: refresh\n\n');});
    }
    next();
  });
  app.get('/healthz', (req, res) =>
    res.json({
      app: 'form-studio-local',
      stage: process.env.STUDIO_UNIFIED==='1'?'1F-3':process.env.STUDIO_INTERNAL_PREVIEW==='1'?'1F-2L':'1E-9',
      ...(process.env.STUDIO_INTERNAL_PREVIEW==='1' && {internalPreview:true}),
      ...(process.env.STUDIO_ASSEMBLY_PREVIEW==='1' && {assemblyPreview:true}),
      ...(process.env.STUDIO_KIT_PREVIEW==='1' && {kitPreview:true}),
      ...(process.env.STUDIO_PILOT==='1' && {pilot:true}),
      quoteOperations: true,
      quoteTrace: true,
      quoteWorkspace: true,
      quoteHistory: true,
      quotation: true,
      parallelTasks: true,
      orderDesk: true,
      orderLedger: true,
      designConfirm: true,
      materialCollaboration: true,
      productionPlan: true,
      relatedWriteback: true,
      ready: existsSync(resolve(assets, 'index.html')),
    }),
  );
  const admin = (req, res, next) =>
    isAdmin(req.user) ? next() : res.status(403).json({ message: '仅管理员可更改设计' });
  registerAccounts(app, db, admin);
  app.post('/api/members/quote-trial', admin, (req, res) => res.json(setupQuoteTrial(db, req.user)));
  registerPolicies(app, db, admin, recordClock);
  registerQuoteDirectory(app, db, admin);
  registerPricing(app,db);
  registerSuite(app,db);
  registerOrders(app,db,admin);
  registerProduction(app,db,admin);
  registerStock(app,db,admin);
  registerShipping(app,db,admin);
  registerKit(app,db,admin);
  registerAssembly(app,db,admin);
  registerDesign(app,db,recordClock);
  registerQuoteWork(app, db, recordClock);
  registerQuoteOperations(app, db, admin, recordClock);
  app.get('/api/bootstrap', (req, res) => {
    const forms = db
      .prepare(
        "SELECT * FROM forms ORDER BY CASE id WHEN 'quote' THEN 0 WHEN 'archive' THEN 1 WHEN 'customers' THEN 3 ELSE 2 END, updated DESC",
      )
      .all()
      .filter((f) => {
        if (isAdmin(req.user)) return true;
        if (!f.published) return false;
        const s = version(db, f.id, f.published);
        return ['read', 'start', 'handle'].some((a) => grants(req.user, f.id, s, a).length);
      });
    res.json({
      ...(process.env.STUDIO_PILOT==='1' && {pilot:true}),
      ...(process.env.STUDIO_ASSEMBLY_PREVIEW==='1' && {assemblyPreview:true}),
      ...(process.env.STUDIO_KIT_PREVIEW==='1' && {kitPreview:true}),
      ...(process.env.STUDIO_INTERNAL_PREVIEW==='1' && {internalPreview:true}),
      unified:process.env.STUDIO_UNIFIED==='1',
      user: req.user.directory.find((p) => p.id === req.user.id),
      people: req.user.directory,
      canSeeBoards:
        grants(req.user, 'quote', version(db, 'quote', formRow(db, 'quote').published), 'summary')
          .length > 0,
      forms: forms.map((f) => {
        const s = isAdmin(req.user) ? JSON.parse(f.draft) : version(db, f.id, f.published);
        return {
          id: f.id,
          title: s.title,
          description: s.description,
          published: f.published,
          canStart: mayStart(s, req.user, f.id),
          catalog: s.catalog,
          workflow: s.flow.enabled,
          updated: f.updated,
        };
      }),
      sources: sourcesFor(db, req.user),
    });
  });
  app.post('/api/forms', admin, (req, res) => {
    const title = String(req.body.title || '').trim();
    if (!title || title.length > 100) fail(422, '请输入 1–100 字的表单名称');
    const id = newKey('form');
    db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(
      id,
      JSON.stringify(blankSchema(title)),
      now(),
    );
    res.status(201).json(formatDraft(db, formRow(db, id)));
  });
  app.get('/api/forms/:id/draft', admin, (req, res) =>
    res.json(formatDraft(db, formRow(db, req.params.id))),
  );
  app.get('/api/forms/:id/writeback', admin, (req, res) => {
    const form = formRow(db, req.params.id);
    res.json(recentWritebackEvents(db, form.id));
  });
  function save(req, publish) {
    return transaction(db, () => {
      const f = formRow(db, req.params.id);
      if (req.body.rev !== f.rev) fail(409, '设计稿已被更新，请重新载入后再编辑');
      const s = req.body.schema;
      checkIncoming(s);
      const json = JSON.stringify(s);
      const changed = f.draft !== json;
      const ver = publish ? publishDefinition(db, f.id, s, req.user.directory, now()) : f.published;
      if (changed || ver !== f.published)
        db.prepare('UPDATE forms SET draft=?,published=?,rev=rev+1,updated=? WHERE id=?').run(
          json,
          ver,
          now(),
          f.id,
        );
      return formatDraft(db, formRow(db, f.id));
    });
  }
  app.put('/api/forms/:id/draft', admin, (req, res) => res.json(save(req, false)));
  app.post('/api/forms/:id/publish', admin, (req, res) => res.json(save(req, true)));
  app.get('/api/forms/:id/live', (req, res) => {
    const f = formRow(db, req.params.id),
      s = version(db, f.id, f.published);
    if (!mayStart(s, req.user, f.id) && (f.id === 'quote' || !grants(req.user, f.id, s, 'read').length))
      fail(403, '无权访问此表单');
    const permissionNode = entryNode(s, req.user, f.id);
    res.json({
      sources: sourcesFor(db, req.user, s, permissionNode),
      id: f.id,
      version: f.published,
      schema: s,
      canStart: mayStart(s, req.user, f.id),
      permissionNode,
      initialValues: Object.fromEntries(Object.entries(defaultValues(s.fields, {
        actor: req.user.id, stamp: recordClock(),
      })).filter(([id]) => access(s, permissionNode, s.fields.find((f) => f.id === id)) !== 'hide')),
    });
  });
  registerQuotations(app, db);
  registerQuoteLog(app, db, recordClock);
  app.get('/api/records', (req, res) => res.json(recordList(db, req.user)));
  app.get('/api/records/:id/revision',(req,res)=>{
    const r=getRecord(db,req.params.id);
    const ctx=recordContext(r,version(db,r.form,r.ver),req.user,{db});
    if(!ctx) fail(403,'当前用户无权访问该记录');
    res.json({rev:r.rev,canAct:ctx.canAct});
  });
  app.get('/api/records/:id', (req, res) =>
    res.json(present(db, getRecord(db, req.params.id), req.user, req.query.task)),
  );
  app.post('/api/records', (req, res) =>
    res.status(201).json(writeRecord(db, req.user, null, req.body, recordClock().toISOString())),
  );
  app.patch('/api/records/:id', (req, res) =>
    res.json(writeRecord(db, req.user, req.params.id, req.body, recordClock().toISOString())),
  );
  app.post('/api/numbers', (req, res) =>
    res.json(
      transaction(db, () => {
        const b = req.body,
          u = req.user,
          row = b.record ? getRecord(db, b.record) : null,
          form = row?.form || b.form,
          f = formRow(db, form),
          ver = row?.ver || f.published;
        if (ver !== b.version || (row && row.rev !== b.rev)) fail(409, '表单或单据已经更新');
        const s = version(db, form, ver),
          ctx = row && recordContext(row, s, u, { db, taskId: b.task }),
          node = row ? ctx?.node : entryNode(s, req.user, form),
          field = s.fields.find((f) => f.type === 'serial' && f.id === b.field);
        if (
          !field ||
          (row && (!ctx?.canAct || row.phase !== 'draft' || parallelFlow(s) && b.task !== ctx.task?.id)) ||
          (!row && !mayStart(s, u, form)) ||
          (s.flow.enabled && node?.kind !== 'start') ||
          access(s, node, field) === 'hide' ||
          (field.serial.period === 'month' && access(s, node, field) !== 'edit')
        )
          fail(403, '当前节点不可取号');
        if (typeof b.requestId !== 'string' || b.requestId.length < 8 || b.requestId.length > 120)
          fail(422, '缺少取号请求标识');
        const stamp = recordClock();
        if (field.serial.period === 'month') {
          const rule = field.serial;
          let values = row ? JSON.parse(row.body) : defaultValues(s.fields, { actor: u.id, stamp });
          const lookup = s.fields.find((f) => f.id === rule.prefixLookup);
          const date = s.fields.find((f) => f.id === rule.dateField);
          if (b.dateValue !== undefined && !date.initial && !date.system && access(s, node, date) === 'edit')
            values[date.id] = b.dateValue;
          const selected = b.lookupValue ?? values[lookup.id];
          if (!selected) fail(422, '请先选择已维护合同编号代码的供方');
          if (selected !== values[lookup.id]) {
            if (access(s, node, lookup) !== 'edit') fail(403, '无权选择取号关联资料');
            const sources = sourcesFor(db, u, s, node, true);
            if (!sources[lookup.source]?.rows.some((r) => r.id === selected && candidate(lookup, r)))
              fail(422, '取号关联资料不可选');
            values = lookupChange(lookup, selected, values, sources);
          }
          const attrs = { form, ver, field, actor: u.id, request: b.requestId, record: row?.id || null, binding: numberContext(rule, values) };
          const ticket = reserveMonthly(db, attrs);
          return { ticket: ticket.ticket, values: { ...monthlyValues(field, ticket), [date.id]: values[date.id] } };
        }
        const ticket = reserve(db, form, ver, field, u.id, b.requestId, row?.id || null, stamp);
        return { ticket: ticket.ticket, values: serialValues(field, ticket) };
      }),
    ),
  );
  function publishedNumberGroup(group) {
    const schemas = db.prepare('SELECT v.schema FROM forms f JOIN versions v ON f.id=v.form AND f.published=v.ver').all();
    if (!schemas.some(({ schema }) => JSON.parse(schema).fields.some((f) =>
      f.serial?.period === 'month' && f.serial.group === group))) fail(404, '请先发布使用该编号组的表单');
    return group;
  }
  app.get('/api/number-groups/:group/baselines', admin, (req, res) =>
    res.json(listBaselines(db, publishedNumberGroup(req.params.group))));
  app.put('/api/number-groups/:group/baselines', admin, (req, res) =>
    res.json(transaction(db, () => setBaseline(db, publishedNumberGroup(req.params.group), req.body,
      req.user.id, recordClock().toISOString()))));
  function canSeeNotice(notice, user) {
    const row = notice && db.prepare('SELECT * FROM records WHERE id=?').get(notice.record);
    if (!row) return;
    const schema=version(db,row.form,row.ver);
    const ctx = recordContext(row,schema,user,{db});
    if (ctx && (row.form !== 'quote' || ctx.metadata('sysTask'))) return { row, ctx, schema };
  }
  // Only already due, current quote notifications participate in the badge.
  // The active view must work even with more than 300 older messages.
  function notices(user,active,unread=false) {
    const stamp=recordClock().toISOString(), cache=new Map(), result=[];
    const sql=`SELECT n.id,n.record,n.rev,n.node,n.kind,n.label,n.due,n.seen,n.channel,n.task
      FROM notices n JOIN records r ON r.id=n.record WHERE n.actor=? AND n.due<=?
      ${active ? "AND r.form='quote' AND r.phase IN ('active','draft') AND r.node=n.node AND n.kind IN ('reminder','task')" : ''}
      ${unread ? 'AND n.seen=0' : ''} ORDER BY n.due DESC,n.id DESC`;
    for (const {task,rev,...notice} of db.prepare(sql).iterate(user.id,stamp)) {
      if (!cache.has(notice.record)) cache.set(notice.record,canSeeNotice(notice,user));
      const visible=cache.get(notice.record);
      if (!visible) continue;
      const {row,ctx,schema}=visible;
      if (row.form===DESIGN && notice.kind==='task') {
        // Only the latest return remains actionable while the owner revises this draft.
        const closed=row.phase!=='draft'||!ctx.canAct||!!db.prepare(
          "SELECT 1 FROM notices WHERE record=? AND actor=? AND kind='task' AND rev>? LIMIT 1"
        ).get(row.id,user.id,rev);
        result.push({...notice,closed});
      } else if (row.form==='quote' && !task) {
        const history=JSON.parse(row.history), body=JSON.parse(row.body);
        const current=history.findLast(h=>h.entered);
        const closed=notice.kind!=='cc' && (!['draft','active'].includes(row.phase) || row.node!==notice.node ||
          (current?.route?.rev!=null && current.route.rev!==rev) || (notice.kind==='task' && !ctx.canAct));
        if (active && closed) continue;
        const read=key=>{
          const f=schema.fields.find(f=>f.id===key);
          return f && access(schema,ctx.node,f)!=='hide' ? body[key] : undefined;
        };
        const deadline=closed || notice.kind==='cc' ? null : recordDeadline(row,schema,ctx,body,history);
        result.push({...notice,closed,quote:true,number:read('quoteNo'),project:read('project'),
          deadline,stamp,handling:!closed && ctx.canAct && notice.kind!=='cc'});
      } else {
        const current=task && getTask(db,task);
        result.push(task ? {...notice,task,closed:current?.status!=='open' || !taskAssigned(current,user)} : notice);
      }
      if (!active && result.length>=300) break;
    }
    return result;
  }
  app.get('/api/notices',(req,res)=>res.json(notices(req.user,req.query.quote==='active')));
  app.get('/api/notices/quote-unread',(req,res)=>res.json({count:notices(req.user,true,true).length}));
  app.post('/api/notices/quote-read',(req,res)=>{
    const ids=req.body?.ids;
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) fail(422,'请提供可见的通知');
    const count=transaction(db,()=>{
      const displayed=new Set(ids);
      const update=db.prepare('UPDATE notices SET seen=1 WHERE id=? AND actor=? AND seen=0');
      let n=0;
      for (const m of notices(req.user,true,true)) if (displayed.has(m.id)) n+=update.run(m.id,req.user.id).changes;
      return n;
    });
    res.json({count});
  });
  app.post('/api/notices/:id/read', (req, res) => {
    const notice = db
      .prepare('SELECT record FROM notices WHERE id=? AND actor=? AND due<=?')
      .get(req.params.id, req.user.id,recordClock().toISOString());
    if (!canSeeNotice(notice, req.user)) fail(404, '通知不可用');
    db.prepare('UPDATE notices SET seen=1 WHERE id=? AND actor=?').run(req.params.id, req.user.id);
    res.json({ ok: true });
  });
  registerFiles(app, db);
  registerBoards(app, db, clock);
  app.post('/api/files', (req, res) => {
    const { name, data } = req.body;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 230 ||
      typeof data !== 'string' ||
      !/^([A-Za-z0-9+/]*={0,2})$/.test(data)
    )
      fail(422, '附件格式无效');
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > 5 * 1024 * 1024) fail(422, '单个附件上限 5 MB');
    const id = newKey('file');
    db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(
      id,
      req.user.id,
      name,
      'application/octet-stream',
      bytes,
    );
    res.status(201).json({ id, name, size: bytes.length });
  });
  app.get('/api/files/:id', (req, res) => {
    if (!allowedFile(db, req.params.id, req.user)) fail(403, '无权下载此附件');
    const f = db.prepare('SELECT * FROM files WHERE id=?').get(req.params.id);
    res
      .set({
        'Content-Type': 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(f.name),
      })
      .send(Buffer.from(f.content));
  });
  app.use('/api', (req, res) => res.status(404).json({ message: '接口不存在' }));
  app.use(express.static(assets));
  app.get('/', (req, res) => res.status(503).send('请先运行 npm run build 构建网页'));
  app.use((e, req, res, next) => {
    if (!e.status) console.error(e);
    res
      .status(e.status || 500)
      .json({ message: e.status ? e.message : '服务处理失败', issues: e.issues || [],
        ...(e.orderFailure && {orderRolledBack:true}) });
  });
  return app;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.STUDIO_PORT || 4862);
  const db = openStore(process.env.STUDIO_DB || resolve(root, 'data/studio.sqlite'));
  const server = createApp(db, process.env.STUDIO_ASSETS).listen(port, '127.0.0.1', () =>
    console.log('表单工作室  http://127.0.0.1:' + port),
  );
  server.on('error', (e) => {
    console.error(e.message);
    process.exitCode = 1;
    db.close();
  });
}
