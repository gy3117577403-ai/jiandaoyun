import {assemblyForms} from '../shared/assembly.js';
import {assemblyDefinition} from './a2-forms.mjs';
import {directory} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';

export const assemblyMembers=[
  ['kitEngineer','成套技术负责人试用'],['kitManager','成套技术经理试用'],
  ['kitBuyer','成套采购负责人试用'],['kitCourier','钣金柜体内部交货人试用']
].map(([id,name])=>({id,role:id,name}));

export function installAssembly(db,stamp,internal=false){
  db.exec(`CREATE TABLE IF NOT EXISTS assembly_batches(
    doc TEXT PRIMARY KEY REFERENCES records(id),kind TEXT NOT NULL,number TEXT NOT NULL UNIQUE REFERENCES kit_numbers(number),
    source TEXT NOT NULL REFERENCES records(id),line TEXT NOT NULL REFERENCES order_lines(id),status TEXT NOT NULL,updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS assembly_source ON assembly_batches(source,line,status);
    CREATE TABLE IF NOT EXISTS assembly_units(
    code TEXT PRIMARY KEY,line TEXT NOT NULL REFERENCES order_lines(id),internal TEXT REFERENCES assembly_batches(doc),
    transfer TEXT REFERENCES assembly_batches(doc),received TEXT,receiver TEXT,
    CHECK(transfer IS NULL OR internal IS NOT NULL),CHECK(received IS NULL OR transfer IS NOT NULL));
    CREATE INDEX IF NOT EXISTS assembly_line ON assembly_units(line,internal,transfer);
    CREATE INDEX IF NOT EXISTS assembly_internal ON assembly_units(internal);
    CREATE INDEX IF NOT EXISTS assembly_transfer ON assembly_units(transfer);
    CREATE TABLE IF NOT EXISTS assembly_events(
    id INTEGER PRIMARY KEY, doc TEXT NOT NULL REFERENCES records(id),rev INTEGER NOT NULL,line TEXT NOT NULL REFERENCES order_lines(id),
    number TEXT NOT NULL,codes TEXT NOT NULL,actor TEXT NOT NULL,stamp TEXT NOT NULL,node TEXT NOT NULL,action TEXT NOT NULL,
    UNIQUE(doc,rev,line));`);
  db.prepare('INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,?,?,0)')
    .run('kitPastOrigin','原站指定提交人（已离职）','历史条件',JSON.stringify(['observer']));
  for(const m of assemblyMembers)db.prepare('INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,?,?,1)')
    .run(m.id,m.name,'成套技术',JSON.stringify([m.role]));
  for(const id of assemblyForms){
    if(db.prepare('SELECT 1 FROM forms WHERE id=?').get(id))continue;
    const s=assemblyDefinition(id);
    if(internal){
      s.assembly.internal=true;
      const original=s.fields.find(f=>f.id==='drawing');
      if(original)original.label='成套订货行图纸要求';
      if(id==='a2-internal')s.fields.find(f=>f.id==='sheetDesign').label='钣金是否需要图纸设计';
      if(id==='a2-internal')s.description='内部单办结后，需设计的柜体先由指定钣金技术员确认，免设计柜体可直接排产。包装和实收入库后才能转序。';
      if(id==='c3-transfer')s.description='从内部实收库存选择柜码。申请锁库，重送保留锁定，成套确认收货才扣库。';
    }
    db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(id,JSON.stringify(s),stamp);
    const ver=publishDefinition(db,id,s,directory(db),stamp);
    db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver,id);
  }
}
