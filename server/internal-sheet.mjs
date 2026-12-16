// Per-cabinet identities bridge the existing internal order, workshop, D1 and C3.
// No synthetic A1 document and no C1 shipment is created.
import {randomUUID} from 'node:crypto';
import {designKey} from '../shared/design-confirm.js';
import {cutCodes} from '../shared/assembly.js';
import {fail} from './store.mjs';

export const hasInternal=db=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='internal_units'").get();
export function installInternal(db){
  db.exec(`CREATE TABLE IF NOT EXISTS internal_units(
    code TEXT PRIMARY KEY REFERENCES assembly_units(code),
    internal TEXT NOT NULL REFERENCES assembly_batches(doc),
    line TEXT NOT NULL REFERENCES order_lines(id),
    batch TEXT REFERENCES production_batches(doc),
    hold TEXT REFERENCES stock_receipts(doc),
    receipt TEXT REFERENCES stock_receipts(doc),
    CHECK(hold IS NULL OR receipt IS NULL),
    CHECK(batch IS NOT NULL OR (hold IS NULL AND receipt IS NULL)));
    CREATE INDEX IF NOT EXISTS internal_line ON internal_units(line,batch);
    CREATE INDEX IF NOT EXISTS internal_batch ON internal_units(batch,hold,receipt);
    CREATE INDEX IF NOT EXISTS internal_receipt ON internal_units(receipt);
    CREATE INDEX IF NOT EXISTS internal_hold ON internal_units(hold);
    CREATE TABLE IF NOT EXISTS internal_moves(
    id INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES internal_units(code),
    transfer TEXT NOT NULL REFERENCES assembly_batches(doc), kind TEXT NOT NULL CHECK(kind IN ('lock','out')),
    actor TEXT NOT NULL REFERENCES members(id),stamp TEXT NOT NULL,
    UNIQUE(code,kind));
    CREATE INDEX IF NOT EXISTS internal_transfer ON internal_moves(transfer,kind);`);
}

export function openInternalLine(db,args,order,codes,parent){
  const {record,stamp,ver,row}=args;
  const h=randomUUID(),line=randomUUID();
  const owner=order.sheetOwner,needed=order.sheetDesign==='yes';
  const source=JSON.parse(parent.data).j;
  if(!owner||!['yes','no'].includes(order.sheetDesign)||!codes.length||codes.length!==Number(order.quantity))
    fail(409,'内部订单的技术负责人、设计要求或柜码不完整');
  const header=JSON.stringify({buyer:order.customer,contractNo:order.number,assembly:order.contractNo,
    parent:parent.id,technicalOwner:owner,description:order.description});
  db.prepare(`INSERT INTO order_headers(id,source,contract_no,source_ver,rule_ver,source_rev,status,rev,original,data,created,updated)
    VALUES(?,?,?,?,?,?,'active',1,?,?,?,?)`).run(h,record,order.number,ver,ver,row.rev+1,header,header,stamp,stamp);
  const j={orderType:'内部订单',number:order.number,assemblyOrder:order.contractNo,code:order.productCode,
    name:order.itemName,cabinet:order.cabinet,spec:order.spec,buyer:order.customer,unit:order.unit,
    job:order.job,purchaseNo:order.purchaseNo,itemCode:order.itemCode,internalCode:order.internalCode,
    color:order.color||'',packing:source.packing||'',qty:order.quantity,price:order.sheetPrice,subtotal:order.sheetTotal,
    delivery:order.due,designPlan:order.drawingDue||'',technical:owner,designState:needed?'0':'-1',
    sales:order.businessOwner,details:order.memo||'',jingneng:'京能'};
  j.combinedKey=designKey(j.number,j);
  const data=JSON.stringify({j});
  db.prepare(`INSERT INTO order_lines(id,header,source_row,code,position,active,rev,original,data,updated)
    VALUES(?,?,?,?,1,1,1,?,?,?)`).run(line,h,parent.id,j.code,data,data,stamp);
  const add=db.prepare(`INSERT INTO internal_units(code,internal,line)
    SELECT code,internal,? FROM assembly_units WHERE code=? AND internal=? AND line=? AND transfer IS NULL`);
  for(const code of codes)if(!add.run(line,code,record,parent.id).changes)fail(409,'柜码已不属于该内部单，不能建立生产来源');
}

// Preserve the internal order number as the original J matching key. Design
// changes affect the cabinet body, never the finished product on the A2 line.
export function internalSource(db,a,h,body){
  if(!h||h.source!==a.id||a.phase!=='done'||h.status!=='active'||h.contract_no!==body.number||
    h.source_rev!==a.rev||h.source_ver!==a.ver)return;
  const row=db.prepare(`SELECT l.* FROM order_lines l JOIN assembly_batches b ON b.doc=? AND b.line=l.source_row
    WHERE l.header=? AND l.active=1 AND b.status='done' AND b.number=?`).get(a.id,h.id,body.number);
  if(!row)return;
  const data=JSON.parse(row.data),j=data.j;
  const units=db.prepare(`SELECT i.code,i.batch FROM internal_units i JOIN assembly_units u
    ON u.code=i.code AND u.internal=i.internal AND u.line=? WHERE i.internal=? AND i.line=? ORDER BY i.rowid`)
    .all(row.source_row,a.id,row.id);
  const codes=cutCodes(body.codes);
  if(j.orderType!=='内部订单'||j.number!==body.number||j.code!==body.productCode||j.qty!==body.quantity||
    j.spec!==body.spec||j.name!==body.itemName||j.cabinet!==body.cabinet||j.price!==body.sheetPrice||
    j.combinedKey!==designKey(j.number,j)||j.technical!==body.sheetOwner||j.designState!==(body.sheetDesign==='yes'?'0':'-1')||
    units.length!==Number(j.qty)||units.length!==codes.length||units.some((u,i)=>u.code!==codes[i]))return;
  return {row,j,data,units};
}

export function dispatchUnits(db,line,doc,codes){
  const bind=db.prepare('UPDATE internal_units SET batch=? WHERE line=? AND code=? AND batch IS NULL');
  for(const c of codes)if(!bind.run(doc,line,c).changes)fail(409,'所选内部柜码已排产或不属于该订单，请刷新余量');
}

export function stockCodes(db,batch,except=null){
  return db.prepare(`SELECT code FROM internal_units WHERE batch=? AND receipt IS NULL
    AND (hold IS NULL OR hold=?) ORDER BY rowid`).all(batch,except).map(r=>r.code);
}

export function changeReceiptUnits(db,doc,status,data){
  const prior=db.prepare('SELECT code FROM internal_units WHERE hold=?').all(doc);
  const release=db.prepare('UPDATE internal_units SET hold=NULL WHERE hold=?');
  if(status==='returned'){release.run(doc);return}
  const confirm=status==='posted';
  if(!confirm)release.run(doc);
  const store=confirm?db.prepare('UPDATE internal_units SET hold=NULL,receipt=? WHERE code=? AND batch=? AND line=? AND receipt IS NULL AND hold=?'):
    db.prepare('UPDATE internal_units SET hold=? WHERE code=? AND batch=? AND line=? AND receipt IS NULL AND hold IS NULL');
  if(confirm){
    const requested=data.receiptItems.flatMap(l=>cutCodes(l.requestedCodes));
    const held=new Set(prior.map(r=>r.code));
    if(held.size!==requested.length||requested.some(k=>!held.has(k)))fail(409,'入库预占与原申请柜码不一致');
  }
  for(const l of data.receiptItems){
    const {batch,line}=data._stock.links[l._row];
    for(const code of cutCodes(l.unitCodes)){
      if(!store.run(doc,code,batch,line,...(confirm?[doc]:[])).changes)fail(409,'柜码已变化，请刷新入库单');
    }
  }
  if(confirm)release.run(doc); // Return any short shipment to its original packaged lot.
}

export function transferUnits(db,args,result,ended){
  const {node,record,user,stamp}=args;
  const {line,source,codes}=result;
  const kind=node.id==='start'?'lock':ended?'out':null;
  const find=db.prepare(`SELECT m.transfer locked,x.transfer issued FROM internal_units i
    JOIN assembly_units u ON u.code=i.code AND u.internal=i.internal
    JOIN stock_entries e ON e.doc=i.receipt AND e.batch=i.batch AND e.line=i.line
    LEFT JOIN internal_moves m ON m.code=i.code AND m.kind='lock'
    LEFT JOIN internal_moves x ON x.code=i.code AND x.kind='out'
    WHERE i.code=? AND i.internal=? AND u.line=? AND u.transfer=? AND i.hold IS NULL`);
  const insert=db.prepare('INSERT INTO internal_moves(code,transfer,kind,actor,stamp) VALUES(?,?,?,?,?)');
  for(const c of codes){
    const unit=find.get(c,source,line,record);
    if(!unit||unit.issued||(kind==='lock'?unit.locked:unit.locked!==record))fail(409,'转序柜码未实收入库或锁定状态异常，整批未处理');
    if(kind)insert.run(c,record,kind,user.id,stamp);
  }
}

// Assembly ledger projects sheet progress without exposing commercial fields.
export function internalProgress(db,parent){
  if(!hasInternal(db))return null;
  const rows=db.prepare(`SELECT i.code,l.id sheetLine,l.data,b.number sheetPlan,d.number stockNo,
      pending.number pendingNo,r.phase,r.body,issued.stamp outAt,lock.stamp lockedAt
    FROM internal_units i JOIN assembly_units u ON u.code=i.code AND u.internal=i.internal
      JOIN order_lines l ON i.line=l.id AND l.active=1
      LEFT JOIN production_batches b ON b.doc=i.batch
      LEFT JOIN records r ON r.id=b.doc
      LEFT JOIN stock_receipts d ON d.doc=i.receipt AND d.status='posted'
      LEFT JOIN stock_receipts pending ON pending.doc=i.hold
      LEFT JOIN internal_moves issued ON issued.code=i.code AND issued.kind='out'
      LEFT JOIN internal_moves lock ON lock.code=i.code AND lock.kind='lock'
    WHERE u.line=?`).all(parent);
  return new Map(rows.map(r=>{
    const {j}=JSON.parse(r.data),v=r.body&&JSON.parse(r.body);
    const sheetState=r.outAt?'issued':r.lockedAt?'locked':r.stockNo?'ready':r.pendingNo?'sheetReceiving':
      r.phase==='done'&&v.packAt?'sheetPacked':r.sheetPlan?'sheetWorking':j.designState==='-1'||j.designedAt?'sheetPlanning':'sheetDesign';
    return [r.code,{sheetLine:r.sheetLine,sheetPlan:r.sheetPlan,sheetState,sheetSpec:j.spec,designAt:j.designedAt,
      sheetOwner:j.technical,skipDesign:j.designState==='-1',stockNo:r.stockNo||r.pendingNo,
      packedAt:v?.packAt,lockedAt:r.lockedAt,outAt:r.outAt}];
  }));
}

export function internalLedger(db){
  return db.prepare(`SELECT i.code,b.number plan,l.code product,h.contract_no orderNo,
    d.number receipt,e.stamp receivedAt,p.number pendingNo,t.number transfer,
    m.stamp lockedAt,x.stamp outAt,m.actor lockBy,x.actor outBy,
    CASE WHEN x.id IS NOT NULL THEN '已转收' WHEN m.id IS NOT NULL THEN '转序锁定'
      WHEN d.doc IS NOT NULL THEN '在库可转序' WHEN p.doc IS NOT NULL THEN '待入库确认' ELSE '待申请入库' END state
    FROM internal_units i JOIN production_batches b ON b.doc=i.batch JOIN records r ON r.id=b.doc AND r.phase='done'
      JOIN order_lines l ON l.id=i.line JOIN order_headers h ON h.id=l.header
      LEFT JOIN stock_receipts d ON d.doc=i.receipt
      LEFT JOIN stock_entries e ON e.doc=i.receipt AND e.line=i.line AND e.batch=i.batch
      LEFT JOIN stock_receipts p ON p.doc=i.hold
      LEFT JOIN internal_moves m ON m.code=i.code AND m.kind='lock'
      LEFT JOIN internal_moves x ON x.code=i.code AND x.kind='out'
      LEFT JOIN assembly_batches t ON t.doc=m.transfer
    ORDER BY b.run DESC,i.rowid`).all();
}

export function internalBalances(db){
  const lines=new Map(),lots=new Map();
  const rows=db.prepare(`SELECT i.code,i.line,i.batch,m.kind FROM internal_units i JOIN internal_moves m ON m.code=i.code
    WHERE m.kind='out' OR NOT EXISTS(SELECT 1 FROM internal_moves x WHERE x.code=i.code AND x.kind='out')`);
  for(const r of rows.iterate())for(const [map,id] of [[lines,r.line],[lots,r.batch]]){
    if(!map.has(id))map.set(id,{out:0,lock:0});
    map.get(id)[r.kind]++;
  }
  return (line,batch)=>({all:lines.get(line)||{out:0,lock:0},lot:lots.get(batch)||{out:0,lock:0}});
}
