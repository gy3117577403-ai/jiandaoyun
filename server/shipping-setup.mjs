import {SHIP,shippingSchema} from '../shared/shipping.js';
import {directory} from './accounts.mjs';
import {publishDefinition} from './publishing.mjs';

export const shippingMembers=[
  {id:'shipPlanner',role:'a1ShipPlanner',name:'物流安排试用'},
  {id:'shipDriver',role:'a1ShipDriver',name:'驾驶员试用'},
  {id:'shipLoad',role:'a1ShipLoad',name:'成品装车确认试用'},
  {id:'shipFinance',role:'a1ShipFinance',name:'财务签收单试用'},
  {id:'shipKit',role:'a1ShipKit',name:'成套收货试用'},
  {id:'shipWarehouse',role:'a1ShipWarehouse',name:'仓库主管试用'}
];
export function installShipping(db){
  db.exec(`CREATE TABLE IF NOT EXISTS shipping_docs(
    doc TEXT PRIMARY KEY REFERENCES records(id), header TEXT NOT NULL REFERENCES order_headers(id),
    number TEXT UNIQUE, status TEXT NOT NULL, route TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS shipping_header ON shipping_docs(header,status);
    CREATE TABLE IF NOT EXISTS shipping_numbers(
    number TEXT PRIMARY KEY,period TEXT NOT NULL,seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 999),
    doc TEXT NOT NULL REFERENCES shipping_docs(doc), UNIQUE(period,seq));
    CREATE TABLE IF NOT EXISTS shipping_holds(
    doc TEXT NOT NULL REFERENCES shipping_docs(doc), line TEXT NOT NULL REFERENCES order_lines(id),
    batch TEXT NOT NULL, quantity TEXT NOT NULL, PRIMARY KEY(doc,batch,line));
    CREATE INDEX IF NOT EXISTS shipping_held ON shipping_holds(line,batch);
    CREATE TABLE IF NOT EXISTS shipping_entries(
    id INTEGER PRIMARY KEY,doc TEXT NOT NULL REFERENCES shipping_docs(doc),line TEXT NOT NULL REFERENCES order_lines(id),
    batch TEXT NOT NULL,quantity TEXT NOT NULL,price TEXT NOT NULL,amount TEXT NOT NULL,
    actor TEXT NOT NULL,stamp TEXT NOT NULL, UNIQUE(doc,batch,line));
    CREATE INDEX IF NOT EXISTS shipping_posted ON shipping_entries(line,batch);`);
}
export function installShippingForm(db,stamp){
  if(db.prepare('SELECT 1 FROM forms WHERE id=?').get(SHIP))return;
  const add=db.prepare('INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,?,?,1)');
  for(const m of shippingMembers)add.run(m.id,m.name,m.id==='shipFinance'?'财务部':'发货管理',JSON.stringify([m.role]));
  const schema=shippingSchema();
  db.prepare('INSERT INTO forms VALUES(?,?,1,0,?)').run(SHIP,JSON.stringify(schema),stamp);
  const ver=publishDefinition(db,SHIP,schema,directory(db),stamp);
  db.prepare('UPDATE forms SET published=? WHERE id=?').run(ver,SHIP);
}
