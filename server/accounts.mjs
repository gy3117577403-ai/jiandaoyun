import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { people as initialPeople, roles } from '../shared/model.js';
import { assignmentUsers, hasRole } from '../shared/participants.js';
import { fail, transaction } from './store.mjs';
import { contractMembers } from './a1-roles.mjs';

const departments = {
  observer: '业务观察组',
  sales: '销售服务中心',
  review: '销售服务中心',
  service: '销售服务中心',
  approval: '商务部',
  cost: '成本核算组',
  tech: '技术部',
  manager: '管理层',
  admin: '系统管理',
};
export function installAccounts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, department TEXT NOT NULL, roles TEXT NOT NULL,
    active INTEGER NOT NULL, secret TEXT, rev INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS member_org (actor TEXT PRIMARY KEY REFERENCES members(id), company TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS form_rights(form TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS member_sessions(token TEXT PRIMARY KEY,actor TEXT NOT NULL REFERENCES members(id),expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_actor ON member_sessions(actor);`);
  if (db.prepare('SELECT 1 FROM members LIMIT 1').get()) return;
  const add = db.prepare('INSERT INTO members(id,name,department,roles,active) VALUES(?,?,?,?,1)');
  for (const p of initialPeople)
    add.run(p.id, p.name, departments[p.role], JSON.stringify([p.role]));
  // Old trial sessions were created by choosing an avatar and cannot authenticate an account.
  db.exec('DELETE FROM sessions');
}
function publicMember(r) {
  const assigned = JSON.parse(r.roles);
  return {
    id: r.id,
    name: r.name,
    department: r.department,
    ...(r.company && {company:r.company}),
    roles: assigned,
    role: assigned[0],
    active: !!r.active,
    rev: r.rev,
  };
}
export const directory = (db) =>
  db
    .prepare('SELECT id,name,department,roles,active,rev,company FROM members m LEFT JOIN member_org ON actor=m.id ORDER BY m.rowid')
    .all()
    .map(publicMember);
export function principal(db, id) {
  const members = directory(db),
    user = members.find((p) => p.id === id && p.active);
  if (!user) fail(401, '账号已停用或不存在，请重新登录');
  const policies = Object.fromEntries(
    db
      .prepare('SELECT form,body FROM form_rights')
      .all()
      .map((r) => [r.form, JSON.parse(r.body)]),
  );
  return { ...user, directory: members, policies };
}
export function hash(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200)
    fail(422, '密码长度为 8 至 200 个字符');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function matches(password, secret) {
  if (!secret || typeof password !== 'string' || password.length > 200) return false;
  const [salt, stored] = secret.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(stored, 'hex'));
}
const cookie = process.env.STUDIO_UNIFIED==='1'?'studio_unified':process.env.STUDIO_INTERNAL_PREVIEW==='1'?'studio_internal_preview':process.env.STUDIO_ASSEMBLY_PREVIEW==='1'?'studio_assembly_preview':process.env.STUDIO_KIT_PREVIEW==='1'?'studio_kit_preview':process.env.STUDIO_PILOT==='1'?'studio_member_pilot':'studio_member';
function openSession(db, req, res, actor) {
  const token = randomBytes(32).toString('hex'),
    ttl = 12 * 3600000;
  if (req.token) db.prepare('DELETE FROM member_sessions WHERE token=?').run(req.token);
  db.prepare('DELETE FROM member_sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO member_sessions VALUES(?,?,?)').run(token, actor, Date.now() + ttl);
  res.cookie(cookie, token, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: ttl });
}
export const setupNeeded = (db) =>
  !db.prepare("SELECT 1 FROM members WHERE id='admin' AND secret IS NOT NULL").get();
export function authenticate(db, req) {
  req.token = (req.headers.cookie || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookie + '='))
    ?.slice(cookie.length + 1);
  if (!req.token) return null;
  const session = db
    .prepare(
      'SELECT actor FROM member_sessions JOIN members ON members.id=actor WHERE token=? AND expires>? AND active=1',
    )
    .get(req.token, Date.now());
  return session ? principal(db, session.actor) : null;
}
// The caller selects built-in identities and holds the transaction. Never reset an existing login.
export function enableExamples(db, examples, { pristineOnly = false } = {}) {
  const accounts = [];
  const find = db.prepare('SELECT name,roles,rev FROM members WHERE id=? AND active=1 AND secret IS NULL');
  const save = db.prepare('UPDATE members SET secret=?,rev=rev+1 WHERE id=? AND active=1 AND secret IS NULL');
  for (const { id, name, role } of examples) {
    if (id === 'admin') continue;
    const member = find.get(id);
    if (!member) continue;
    if (pristineOnly && (member.rev !== 1 || member.name !== name || member.roles !== JSON.stringify([role]))) continue;
    const password = randomBytes(12).toString('base64url');
    if (save.run(hash(password), id).changes)
      accounts.push({ id, name: member.name, password });
  }
  return accounts;
}
export function registerAccounts(app, db, admin) {
  app.get('/api/auth/status', (req, res) => res.json({ setup: setupNeeded(db),unified:process.env.STUDIO_UNIFIED==='1', ...(process.env.STUDIO_INTERNAL_PREVIEW==='1'&&{internalPreview:true}), ...(process.env.STUDIO_ASSEMBLY_PREVIEW==='1'&&{assemblyPreview:true}), ...(process.env.STUDIO_KIT_PREVIEW==='1'&&{kitPreview:true}), ...(process.env.STUDIO_PILOT==='1' && {pilot:true}) }));
  app.post('/api/auth/setup', (req, res) =>
    transaction(db, () => {
      if (!setupNeeded(db)) fail(409, '管理员已初始化，请登录');
      db.prepare("UPDATE members SET secret=?,rev=rev+1 WHERE id='admin'").run(
        hash(req.body.password),
      );
      openSession(db, req, res, 'admin');
      res.status(201).json({ ok: true });
    }),
  );
  app.post('/api/auth/login', (req, res) => {
    const id = String(req.body.id || '').trim();
    const account = db.prepare('SELECT id,active,secret FROM members WHERE id=?').get(id);
    if (!account?.active || !matches(req.body.password, account.secret))
      fail(401, '账号或密码不正确，或账号尚未启用登录');
    transaction(db, () => openSession(db, req, res, id));
    res.json({ ok: true });
  });
  app.post('/api/auth/password',(req,res)=>{
    const actor=req.user.id;
    transaction(db,()=>{
      const {prior,next}=req.body;
      const {secret}=db.prepare('SELECT secret FROM members WHERE id=?').get(actor);
      if(!matches(prior,secret))fail(422,'当前密码不正确');
      if(prior===next)fail(422,'新密码不能与当前密码相同');
      db.prepare('UPDATE members SET secret=?,rev=rev+1 WHERE id=?').run(hash(next),actor);
      db.prepare('DELETE FROM member_sessions WHERE actor=?').run(actor);
      openSession(db,req,res,actor);
    });
    res.json({ok:true});
  });
  app.post('/api/auth/logout', (req, res) => {
    db.prepare('DELETE FROM member_sessions WHERE token=?').run(req.token);
    res.clearCookie(cookie, { path: '/' }).json({ ok: true });
  });
  app.get('/api/members', admin, (req, res) =>
    res.json(
      db
        .prepare('SELECT m.*,company, secret IS NOT NULL AS ready FROM members m LEFT JOIN member_org ON actor=m.id ORDER BY m.rowid')
        .all()
        .map((r) => ({ ...publicMember(r), ready: !!r.ready })),
    ),
  );
  app.post('/api/members/enable-examples', admin, (req, res) => {
    const accounts = transaction(db, () => enableExamples(db, [...initialPeople, ...contractMembers]));
    res.json({ accounts });
  });
  app.get('/api/members/:id/quote-impact',admin,(req,res)=>{
    const id=req.params.id, tasks=[];
    for(const r of db.prepare("SELECT id,node,owner,assigned,body,phase FROM records WHERE form='quote' AND phase IN ('active','draft')").iterate()){
      const v=JSON.parse(r.body);
      const reasons=[
        assignmentUsers(r.assigned,req.user.directory).includes(id) && '当前待办',
        (v.handover||r.owner)===id && '业务跟进',
        v.estimator===id && '核算',
        [v.approver,v.secondApprover].includes(id) && '批准',
      ].filter(Boolean);
      if(reasons.length) tasks.push({id:r.id,number:v.quoteNo,project:v.project,reasons});
    }
    res.json({tasks});
  });
  const saveMember = (req, res) => {
    const row = req.params.id
      ? db.prepare('SELECT * FROM members WHERE id=?').get(req.params.id)
      : null;
    if (req.params.id && !row) fail(404, '成员不存在');
    const b = req.body,
      id = row?.id || String(b.id || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) || id in Object.prototype)
      fail(422, '登录名须以字母开头，可含数字、短横线和下划线');
    if (!row && db.prepare('SELECT 1 FROM members WHERE id=?').get(id)) fail(409, '登录名已使用');
    if (row && b.rev !== row.rev) fail(409, '成员设置已更新，请重新打开');
    if (
      typeof b.name !== 'string' ||
      !b.name.trim() ||
      b.name.length > 80 ||
      typeof b.department !== 'string' ||
      b.department.length > 80
    )
      fail(422, '请填写有效姓名及部门');
    if (!Array.isArray(b.roles) || !b.roles.length || b.roles.some((r) => !Object.hasOwn(roles, r)))
      fail(422, '请至少选择一个有效岗位');
    if (typeof b.active !== 'boolean') fail(422, '成员状态无效');
    if (id === 'admin' && (!b.active || !b.roles.includes('admin')))
      fail(422, '初始管理员必须保留管理岗位及启用状态');
    if (id === req.user.id && (!b.active || !b.roles.includes('admin')))
      fail(422, '不能在当前会话移除自己的管理权限');
    if (b.company!==undefined && (typeof b.company!=='string' || b.company.trim().length>100)) fail(422,'所属公司最多 100 字');
    const secret = b.password ? hash(b.password) : row?.secret;
    if (!secret && !row) fail(422, '请设置新账号的登录密码');
    db.prepare(
      `INSERT INTO members(id,name,department,roles,active,secret,rev) VALUES(?,?,?,?,?,?,1)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,department=excluded.department,roles=excluded.roles,
      active=excluded.active,secret=excluded.secret,rev=members.rev+1`,
    ).run(
      id,
      b.name.trim(),
      b.department.trim(),
      JSON.stringify([...new Set(b.roles)]),
      Number(b.active),
      secret || null,
    );
    if(b.company!==undefined) db.prepare('INSERT INTO member_org(actor,company) VALUES(?,?) ON CONFLICT(actor) DO UPDATE SET company=excluded.company').run(id,b.company.trim());
    if (b.password || !b.active) db.prepare('DELETE FROM member_sessions WHERE actor=?').run(id);
    res.json({ ok: true });
  };
  app.post('/api/members', admin, (req, res) => transaction(db, () => saveMember(req, res)));
  app.put('/api/members/:id', admin, (req, res) => transaction(db, () => saveMember(req, res)));
}
export const isAdmin = (u) => hasRole(u, 'admin');
