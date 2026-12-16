// 钣金设计确认单是普通表单，独立于 A1 的材料、布局分支。
export const DESIGN='sheet-design';
export const designDefaults=()=>({enabled:true,match:'group',allowReturn:true,requireDrawing:false});
export const designMatch={group:'原组合键 · 同合同全部匹配行',line:'仅选中的产品行（本站选项）'};
export const designTargets=[
  ['规格型号、当前组合键','A1 订货明细、J 全部匹配行','按确认后的规格重算，初始键保留'],
  ['名称、柜型、柜体颜色','A1 订货明细、J 全部匹配行','按选中明细带出，锁定只读'],
  ['设计完成人员、完成日期','J 全部匹配行','取提交人、提交时间'],
  ['16.钣金设计状态','A1 主表','已有有效确认置 1'],
  ['设计状态贡献值','J1 选中产品','每行只计一次，J 基础值不变'],
];
export const samePart=(a,b)=>a.name===b.name&&a.cabinet===b.cabinet&&a.spec===b.spec;
export const designKey=(number,row)=>number+row.name+row.cabinet+row.spec;
export const designStateText={waiting:'待分配',pending:'待设计',done:'已设计',skip:'免设计',excluded:'不参与',returned:'已退回'};
export function designFields(){
  const f=(id,label,type='text',extra={})=>({id,label,type,span:1,tab:'confirm',required:false,visibility:'read',system:true,...extra});
  const hide={visibility:'hide'},edit={visibility:'edit',system:false};
  const aux=(id,label,type='text')=>f(id,label,type,{tab:'support',...hide});
  const col=(...args)=>{const {tab,...c}=f(...args);return c;};
  const needed={required:true};
  return [
    f('number','钣金订单编号','text',needed),f('orderType','10.钣金订单类型-J1'),
    f('buyerName','需方'),f('description','订单简要描述','memo'),
    f('selection','完成设计选择明细','table',{span:2,columns:[
      col('selectedCode','产品编码'),col('selectedName','名称'),col('selectedCabinet','柜型'),
      col('selectedSpec','规格型号（W×D×H）'),col('selectedKey','原组合键','text',hide),col('waitingKey','2.未确认的','text',hide)]}),
    f('designLines','完成设计明细','table',{...edit,span:2,required:true,columns:[
      col('job','工装编号','text',hide),col('internalCode','内部码','text',hide),col('purchaseNo','采购编号','text',hide),
      col('itemCode','编码','text',hide),col('code','产品编码','text',needed),col('name','名称','text',needed),
      col('cabinet','柜型','text',needed),col('spec','规格型号（W×D×H）','text',{...edit,...needed}),
      col('color','柜体颜色'),col('packing','包装方式'),col('qty','数量','number',{...needed,precision:8}),
      col('unit','单位'),col('notes','备注','text',edit),col('delivery','合同交货时间'),
      col('drawings','订货图纸上传','file',{...edit,maxFiles:10,maxMB:500}),
      col('newKey','1.钣金订单编号+名称+柜型+规格型号-J1','text',hide),
      col('credit','2.设计状态1--J1','number',{...hide,precision:0}),
      col('seq','5.序号','number',{...hide,precision:0}),col('counter','6.计数','number',{...hide,precision:0}),
      col('originalKey','原:钣金订单编号+名称柜型规格型号','text',hide),
      col('outerPacking','包装方式-外部','text',hide),col('outerColor','柜体颜色-外部','text',hide),col('historyTag','历史订单','text',hide)
    ]}),
    f('designer','技术负责人','member',{initial:'actor'}),f('finishedDay','设计完成时间'),
    aux('brand','1.京能'),aux('changed','完成设计-是否有修改'),aux('selectedCount','4.未设计确认数量_筛选'),
    aux('selectedKeys','5.未设计确认集合_筛选','memo'),aux('completedAt','12.设计完成时间','date'),
    aux('designerName','13.技术负责人-J1')
  ];
}
export function checkDesignRule(schema,id){
  if(id!==DESIGN)return schema.designSync===undefined?[]:['钣金设计回写只能绑定设计确认单'];
  const r=schema.designSync,issues=[];
  if(!r||!Object.hasOwn(designMatch,r.match)||['enabled','requireDrawing','allowReturn'].some(k=>typeof r[k]!=='boolean'))
    issues.push('请核对设计回写的启用、匹配和退回设置');
  if(schema.flow.enabled||schema.catalog||schema.writeback?.enabled)issues.push('设计确认使用普通表单，不能同时开启审批、基础资料或其他回写');
  function check(fields,expected){
    for(const e of expected){
      const f=fields?.find(x=>x.id===e.id);
      if(!f||f.type!==e.type||!!f.system!==!!e.system||f.visibility!==e.visibility||
        f.derive||f.rule||f.serial||f.unique||e.required&&!f.required||
        e.id==='drawings'&&(!f.maxFiles||f.maxFiles>10))issues.push('请恢复设计确认字段及权限「'+e.label+'」');
      if(e.columns)check(f?.columns,e.columns);
    }
  }
  check(schema.fields,designFields());
  return issues;
}
export function selectedRows(order,ids,previous=[]){
  const old=new Map(previous.map(l=>[l._row,l]));
  const selected=order.lines.filter(l=>ids.includes(l.id)&&l.eligible);
  const selection=selected.map(l=>({_row:l.id,selectedCode:l.code,selectedName:l.name,selectedCabinet:l.cabinet,
    selectedSpec:l.spec,selectedKey:l.key,waitingKey:l.key+'♂'}));
  const designLines=selected.map((l,i)=>{
    const before=old.get(l.id);
    const {code,name,cabinet,spec,color,packing,qty,unit,delivery,job,internalCode,itemCode,purchaseNo}=l;
    return {_row:l.id,code,name,cabinet,spec:before?.spec??spec,color,packing,qty,unit,delivery,job,internalCode,itemCode,purchaseNo,
      notes:before?.notes||'',drawings:before?.drawings||[],originalKey:l.key,seq:String(i+1),counter:'1',
      outerPacking:packing,outerColor:color,credit:'1'};
  });
  return {number:order.number,orderType:order.type,buyerName:order.buyer,description:order.description,
    selection,designLines,selectedCount:String(selection.length),selectedKeys:selection.map(r=>r.waitingKey).join('')};
}
