import { randomUUID } from 'node:crypto';
import { auditKinds } from '../shared/quote-work.js';
import { businessTime } from '../shared/participants.js';

export function installOperations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS quote_operations(
    id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, record TEXT, number TEXT, batch TEXT, detail TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS quote_operations_time ON quote_operations(at DESC);`);
}

// All writes are in the transaction of the matching operation. Keep structured
// routing metadata only, never form contents, session secrets or exported files.
export function operation(db, user, at, kind, detail, { record, number, batch, id } = {}) {
  if (!Object.hasOwn(auditKinds,kind)) throw Error('未知报价管理动作');
  db.prepare('INSERT INTO quote_operations VALUES(?,?,?,?,?,?,?,?,?)').run(
    id || randomUUID(),at,user.id,user.name || user.id,kind,record||null,number||null,batch||null,JSON.stringify(detail));
}

export function readOperations(db, query) {
  const terms=[], values=[];
  for (const key of ['kind','actor','batch']) if (query[key]) {
    terms.push(key+'=?'); values.push(String(query[key]));
  }
  if (query.number) { terms.push('instr(lower(number),lower(?))>0'); values.push(String(query.number).trim()); }
  for (const [key,op] of [['from','>='],['to','<=']]) if (query[key]) {
    terms.push("date(at,'+8 hours')"+op+'?'); values.push(String(query[key]));
  }
  const scope=' FROM quote_operations'+(terms.length ? ' WHERE '+terms.join(' AND ') : '');
  const total=db.prepare('SELECT count(*) n'+scope).get(...values).n;
  const pages=Math.max(1,Math.ceil(total/20)), page=Math.min(pages,Math.max(1,Math.trunc(Number(query.page)) || 1));
  const entries=db.prepare('SELECT *'+scope+' ORDER BY at DESC,rowid DESC LIMIT 20 OFFSET ?')
    .all(...values,(page-1)*20).map(({detail,...e})=>{
      const { fingerprint, ...visible }=JSON.parse(detail);
      return { ...e, detail:visible, time:businessTime(e.at).replace('T',' ') };
    });
  return { total, pages, page, entries };
}
