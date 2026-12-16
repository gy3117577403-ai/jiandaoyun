// J 的字段顺序、来源及更新范围来自 2026-12-15 原站配置。
// null = 上游未映射，不能在同步时清空。first = 仅新增，不覆盖后续业务。
export const J_TARGET='a1-order-lines-j';
export const J_TITLE='1.1钣金外部订单明细中间表J';
export const groups=['订单信息','计划完成日期','设计完成情况','生产完成情况','辅助','表外字段'];
const lineText=['job','internalCode','purchaseNo','itemCode','codeDetails','itemName','spec'];
const raw=[
  ['initialKey','初始:钣金订单编号+名称+柜型+规格型号','lineJoinKey'],
  ['combinedKey','钣金订单编号+名称+柜型+规格型号','lineJoinKey'],
  ['orderType','钣金订单类型','sheetOrderType','first'],
  ['buyer','需方','buyer'],
  ['number','钣金订单编号','contractNo','first'],
  ['code','产品编码','productCode'],
  ['name','名称','itemName'],
  ['cabinet','柜型','cabinet'],
  ['spec','规格型号（H×W×D）','spec'],
  ['unit','单位','qtyUnit'],
  ['color','柜体颜色','color'],
  ['packing','包装方式','packing'],
  ['purchaseNo','采购编号','purchaseNo'],
  ['job','工装编号','job'],
  ['internalCode','内部码','internalCode'],
  ['itemCode','编码','itemCode'],
  ['qty','下单数量','netQty'],
  ['urgency','常规/加急','urgency'],
  ['delivery','交货日期','deliveryJ1'],
  ['shipPlan','计划发货时间','deliveryJ1'],
  ['planDate','计划交货日期-计划修改','deliveryAt','first'],
  ['designPlan','设计计划完成时间-计划修改','designPlannedAt','first'],
  ['technical','技术负责人','technicalOwnerName'],
  ['designedAt','设计完成日期'],['designer','设计完成人员'],
  ['productionAt','生产下单时间'],['cutAt','下料完成时间'],['weldAt','焊接完成时间'],
  ['sprayAt','喷塑完成时间'],['assemblyAt','装配完成时间'],['inspectionAt','检验完成时间'],
  ['details','编码明细-前端返回','codeDetails'],
  ['jingneng','京能','jingneng','first'],
  ['assemblyNo','成套订单编号','assemblyOrder','first'],
  ['designState','设计状态-1/0/1','drawingState','first'],
  ['price','含税单价','price'],['subtotal','小计','subtotal'],['sales','商务人员','registrar'],
  ['historyTag','历史订单标记'],
];
const main=['buyer','contractNo','sheetOrderType','urgency','technicalOwnerName','jingneng','assemblyOrder','registrar','salesManager','technicalOwner'];
const mandatory=['number','code','name','cabinet','spec','qty','unit','delivery','assemblyNo','price','subtotal','buyer'];
const choices={
  job:lineText,internalCode:lineText,purchaseNo:lineText,itemCode:lineText,details:lineText,
  shipPlan:['deliveryJ1','deliveryAt'],planDate:['deliveryAt','designPlannedAt'],
  designPlan:['designPlannedAt','deliveryAt'],sales:['registrar','salesManager'],
  technical:['technicalOwnerName','technicalOwner'],
  color:['color','colorResolved'],packing:['packing','packingResolved'],
};
export const jFields=raw.map(([id,label,source,mode],i)=>({
  id,label,source,group:groups[[18,22,25,31,38,39].findIndex(k=>i<k)],
  access:['combinedKey','jingneng'].includes(id)?'隐藏':id==='unit'?'只读':'可编辑',
  fixed:mandatory.includes(id),update:!!source&&mode!=='first',sources:choices[id]||(source?[source]:[]),
  type:['qty','designState','price','subtotal'].includes(id)?'数字':['sales','designer'].includes(id)?'成员单选':
    ['designPlan','planDate'].includes(id)?'日期':(i===23||i>=25&&i<31)?'日期时间':'单行文本',
  required:['number','name','cabinet','spec','assemblyNo'].includes(id)
}));
export const sourceField=(schema,key)=>main.includes(key)?schema.fields.find(f=>f.id===key):
  schema.fields.find(f=>f.id==='orderItems')?.columns?.find(f=>f.id===key);
export const fromHeader=key=>main.includes(key);
export const triggers={changes:'修改数据或流程变更',review:'仅评审提交时建立',finished:'整单流转完成'};
export const filters={all:'全部合同',rush:'仅加急',regular:'仅常规',quoted:'仅关联报价',direct:'仅直接登记'};
export function defaultOrderRule(){
  return {enabled:true,target:J_TARGET,table:'orderItems',event:'changes',filter:'all',dateFallback:true,
    mappings:Object.fromEntries(jFields.filter(f=>f.source).map(f=>[f.id,{from:f.source,update:f.update}]))};
}
export function checkOrderRule(schema,form){
  const r=schema.orderSync;
  if(r===undefined) return [];
  if(!r || typeof r!=='object'||typeof r.enabled!=='boolean'||form!=='a1-contract'||
    r.target!==J_TARGET||r.table!=='orderItems')return ['订单同步仅支持 A1 订货明细至外单中间表 J'];
  if(!r.enabled) return [];
  const errors=[];
  const field=id=>schema.fields.find(f=>f.id===id);
  if(!schema.flow.enabled||!schema.flow.parallel||schema.source?.flowVersion!=='V26'||
     !schema.flow.nodes.some(n=>n.id==='review'&&n.kind==='stage')||
     !field('contractAgreed')?.options?.some(x=>x.id==='yes')||field(r.table)?.type!=='table')
    errors.push('订单同步需要 V26 评审节点、是否同意的「是」选项及订货明细子表');
  if(!Object.hasOwn(triggers,r.event)||!Object.hasOwn(filters,r.filter)||typeof r.dateFallback!=='boolean')
    errors.push('订单同步时点、筛选条件或日期规则不正确');
  if(!r.mappings||typeof r.mappings!=='object'||Array.isArray(r.mappings))return [...errors,'请配置订单字段映射'];
  for(const k of Object.keys(r.mappings)) if(!jFields.some(f=>f.id===k&&f.source))errors.push('无法写入未开放的 J 表字段');
  for(const f of jFields.filter(f=>f.source)){
    const m=r.mappings[f.id];
    if(!m&&!f.fixed) continue;
    const src=m&&sourceField(schema,m.from);
    if(!src||!f.sources.includes(m.from)||typeof m.update!=='boolean'||(f.fixed&&m.update!==f.update)||
      ['file','table','heading'].includes(src.type)||
      (f.type==='数字'&&!['money','number','formula'].includes(src.type))||
      (f.type==='成员单选'&&src.type!=='member')||(f.type==='日期'&&src.type!=='date'))
      errors.push('订单映射「'+f.label+'」来源、类型或更新方式不正确');
  }
  for(const id of ['qty','canceledQty','lineIdentity','contractTotal','supplier','signedAt','registrar','needsDrawing','urgency','hasQuote','quoteRef']){
    if(!field(id)&&!sourceField(schema,id)) errors.push('订单同步缺少基础字段 '+id);
  }
  return errors;
}
export function matchesFilter(r,b){
  return r.filter==='all'||(r.filter==='quoted'&&b.hasQuote==='yes'&&!!b.quoteRef)||
    (r.filter==='direct'&&b.hasQuote==='no')||(['regular','rush'].includes(r.filter)&&b.urgency===r.filter);
}
