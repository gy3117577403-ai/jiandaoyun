import {defaultValues,lookupChange,uid} from './model.js';

// Start with the current A1 definition. No approval or numbering fields come from the quote.
export function contractFromQuote(doc,values,q) {
  const {sources,schema}=doc;
  const source=sources.quote?.rows.find(r=>r.id===q.id);
  if(doc.version!==q.version||source?.revision!==q.rev||source.unavailableFor?.includes('quoteRef')) throw Error('报价或表单版本已变更，请重新打开登记页');
  if(values.orderItems?.length||values.buyer||values.supplier||values.quoteRef||
      ['buyerContacts','supplierContacts','buyerBilling','supplierBilling'].some(k=>values[k]?.length))
    throw Error('已有供需方、报价或订货明细。请在空白登记页使用带入，避免覆盖已填内容');
  const field=id=>schema.fields.find(f=>f.id===id);
  let next={...values,hasQuote:'yes'};
  for(const [key,id] of [['quoteRef',q.id],['buyer',q.buyer],['supplier',q.supplier]]){
    const f=field(key);
    const row=sources[f.source]?.rows.find(r=>r.id===id);
    if(!row||row.values[f.display]!==({quoteRef:q.number,buyer:q.customer,supplier:q.issuer})[key])
      throw Error('供需方或报价资料已变更，请重新打开登记页核对');
    next=lookupChange(f,id,next,sources);
    next._labels={...next._labels,[key]:row.values[f.display]};
  }
  if(!next.description&&doc.permissionNode.permissions.description==='edit') next.description=q.project;
  const columns=field('orderItems').columns;
  next.orderItems=q.lines.map(row=>{
    const input={...defaultValues(columns),...row,_row:uid('row')};
    if(input.qtyUnit){
      const unit=sources.contractOptions?.rows.find(r=>r.id===input.qtyUnit&&r.values.optionType==='unit');
      if(unit) input._labels={qtyUnit:unit.values.optionName};
      else delete input.qtyUnit;
    }
    return input;
  });
  return next;
}
