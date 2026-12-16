import Decimal from 'decimal.js';
import {access,empty} from './model.js';

// V26 hides canceledQty during filing. The generic calculator leaves a formula
// alone when it cannot read an operand. Apply only the user's visible quantity
// delta to the server's last net quantity. Never create/send a hidden field.
export function orderPreview(schema,node,input,previous){
  if(schema.source?.flowVersion!=='V26'||!node||!input.orderItems?.length) return input;
  const table=schema.fields.find(f=>f.id==='orderItems');
  const column=id=>table?.columns?.find(c=>c.id===id);
  const mode=id=>column(id)&&access(schema,node,column(id),table);
  const rule=column('netQty')?.rule;
  if(!table||access(schema,node,table)!=='edit'||mode('qty')!=='edit'||mode('netQty')==='hide'||
     mode('canceledQty')!=='hide'||rule?.op!=='subtract'||!rule.emptyAsZero||
     rule.a!=='qty'||rule.b!=='canceledQty')return input;
  const old=new Map((previous?.orderItems||[]).map(r=>[r._row,r]));
  return {...input,orderItems:input.orderItems.map(row=>{
    const saved=old.get(row._row);
    if(saved&&saved.qty===row.qty) return {...row,netQty:saved.netQty};
    try{
      const qty=new Decimal(empty(row.qty)?0:row.qty);
      const net=saved?qty.minus(empty(saved.qty)?0:saved.qty).plus(saved.netQty):qty;
      return {...row,netQty:net.isFinite()&&Math.abs(net.e)<=30?net.toFixed():''};
    }catch{return {...row,netQty:''};}
  })};
}
