import {kitForms,kitSchema} from '../shared/kit.js';
import {directory} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';

export const kitMembers=[
  ['kitClerk','成套文员试用'],['kitLead','成套生产负责人试用'],['kitWire','成套接线试用'],
  ['kitInspect','成套检验试用'],['kitStock','成套仓管试用']
].map(([id,name])=>({id,name,role:id}));

export function installKit(db){
  db.exec(`CREATE TABLE IF NOT EXISTS kit_numbers(
    number TEXT PRIMARY KEY,doc TEXT NOT NULL REFERENCES records(id) DEFERRABLE INITIALLY DEFERRED,
    prefix TEXT NOT NULL,period TEXT NOT NULL,seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 999),
    UNIQUE(prefix,period,seq));
    CREATE INDEX IF NOT EXISTS kit_doc_number ON kit_numbers(doc);
    CREATE TABLE IF NOT EXISTS kit_docs(
      doc TEXT PRIMARY KEY REFERENCES records(id),number TEXT NOT NULL UNIQUE REFERENCES kit_numbers(number),
      kind TEXT NOT NULL,contract TEXT NOT NULL,source TEXT REFERENCES records(id),
      line TEXT REFERENCES order_lines(id),status TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS kit_sources ON kit_docs(source,line,status);
    CREATE TABLE IF NOT EXISTS kit_cabinets(
      code TEXT PRIMARY KEY,plan TEXT NOT NULL REFERENCES kit_docs(doc),line TEXT NOT NULL REFERENCES order_lines(id),
      contract TEXT NOT NULL,product TEXT NOT NULL,stage TEXT NOT NULL,
      inbound TEXT REFERENCES kit_docs(doc),warehouse TEXT,received TEXT,
      shipping TEXT REFERENCES kit_docs(doc),outbound TEXT REFERENCES kit_docs(doc),checked TEXT,
      posted TEXT,delivered TEXT,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS kit_plan ON kit_cabinets(plan);
    CREATE INDEX IF NOT EXISTS kit_code_line ON kit_cabinets(line);
    CREATE INDEX IF NOT EXISTS kit_source_ship ON kit_cabinets(shipping);
    CREATE INDEX IF NOT EXISTS kit_contract ON kit_cabinets(contract,product);
    CREATE TABLE IF NOT EXISTS kit_events(
      id INTEGER PRIMARY KEY,doc TEXT NOT NULL REFERENCES kit_docs(doc),rev INTEGER NOT NULL,code TEXT NOT NULL,
      line TEXT NOT NULL REFERENCES order_lines(id),action TEXT NOT NULL,actor TEXT NOT NULL,stamp TEXT NOT NULL,
      number TEXT NOT NULL REFERENCES kit_numbers(number),contract TEXT NOT NULL,
      before_state TEXT NOT NULL,after_state TEXT NOT NULL,UNIQUE(doc,rev,code));
    CREATE INDEX IF NOT EXISTS kit_event_history ON kit_events(code,id);`);
}
export function installKitForms(db,stamp){
  const missing=kitForms.filter(id=>!db.prepare('SELECT 1 FROM forms WHERE id=?').get(id));
  if(!missing.length)return;
  const add=db.prepare('INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,?,?,1)');
  for(const m of kitMembers)add.run(m.id,m.name,'成套生产',JSON.stringify([m.role]));
  for(const id of missing){
    const s=kitSchema(id);
    db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(id,JSON.stringify(s),stamp);
    const ver=publishDefinition(db,id,s,directory(db),stamp);
    db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver,id);
  }
}
