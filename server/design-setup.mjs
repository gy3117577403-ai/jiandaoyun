import {makeFlow} from '../shared/model.js';
import {DESIGN,designDefaults,designFields} from '../shared/design-confirm.js';
import {publishDefinition} from './publishing.mjs';
import {directory} from './accounts.mjs';

export function installDesignTables(db){
  db.exec(`CREATE TABLE IF NOT EXISTS design_batches(
    id INTEGER PRIMARY KEY, doc TEXT NOT NULL REFERENCES records(id), rev INTEGER NOT NULL,
    header TEXT NOT NULL REFERENCES order_headers(id), run INTEGER NOT NULL UNIQUE REFERENCES order_runs(id),
    submitted TEXT NOT NULL, snapshot TEXT NOT NULL, return_run INTEGER UNIQUE REFERENCES order_runs(id),
    UNIQUE(doc,rev));
    CREATE UNIQUE INDEX IF NOT EXISTS active_design ON design_batches(doc) WHERE return_run IS NULL;
    CREATE INDEX IF NOT EXISTS design_orders ON design_batches(header,return_run);
    CREATE TABLE IF NOT EXISTS design_lines(
    batch INTEGER NOT NULL REFERENCES design_batches(id), line TEXT NOT NULL REFERENCES order_lines(id),
    selected INTEGER NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(batch,line));
    CREATE UNIQUE INDEX IF NOT EXISTS current_design ON design_lines(line) WHERE active=1 AND selected=1;
    CREATE INDEX IF NOT EXISTS design_affected ON design_lines(line,active,batch);`);
}
export function installDesignForm(db,stamp,internal=false){
  if(db.prepare('SELECT 1 FROM forms WHERE id=?').get(DESIGN))return;
  const schema={title:'1.钣金设计确认单',description:internal?'从待设计的钣金订单选择明细。内部单由指定技术员确认，免设计直接进入待排产。':'从已分配的外部钣金订单选行，填写完成规格并上传图纸。',
    source:{form:'1.钣金设计确认单',target:'a1-contract',...(internal&&{internalTarget:'a2-internal'})},catalog:false,flow:makeFlow(),designSync:designDefaults(),
    tabs:[{id:'confirm',title:'设计确认'},{id:'support',title:'辅助'}],fields:designFields()};
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(DESIGN,JSON.stringify(schema),stamp);
  const v=publishDefinition(db,DESIGN,schema,directory(db),stamp);
  db.prepare('UPDATE forms SET published=? WHERE id=?').run(v,DESIGN);
}
