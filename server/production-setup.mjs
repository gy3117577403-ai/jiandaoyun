import {addWorkshop} from '../shared/workshop.js';
import {PRODUCTION,productionSchema} from '../shared/production.js';
import {directory} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';

export const productionMembers=[
  {id:'sheetPlan',role:'a1Plan',name:'钣金计划试用'},
  {id:'sheetCut',role:'a1SheetCut',name:'钣金下料试用'},
  {id:'sheetInstall',role:'a1SheetInstall',name:'钣金装配试用'},
  {id:'sheetBend',role:'a1SheetBend',name:'钣金折弯试用'},
  {id:'sheetWeld',role:'a1SheetWeld',name:'钣金焊接试用'},
  {id:'sheetInspect',role:'a1SheetInspect',name:'钣金成品检验试用'}
];
export function installProductionTables(db){
  db.exec(`CREATE TABLE IF NOT EXISTS production_batches(
    doc TEXT PRIMARY KEY REFERENCES records(id), number TEXT NOT NULL UNIQUE,
    header TEXT NOT NULL REFERENCES order_headers(id), group_key TEXT NOT NULL,
    quantity TEXT NOT NULL, submitted TEXT NOT NULL, run INTEGER UNIQUE NOT NULL REFERENCES order_runs(id));
    CREATE INDEX IF NOT EXISTS production_orders ON production_batches(header,group_key,run);
    CREATE TABLE IF NOT EXISTS production_lines(
    doc TEXT NOT NULL REFERENCES production_batches(doc),line TEXT NOT NULL REFERENCES order_lines(id),
    PRIMARY KEY(doc,line));
    CREATE INDEX IF NOT EXISTS production_affected ON production_lines(line);`);
}
export function installProductionForm(db,stamp,internal=false){
  const add=db.prepare("INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,'钣金生产部',?,1)");
  for(const m of productionMembers)add.run(m.id,m.name,JSON.stringify([m.role]));
  if(db.prepare('SELECT 1 FROM forms WHERE id=?').get(PRODUCTION))return;
  const schema=internal?addWorkshop(productionSchema(true)):productionSchema();
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(PRODUCTION,JSON.stringify(schema),stamp);
  const ver=publishDefinition(db,PRODUCTION,schema,directory(db),stamp);
  db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver,PRODUCTION);
}
