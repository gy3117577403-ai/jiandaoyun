import {STOCK,stockSchema} from '../shared/stock.js';
import {directory} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';

export const stockMembers=[
  {id:'stockClerk',name:'钣金入库文员试用',role:'a1SheetClerk'},
  {id:'stockCheck',name:'钣金成品入库确认试用',role:'a1SheetStock'},
  {id:'stockLead',name:'钣金车间主管试用',role:'a1ShopLead'}
];
export function installStock(db){
  db.exec(`CREATE TABLE IF NOT EXISTS stock_receipts(
    doc TEXT PRIMARY KEY REFERENCES records(id), header TEXT NOT NULL REFERENCES order_headers(id),
    number TEXT NOT NULL UNIQUE,period TEXT NOT NULL,seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 999),
    status TEXT NOT NULL CHECK(status IN ('draft','pending','returned','posted')),
    updated TEXT NOT NULL, UNIQUE(period,seq));
    CREATE INDEX IF NOT EXISTS stock_headers ON stock_receipts(header,status);
    CREATE TABLE IF NOT EXISTS stock_holds(
    doc TEXT NOT NULL REFERENCES stock_receipts(doc), batch TEXT NOT NULL REFERENCES production_batches(doc),
    line TEXT NOT NULL REFERENCES order_lines(id),quantity TEXT NOT NULL, PRIMARY KEY(doc,batch,line));
    CREATE INDEX IF NOT EXISTS held_batches ON stock_holds(batch,line);
    CREATE TABLE IF NOT EXISTS stock_entries(
    id INTEGER PRIMARY KEY,doc TEXT NOT NULL REFERENCES stock_receipts(doc),batch TEXT NOT NULL REFERENCES production_batches(doc),
    line TEXT NOT NULL REFERENCES order_lines(id),quantity TEXT NOT NULL,price TEXT NOT NULL,amount TEXT NOT NULL,
    actor TEXT NOT NULL,stamp TEXT NOT NULL,UNIQUE(doc,batch,line));
    CREATE INDEX IF NOT EXISTS stock_batches ON stock_entries(batch,line);`);
}
export function installStockForm(db,stamp,internal=false){
  if(db.prepare('SELECT 1 FROM forms WHERE id=?').get(STOCK))return;
  const add=db.prepare("INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,'钣金生产部',?,1)");
  for(const m of stockMembers)add.run(m.id,m.name,JSON.stringify([m.role]));
  const schema=stockSchema(internal);
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(STOCK,JSON.stringify(schema),stamp);
  const ver=publishDefinition(db,STOCK,schema,directory(db),stamp);
  db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver,STOCK);
}
