// D1 V25. The shipping path requires an empty (mandatory) order number.
// This definition is for confirmed external finished goods only.
export const STOCK='sheet-stock';
export const stockRoles=['a1SheetClerk','a1SheetStock','a1ShopLead'];
export const moneyFields=['unitPrice','lineTotal','receiptTotal'];
export const stockStatus={draft:'草稿',returned:'已退回',pending:'待确认',posted:'已入库'};
export const stockKeys=['receiptNo','orderNo','customer','receiptItems','planNumber','product','productName','specification','quantity','requested','actual','unitName','receivedAt','receiver','applicant','sysPhase','sysTask'];
export function stockSchema(internal=false){
  const tabs=[{id:'applyTab',title:'入库申请'},{id:'checkTab',title:'入库确认'}];
  const field=(id,label,type='text',more={})=>({id,label,type,tab:'applyTab',span:1,required:false,system:true,visibility:'read',
    ...(type==='number'?{precision:8,freePrecision:true}:{}),...more});
  const req={required:true},input={required:true,system:false,visibility:'edit'};
  const columns=[
    field('planNumber','包装批次'),field('product','产品编码'),field('quantity','入库数量','number',{...input,min:'0'}),
    field('unitName','单位'),field('requested','申请数量','number'),field('actual','实际入库数量','number'),
    field('productName','名称','text',req),field('cabinetName','柜型','text',req),field('specification','规格型号（W×H×D）','text',req),
    field('jobNumber','工装编号','text',req),field('purchaseNumber','采购编号','text',req),
    field('insideCode','内部码','text',req),field('customerCode','编码','text',req),
    field('colour','柜体颜色'),field('packaging','包装方式'),
    field('ordered','订货数量','number'),field('sent','已发数量','number'),field('received','已入库数量','number'),
    field('note','备注'),field('unitPrice','含税单价(元)','number',{precision:2}),field('lineTotal','合计','number',{precision:2})];
  const fields=[
    field('receiptNo','入库单号','text',{...req,help:'首次暂存或提交时按月生成 BJRK + 年月 + 三位序号。'}),
    field('applicant','申请人','member',{initial:'actor'}),field('appliedAt','申请时间','date',{initial:'now'}),
    field('orderNo','钣金订单编号','text',req),field('customer','客户名称（需方）'),field('businessOwner','商务负责人','member'),
    field('brief','外部钣金订单简要描述','memo',{span:2}),
    field('receiptItems','入库明细','table',{...input,span:2,columns}),
    field('receiptTotal','入库金额（元）','number',{precision:2}),
    field('confirmReceipt','入库确认','radio',{...input,tab:'checkTab',span:2,options:[{id:'yes',label:'已按清单入库，确认无误'}]}),
    field('receivedAt','入库时间','date',{tab:'checkTab'}),field('receiver','入库确认人','member',{tab:'checkTab'})];
  if(internal){
    fields.find(f=>f.id==='brief').label='钣金订单简要描述';
    fields.splice(4,0,field('orderType','库存归属'),field('assemblyNumber','成套合同编号'));
    columns.splice(2,0,field('unitCodes','本次柜码','memo',{system:false,visibility:'edit'}),
      field('requestedCodes','申请柜码','memo'));
  }
  const all=[...fields,...columns];
  const node=(id,label,kind,sourceId,x,y,assign,edit=[],hidden=[],actions={})=>({
    id,label,kind,sourceId,x,y,assign,actions,defaultPermission:'hide',
    ...(['start','stage'].includes(kind)&&{fixedRows:['receiptItems']}),
    permissions:Object.fromEntries(all.map(f=>[f.id,edit.includes(f.id)?'edit':hidden.includes(f.id)?'hide':'read']))});
  const nodes=[
    node('start','入库申请','start',0,40,130,{mode:'any'},['receiptItems','quantity'],
      [...moneyFields,'confirmReceipt','receiver','receivedAt'],{save:true,print:true}),
    node('receive','入库确认','stage',19,383,130,{mode:'role',value:'a1SheetStock'},
      ['receiptItems','quantity','confirmReceipt'],[...moneyFields,'sent','received','ordered','receiver','receivedAt'],{back:['start'],save:false}),
    node('notifySales','抄送商务负责人','cc',20,720,330,{mode:'anyOf',targets:[
      {mode:'role',value:'a1Review'},{mode:'field',value:'businessOwner'}]},[],
      ['insideCode','customerCode','jobNumber','purchaseNumber','sent','received']),
    node('finish','流程结束','end',1,720,130,{mode:'creator'})];
  if(internal)for(const n of nodes.slice(0,2))n.permissions.unitCodes='edit';
  return {title:internal?'D1.钣金成品入库（含内部）':'D1.外部钣金订单入库',description:'按已包装批次和产品编码分批入库。申请预占，退回释放，确认按实收记库存。',
    catalog:false,source:{form:'D1.外部钣金订单入库',flowVersion:'V25'},tabs,fields,
    receipt:{...(internal&&{internal:true}),enabled:true,amend:true,reserveAt:'submit',postAt:'receive',prefix:'BJRK'},
    flow:{enabled:true,parallel:true,nodes,channels:{app:true},edges:[
      {id:'applyToCheck',from:'start',to:'receive'},{id:'postReceipt',from:'receive',to:'finish'},
      {id:'copyReceipt',from:'receive',to:'notifySales'}]}};
}
export function checkStock(s,id){
  if(id!==STOCK)return s.receipt?['入库规则只能用于 D1 订单入库']:[];
  const r=s.receipt,errors=[],base=stockSchema(r?.internal);
  if(!s.flow?.enabled||!s.flow.parallel||r?.reserveAt!=='submit'||r.postAt!=='receive'||r.prefix!=='BJRK'||
    typeof r.amend!=='boolean'||typeof r.enabled!=='boolean'||s.flow.withdraw==='start')
    return ['请保留 D1 提交预占、确认入账和月度编号规则'];
  const flatten=def=>def.fields.flatMap(f=>[f,...(f.columns||[])]);
  const all=flatten(s),list=flatten(base);
  for(const f of list){
    const item=all.find(x=>x.id===f.id);
    if(!item||f.type!==item.type||f.system!==item.system||f.required!==item.required||
      item.derive||item.visibleWhen||item.default||item.initial!==f.initial||
      (f.id==='quantity'&&(!item.freePrecision||item.roundTo!=null))||
      (f.id==='confirmReceipt'&&(item.options?.length!==1||item.options[0]?.id!=='yes')))
      errors.push('请恢复入库字段「'+f.label+'」的类型、必填和系统属性');
  }
  const table=s.fields.find(f=>f.id==='receiptItems');
  if(!base.fields.every(f=>s.fields.some(x=>x.id===f.id))||
    !base.fields.find(f=>f.id==='receiptItems').columns.every(c=>table?.columns?.some(x=>x.id===c.id)))
    errors.push('入库主表及明细列不能互换');
  for(const n of base.flow.nodes){
    const actual=s.flow.nodes.find(x=>x.id===n.id);
    if(!actual||actual.kind!==n.kind){errors.push('请恢复「'+n.label+'」节点');continue}
    if(n.kind==='end')continue;
    const a=actual.actions||{};
    if(a.transfer||a.terminate||a.back&&(n.id!=='receive'||!Array.isArray(a.back)||a.back.length!==1||a.back[0]!=='start')||
      n.id==='receive'&&(a.save!==false||a.print)||n.fixedRows&&!actual.fixedRows?.includes('receiptItems'))
      errors.push('「'+n.label+'」只允许按原明细办理，确认可退回申请');
    for(const f of list)if(n.permissions[f.id]!==actual.permissions?.[f.id])
      errors.push('请恢复「'+n.label+'」的字段权限「'+f.label+'」');
  }
  if(s.flow.nodes.length!==4||s.flow.edges.length!==3||!base.flow.edges.every(e=>
    s.flow.edges.some(x=>x.from===e.from&&x.to===e.to&&!x.disabled&&!x.when)))
    errors.push('请保留申请、确认、结束和确认后商务抄送连线');
  return errors;
}
