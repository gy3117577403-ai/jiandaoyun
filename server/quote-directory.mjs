import { registerImports } from './directory-import.mjs';
import { directoryFields, memberKeys, kindSource } from '../shared/quote-directory.js';
import { access } from '../shared/model.js';
import { hasRole } from '../shared/participants.js';
import { fail, newKey, now, transaction, version } from './store.mjs';
import { grants, permitsField } from './policy.mjs';

const normalized = s => String(s || '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const columns = (kind, data) => Object.fromEntries(Object.keys(directoryFields[kind]).map(k =>
  [k, typeof data?.[k] === 'string' ? data[k].trim() : '']));
const matching = (people, name) => people.filter(p => p.active && hasRole(p,'approval') && p.name === name);
const eligible = (people, key, id) => people.some(p => p.id === id && p.active && hasRole(p,memberKeys[key]));
const label = r => r.values.company || r.values.optionName || r.values.name || r.values.personName || '';
const code = r => r.values.customerCode || r.values.issuerCode || r.values.code;

import { unified } from './suite-db.mjs';

export function mirrorDirectory(db,id,kind,values,actor){
  if(!unified(db))return;
  const form=kindSource[kind],published=db.prepare('SELECT published FROM forms WHERE id=?').get(form)?.published;
  if(kind==='issuers'&&(!values.contractCode||values.contractCode.length>40||/[\x00-\x1f\x7f]/.test(values.contractCode)))fail(422,'报价单位需要有效合同编号代码，最多 40 字');
  if(!published)fail(409,'基础资料未发布');
  const old=JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(id)?.body||'{}');
  const mapped=kind==='product'?{itemKey:values.code,productText:values.name}:
    form==='contractOptions'?{optionName:values.optionName,optionType:kind}:values;
  const body={...old,...mapped};
  if(['issuers','customers'].includes(kind)&&values.contact&&(!old.contacts?.length||old.contacts[0]._row==='dir_contact')){
    body.contacts=[{_row:'dir_contact',contacts_name:values.contact,contacts_phone:values.phone,contacts_fax:'',contacts_email:values.email||''},...(old.contacts||[]).slice(1)];
  }
  db.prepare("INSERT INTO records VALUES(?,?,?,?,NULL,NULL,'stored',?,'[]',1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,ver=excluded.ver,rev=records.rev+1,updated=excluded.updated")
    .run(id,form,published,actor,JSON.stringify(body),now());
}

// Overlay only the projection used by quotation. The common source and its revision stay intact.
export function directoryRows(db, people) {
  const list = new Map();
  for (const row of db.prepare("SELECT id,form,body,rev FROM records WHERE phase='stored' AND form IN ('customers','issuers','salesRegistry','contractOptions','contractProducts')").all()) {
    const b = JSON.parse(row.body);
    const kind = row.form === 'contractOptions' ? b.optionType : row.form === 'contractProducts' ? 'product' : row.form;
    if (row.form === 'contractOptions' && !['unit','cabinet'].includes(kind)) continue;
    const values = kind === 'product' ? columns(kind,{ code:b.itemKey,name:b.productText }) : columns(kind,b);
    if (kind === 'salesRegistry') {
      const matches = matching(people,b.personName);
      values.primary = matches.length === 1 ? matches[0].id : '';
      values.personName = b.personName;
    }
    list.set(row.id,{ id:row.id, kind, values, enabled:true, base:row.rev, rev:0 });
  }
  for (const row of db.prepare('SELECT * FROM quote_directory ORDER BY stamp').all()) {
    const source=list.get(row.id),base=source?.base||0,values=JSON.parse(row.body);
    if(source&&unified(db)&&['customers','issuers'].includes(row.kind)){
      for(const k of ['company','short','rep','customerCode','issuerShort','issuerCode','contractCode'])
        if(k in source.values)values[k]=source.values[k];
    }
    list.set(row.id,{ ...row, values, body:undefined, enabled:!!row.enabled, base });
  }
  const rows = [...list.values()];
  for (const r of rows) {
    if (r.kind === 'salesRegistry' && r.values.primary)
      r.values.personName = people.find(p => p.id === r.values.primary)?.name || '';
    r.token = r.base + '.' + r.rev;
  }
  return rows;
}
function problems(r, rows, people) {
  const { kind, values:v } = r;
  const errors = [];
  if (!label(r)) errors.push('缺少名称或指定批准人');
  if(v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('联系邮箱格式无效');
  if(v.phone && !/^[+\d()（）#转 -]{3,50}$/.test(v.phone)) errors.push('联系电话格式无效');
  if (kind === 'product' && !v.code) errors.push('请填写产品编码');
  if (kind === 'customers' && !v.short) errors.push('请填写客户简称');
  for (const k of Object.keys(directoryFields[kind])) {
    if (v[k]?.length > 150) errors.push(directoryFields[kind][k] + '最长 150 字');
    if (memberKeys[k] && !(k==='delegate'&&!v[k]) && !eligible(people,k,v[k])) errors.push(directoryFields[kind][k] + '未绑定、停用或岗位不符');
  }
  if (kind === 'salesRegistry') {
    if (v.delegate && v.delegate === v.primary) errors.push('指定与备用批准人不能为同一人');
    if (matching(people,v.personName).length > 1) errors.push('批准人同名，请先在成员中区分姓名');
  }
  for (const other of rows) {
    if (r.id === other.id || other.kind !== kind || !other.enabled) continue;
    if (normalized(label(other)) === normalized(label(r)) && (kind !== 'product' || normalized(v.spec) === normalized(other.values.spec)))
      errors.push(kind === 'salesRegistry' ? '该批准人已绑定备用人' : '名称重复');
    if (code(r) && normalized(code(other)) === normalized(code(r))) errors.push('编码重复');
  }
  if (kind === 'product') for (const key of ['cabinet','unit']) {
    if (v[key] && !rows.some(o => o.kind === key && o.id === v[key] && o.enabled))
      errors.push(directoryFields.product[key] + '不可用');
  }
  return [...new Set(errors)];
}
export function registerQuoteDirectory(app,db,admin) {
  registerImports(app,db,admin,{directoryRows,columns,problems,mirrorDirectory});
  app.get('/api/quote-catalog',admin,(req,res) => {
    const rows = directoryRows(db,req.user.directory);
    res.json(rows.map(r => ({ ...r, issues:problems(r,rows,req.user.directory) })));
  });
  const save = (req,res) => transaction(db, () => {
    const rows = directoryRows(db,req.user.directory);
    const previous = req.params.id && rows.find(r => r.id === req.params.id);
    if (req.params.id && !previous) fail(404,'报价资料不存在');
    const { kind, enabled, values, token } = req.body;
    if (!Object.hasOwn(directoryFields,kind) || typeof enabled !== 'boolean' || !values ||
        (previous && previous.kind !== kind)) fail(422,'报价资料格式无效');
    if (previous && token !== previous.token) fail(409,'资料已修改，请刷新后重新编辑');
    const r = { kind, id:previous?.id || newKey('qd'), values:columns(kind,values), enabled };
    if (kind === 'salesRegistry') r.values.personName = req.user.directory.find(p => p.id === r.values.primary)?.name || '';
    if (!enabled) {
      if (!previous) fail(422,'新增资料需要先启用');
      r.values = previous.values;
    } else {
      const errors = problems(r,rows,req.user.directory);
      if (errors.length) fail(422,errors.join('、'));
    }
    db.prepare('INSERT INTO quote_directory VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body, enabled=excluded.enabled, rev=excluded.rev, actor=excluded.actor, stamp=excluded.stamp')
      .run(r.id,kind,JSON.stringify(r.values),Number(enabled),(previous?.rev || 0)+1,req.user.id,now());
    if(enabled)mirrorDirectory(db,r.id,kind,r.values,req.user.id);
    res.status(previous ? 200 : 201).json({id:r.id});
  });
  app.post('/api/quote-catalog',admin,save);
  app.put('/api/quote-catalog/:id',admin,save);
}

// Reuse only authorized columns of a source record. New quote-only items need
// both read and reference grants covering all rows of the corresponding source.
export function applyQuoteDirectory(db, user, s, node, result, calculate) {
  const people = user.directory;
  const rows = directoryRows(db,people);
  for (const [form, source] of Object.entries(result)) {
    if (!['customers','issuers','salesRegistry','contractOptions'].includes(form)) continue;
    const base = new Map(source.rows.map(r => [r.id,r]));
    const latest = db.prepare('SELECT published FROM forms WHERE id=?').get(form);
    const schema = version(db,form,latest.published);
    const allowed = ['read','reference'].map(a => grants(user,form,schema,a,{ all:true }));
    source.rows = [];
    for (const r of rows) {
      if (!r.enabled || kindSource[r.kind] !== form) continue;
      const old = base.get(r.id);
      if (r.base && !old) continue;
      const values = {};
      const data = { ...r.values, optionType:r.kind };
      for (const f of source.schema.fields) {
        if (old ? !Object.hasOwn(old.values,f.id) : !allowed.every(gs => permitsField(gs,f.id,true))) continue;
        if (Object.hasOwn(data,f.id)) values[f.id] = data[f.id];
        else if (old) values[f.id] = old.values[f.id];
      }
      if (!Object.keys(values).length) continue;
      source.rows.push({ id:r.id, values, version:old?.version || latest.published, revision:r.rev || old?.revision });
    }
  }
  if (calculate) return;
  const opts = result.contractOptions?.rows || [];
  const productForm = db.prepare("SELECT published FROM forms WHERE id='contractProducts'").get();
  if (!productForm?.published) return;
  const productSchema = version(db,'contractProducts',productForm.published);
  const policy = ['read','reference'].map(a => grants(user,'contractProducts',productSchema,a,{all:true}));
  for (const field of s.fields.filter(f => ['lines','offerLines'].includes(f.id) && f.type === 'table' && access(s,node,f) === 'edit')) {
    const offer = field.id === 'offerLines';
    const keys = offer ? {code:'offerCode',name:'offerItem',spec:'offerSpec',unit:'offerUnit'} :
      {code:'code',name:'item',spec:'spec',unit:'unit',cabinet:'cabinetType'};
    const can = k => field.columns.some(c => c.id === keys[k] && access(s,node,c,field) === 'edit' && !c.derive && !c.system);
    if (!can('name') || !policy.every(gs => permitsField(gs,'productText',true))) continue;
    const options = [];
    for (const r of rows.filter(r => r.kind === 'product' && r.enabled)) {
      const values = {};
      if (['cabinet','unit'].some(k => keys[k] && r.values[k] && !opts.some(o => o.id === r.values[k]))) continue;
      for (const [key,dest] of Object.entries(keys)) {
        if (!can(key) || !r.values[key] || (key === 'code' && !policy.every(gs => permitsField(gs,'itemKey',true)))) continue;
        values[dest] = r.values[key];
      }
      options.push({ id:r.id, values });
    }
    (result.quoteProducts ||= {})[field.id] = options;
  }
}
