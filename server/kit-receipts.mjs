import {createHash} from 'node:crypto';
import {qty} from './shipping-balances.mjs';

import {hasAssembly} from './a2-state.mjs';

// C1 and C3 remain independent. One C1 product line may draw from
// several D1 batches. Never count C1 rows or their group totals as units.
export function kitReceipts(db,onlyLine=null){
  const rows=new Map();
  for(const r of db.prepare(`SELECT e.doc,e.line,e.quantity,e.stamp,e.actor,d.number,b.number AS batch,
      l.header,l.data
    FROM shipping_entries e JOIN shipping_docs d ON d.doc=e.doc
      JOIN records r ON r.id=d.doc AND r.form='sheet-shipping' AND r.phase='done'
      JOIN production_batches b ON b.doc=e.batch
      JOIN order_lines l ON l.id=e.line AND l.header=d.header AND l.active=1
      JOIN order_headers h ON h.id=l.header AND h.status='active'
    WHERE d.route='kit' AND d.status='done' AND (? IS NULL OR e.line=?)
    ORDER BY e.id DESC`).iterate(onlyLine,onlyLine)){
    const key=createHash('sha256').update(JSON.stringify([r.doc,r.line])).digest('hex');
    if(!rows.has(key)){
      const {j}=JSON.parse(r.data);
      rows.set(key,{key,doc:r.doc,line:r.line,header:r.header,receipt:r.number,receivedAt:r.stamp,receiver:r.actor,
        sheetOrder:j.number,sheetProduct:j.code,customer:j.buyer,name:j.name,cabinet:j.cabinet,spec:j.spec,unit:j.unit,
        job:j.job,purchaseNo:j.purchaseNo,internalCode:j.internalCode,itemCode:j.itemCode,received:'0',lots:[]});
    }
    const item=rows.get(key);
    item.received=qty(item.received).plus(r.quantity).toFixed();
    item.lots.push({number:r.batch,quantity:r.quantity});
  }
  if(hasAssembly(db)){
    for(const r of db.prepare(`SELECT u.code,u.line,u.transfer AS doc,u.received,u.receiver,t.number,i.number sheetOrder,
        l.header,l.data,h.data head,h.contract_no
      FROM assembly_units u JOIN assembly_batches t ON t.doc=u.transfer AND t.status='done' AND t.line=u.line
        JOIN assembly_batches i ON i.doc=t.source AND i.doc=u.internal AND i.status='done'
        JOIN order_lines l ON l.id=u.line AND l.active=1 JOIN order_headers h ON h.id=l.header AND h.status='active'
      WHERE u.received IS NOT NULL AND (? IS NULL OR u.line=?) ORDER BY u.received DESC,u.rowid`).iterate(onlyLine,onlyLine)){
      const key=createHash('sha256').update(JSON.stringify([r.doc,r.line])).digest('hex');
      if(!rows.has(key)){
        const {j}=JSON.parse(r.data);
        rows.set(key,{key,doc:r.doc,line:r.line,header:r.header,receipt:r.number,receivedAt:r.received,receiver:r.receiver,
          sheetOrder:r.sheetOrder,sheetProduct:j.code,customer:j.buyer,name:j.name,cabinet:j.cabinet,spec:j.spec,unit:j.unit,
          job:j.job,purchaseNo:j.purchaseNo,internalCode:j.internalCode,itemCode:j.itemCode,received:'0',lots:[{number:r.sheetOrder,quantity:'0'}],
          assembly:true,contract:r.contract_no,product:j.code,codes:[],designed:!!JSON.parse(r.head).designedAt});
      }
      const item=rows.get(key);
      item.codes.push(r.code);
      item.received=item.lots[0].quantity=String(item.codes.length);
    }
  }
  return [...rows.values()];
}
