// The four C2/production form definitions run on the existing parallel task engine.
export const KIT_PLAN='kit-production',KIT_SHIP='kit-shipping';
export const codeList=value=>String(value||'').split(/[\s,，;；]+/u).filter(Boolean).map(s=>s.normalize('NFKC').toUpperCase());
export const kitStages=[
  ['assemble','装配','安装确认',17,'a1ShipKit'],['wire','接线','接线确认',6,'kitWire'],
  ['inspect','成品检验','成品检验',7,['kitQuality','kitInspect']],['pack','成品包装','包装确认',8,'a1ShipKit']
];
const owner={mode:'creator'};
const role=value=>({mode:'role',value});
const who=a=>typeof a==='string'?role(a):Array.isArray(a)?{mode:'anyOf',targets:a.map(role)}:a;
const edit={system:false,visibility:'edit'},manual={...edit,required:true},wide={span:2};
const when=(field,value)=>({visibleWhen:{mode:'all',conditions:[{field,value}]}});
const opts=pairs=>pairs.map(([id,label])=>({id,label}));
const eq=(field,value)=>({field,op:'eq',value});
function definition(id,title,source,titles){
  const tabs=titles.map((title,i)=>({id:'kitTab'+i,title}));
  const fields=[],nodes=[],edges=[];
  const add=(tab,key,label,type='text',props={})=>{
    fields.push({id:key,label,type,tab:tabs[tab].id,span:1,visibility:'read',system:true,required:false,...(type==='number'&&{precision:0}),...props});
  };
  const input=(tab,key,label,type='text',props={})=>add(tab,key,label,type,{...manual,...props});
  const radio=(tab,key,label,caption,props={})=>input(tab,key,label,'radio',{options:opts(typeof caption==='string'?[['yes',caption]]:caption),...props});
  const stage=(key,label,sourceId,x,y,assign,editable=[],back=null,kind='stage',hidden=[])=>{
    const permissions=Object.fromEntries(fields.map(f=>[f.id,editable.includes(f.id)?'edit':hidden.includes(f.id)?'hide':'read']));
    nodes.push({id:key,label,sourceId,x,y,kind,assign:who(assign),defaultPermission:'hide',permissions,
      actions:{save:false,...(back&&{back})}});
  };
  const start=(label,editable,hidden=[])=>stage('start',label,0,400,20,{mode:'any'},editable,null,'start',hidden);
  const link=(a,b,condition)=>edges.push({id:'to_'+a+'_'+b,from:a,to:b,...(condition&&{when:condition})});
  const end=(y,description,extra={})=>{
    nodes.push({id:'end',kind:'end',label:'流程结束',x:400,y,assign:owner,permissions:{},actions:{}});
    return {title,description,fields,tabs,catalog:false,source,kit:{enabled:true,id,...extra},
      flow:{parallel:true,enabled:true,nodes,edges,channels:{app:true}}};
  };
  return {add,input,radio,start,stage,link,end};
}

function productionStages(d){
  for(const [key,,caption] of kitStages){
    d.radio(1,key+'Done',caption,'已完成');
    d.add(1,key+'By',caption+'人','member');
    d.add(1,key+'At',caption+'时间','date');
    d.add(1,key+'Qty','实际'+caption.replace('确认','')+'数量','number');
  }
  d.add(1,'reworkNote','最近退回原因','memo',wide);
  let prev='start';
  for(const [i,[key,title,,num,role]] of kitStages.entries()){
    d.stage(key,title,num,400,190+i*175,role,[key+'Done'],'previous');
    d.link(prev,key);prev=key;
  }
  d.link(prev,'end');
}
function deliveryFields(d){
  d.radio(1,'decision','发货审批',[['agree','同意发货'],['reject','不同意发货']],wide);
  d.input(1,'reason','不同意发货原因','memo',{...wide,...when('decision','reject')});
  d.radio(2,'planOK','确定发货','确定发货');
  d.input(2,'loadPlan','确定装车时间','date');
  d.input(2,'arrivalPlan','确定到达时间','date',{required:false});
  d.radio(3,'transport','车辆安排',[['company','公司车辆'],['carrier','物流']],wide);
  d.input(3,'vehicle','公司车号','text',when('transport','company'));
  d.input(3,'driver','指定驾驶员','member',{memberRole:'a1ShipDriver',...when('transport','company')});
  d.input(3,'carrierInfo','物流信息','memo',{...wide,...when('transport','carrier')});
  d.radio(3,'depart','出车确认','确认安排出车');
  d.add(3,'departedAt','出车确认时间','date');
  d.radio(4,'loadCheck','装车确认','已按发货清单装车，确认无误',{...wide});
  d.input(4,'loadedAt','装车时间','date',{required:false,help:'留空时使用确认时间。'});
  d.add(4,'postedAt','成套出库记账时间','date');
  d.add(4,'loadedBy','装车确认人','member');
  d.add(4,'actual','实际发货数量','number');
  d.radio(5,'delivered','送货确认','已送达');
  d.input(5,'deliveredAt','送达时间','date');
  d.radio(6,'archived','财务确认','回单已收到，并存档');
  d.input(6,'scan','回单扫描件','file',{required:false,maxFiles:6,maxMB:20});
  d.add(6,'archivedAt','归档时间','date');
}

export const kitActions={
  verify:'确认清单',
  assemble:'确认装配',wire:'确认接线',inspect:'成品检验通过',pack:'确认包装完成',
  revise:'重新提交发货申请',approve:'提交发货审批',schedule:'确认发货计划',logistics:'提交物流安排',
  drive:'确认出车',load:'确认装车出库',deliver:'确认送达',archive:'确认归档'
};
export function checkKit(s,id){
  if(!kitForms.includes(id))return s.kit?['成套规则仅限指定业务表单']:[];
  const original=kitSchema(id),errors=[];
  if(!s.flow.enabled||!s.flow.parallel||s.flow.withdraw==='start'||s.kit?.id!==id||
    Object.keys(original.kit).some(k=>typeof original.kit[k]==='boolean'?typeof s.kit[k]!=='boolean':original.kit[k]!==s.kit[k]))
    return ['请保留成套表单的流程、来源和记账规则'];
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  for(const f of original.fields){
    const v=s.fields.find(x=>x.id===f.id);
    if(!v||v.derive||v.enabledWhen||v.serial||v.rule||
      ['type','required','system','initial','memberRole','visibleWhen','default','precision','freePrecision'].some(k=>!same(v[k],f[k]))||
      !same(v.options?.map(o=>o.id),f.options?.map(o=>o.id)))errors.push('请恢复成套字段「'+f.label+'」的类型及取值规则');
  }
  for(const n of original.flow.nodes){
    const v=s.flow.nodes.find(x=>x.id===n.id);
    if(!v||v.kind!==n.kind){errors.push('请保留成套流程节点「'+n.label+'」');continue}
    if(n.kind==='end')continue;
    const a=v.actions||{};
    if(a.transfer||a.terminate||a.save!==false||a.back&&!same(a.back,n.actions.back)||
      original.fields.some(f=>v.permissions?.[f.id]!==n.permissions[f.id])||
      (n.assign.mode==='field'||n.assign.mode==='creator')&&!same(n.assign,v.assign))
      errors.push('请保留「'+n.label+'」关键字段权限、负责人来源及退回限制');
  }
  if(original.flow.nodes.length!==s.flow.nodes.length||original.flow.edges.length!==s.flow.edges.length||
    original.flow.edges.some(e=>!s.flow.edges.some(x=>!x.disabled&&x.from===e.from&&x.to===e.to&&same(e.when,x.when))))
    errors.push('请保留成套各工序、仓库和发货审批连线，避免重复记账');
  return errors;
}

export const KIT_IN='kit-inbound',KIT_OUT='kit-outbound';
export const kitForms=[KIT_PLAN,KIT_IN,KIT_SHIP,KIT_OUT];
export const kitTitles={
  [KIT_PLAN]:'成套生产计划单新',[KIT_IN]:'成品入库单-成套',[KIT_OUT]:'成品出库单-成套',[KIT_SHIP]:'C2.成套订单发货'
};
export const kitPrefix={[KIT_PLAN]:'CTJH',[KIT_SHIP]:'CTFH',[KIT_IN]:'CTRK',[KIT_OUT]:'CTCK'};
export const kitNames={[KIT_PLAN]:'生产',[KIT_SHIP]:'发货',[KIT_IN]:'入库',[KIT_OUT]:'出库核对'};
const source=(id,v)=>({form:kitTitles[id],flowVersion:v});
function identity(d,label){
  d.add(0,'number',label,'text',{help:'提交后自动生成'});
  d.add(0,'applicant','申请人','member',{initial:'actor'});
}
function cabinets(d,label){
  d.input(0,'codes',label,'memo',{...wide,help:'每台一条柜子编码。扫码或粘贴多行，不能重复。'});
  d.add(0,'quantity','柜子数量','number');
}
function productInfo(d){
  d.add(0,'contract','成套合同编号');d.add(0,'customer','需方');
  d.add(0,'product','成套产品编码','memo',wide);
}
function warehouseDefinition(id){
  const inbound=id===KIT_IN,title=kitTitles[id],verb=inbound?'入库':'出库';
  const d=definition(id,title,source(id,'V1'),['成品'+verb+'清单',verb+'确认']);
  identity(d,'成品'+verb+'单编号');
  if(!inbound)d.add(0,'shipment','成套发货单号');
  productInfo(d);
  if(inbound)d.input(0,'warehouse','成品仓库');
  else d.add(0,'warehouse','出库仓库');
  cabinets(d,'扫描'+verb);
  d.add(0,'requestedAt',verb+'登记时间','date');
  d.radio(1,'confirm',verb+'确认','已按柜子编码核对无误');
  d.add(1,'confirmedAt',verb+'确认时间','date');
  d.add(1,'confirmedBy',verb+'确认人','member');
  d.add(1,'confirmedQty',verb+'确认数量','number');
  d.start('成品'+verb+'登记',inbound?['warehouse','codes']:['codes']);
  d.stage('verify',verb+'确认',1,400,225,owner,['confirm'],'previous');
  d.link('start','verify');d.link('verify','end');
  return d.end(432,inbound?'按已包装柜码登记，原登记人核对后确认入库。':'核对已分配给本发货单的全部实物柜码，禁止替换、漏扫或重复扫码。',
    {submitLabel:'提交'+verb+'登记',prefix:kitPrefix[id]});
}
export function kitSchema(id){
  if(id===KIT_PLAN)return planDefinition();
  if(id===KIT_SHIP)return dispatchDefinition();
  if(id===KIT_IN||id===KIT_OUT)return warehouseDefinition(id);
  throw Error('未知成套表单');
}

function planDefinition(){
  const d=definition(KIT_PLAN,kitTitles[KIT_PLAN],source(KIT_PLAN,'V4'),['生产计划单','安装、接线、检验与包装','钣金转收来源']);
  identity(d,'生产单号');
  d.input(0,'contract','成套合同编号');d.input(0,'customer','成套需方');
  d.input(0,'product','成套产品编码');d.input(0,'name','产品名称');
  d.input(0,'cabinet','柜型');d.input(0,'spec','规格型号');
  d.input(0,'quantity','下单生产数量','number',{min:'1',freePrecision:true});
  d.input(0,'due','计划完工时间','date');
  d.input(0,'codes','柜子编码','memo',{...wide,help:'每行录入一个柜码，数量必须与本次下单数相符。'});
  d.input(0,'memo','备注','memo',{...wide,required:false});
  d.radio(0,'ordered','下单确认','确认下单');
  for(const [key,label] of Object.entries({receipt:'钣金转收单号',sheetOrder:'钣金订单编号',sheetProduct:'钣金产品编码',job:'工装编号/项目号',
    purchaseNo:'采购编号/订单号码',internalCode:'内部码',itemCode:'编码',unit:'单位',receivedAt:'转收时间',received:'该行转收数量'}))d.add(2,key,label);
  productionStages(d);
  d.start('生产下单',['contract','customer','product','name','cabinet','spec','quantity','due','codes','memo','ordered']);
  return d.end(920,'选择已确认的钣金转收明细，绑定成套产品和柜子编码，按批派工。',{prefix:'CTJH',submitLabel:'提交成套生产计划'});
}
function dispatchDefinition(){
  const d=definition(KIT_SHIP,kitTitles[KIT_SHIP],source(KIT_SHIP,'V23'),
    ['发货申请','发货审批','发货确认','物流安排','装车确认','送达确认','回单管理']);
  identity(d,'发货单号');productInfo(d);
  cabinets(d,'发货柜子选择');
  d.add(0,'manifest','订货明细','memo',wide);
  d.input(0,'address','收货地点','text',wide);
  d.input(0,'contact','收货人');d.input(0,'phone','收货人联系方式');
  d.input(0,'requestedAt','要求到达时间','date');
  d.input(0,'packing','包装要求');d.input(0,'memo','发货注意事项','memo',{...wide,required:false});
  deliveryFields(d);
  const issue=['codes','address','contact','phone','requestedAt','packing','memo'];
  const privateItems=['decision','reason','archived','archivedAt','scan'];
  d.start('发货申请',issue,['decision','reason','scan']);
  d.stage('approve','发货审批',1,400,188,'a1Review',['decision','reason'],'previous','stage',['scan']);
  d.stage('revise','发货申请修改',2,800,188,owner,issue,null,'stage',['scan']);
  d.stage('schedule','发货确认',3,400,368,'kitLead',['planOK','loadPlan','arrivalPlan'],'previous','stage',privateItems);
  d.stage('logistics','物流安排',4,400,548,'a1ShipPlanner',['transport','vehicle','driver','carrierInfo'],'previous','stage',privateItems);
  d.stage('drive','出车确认',11,100,752,{mode:'field',value:'driver'},['depart'],'previous','stage',privateItems);
  d.stage('load','装车确认',10,670,752,'a1ShipLoad',['loadCheck','loadedAt'],'previous','stage',privateItems);
  d.stage('deliver','送达确认',8,670,948,owner,['delivered','deliveredAt'],'previous','stage',['scan']);
  d.stage('archive','回单管理',14,670,1135,'a1ShipFinance',['archived','scan'],'previous','stage',['decision','reason']);
  d.stage('info','物流信息抄送',12,50,548,{mode:'anyOf',targets:[owner]},[],null,'cc',privateItems);
  d.stage('trip','司机确认抄送',13,40,948,{mode:'anyOf',targets:[owner]},[],null,'cc',privateItems);
  d.stage('warehouseCopy','装车确认抄送',19,1000,752,['a1ShipWarehouse'],[],null,'cc',privateItems);
  d.link('start','approve');d.link('approve','revise',eq('decision','reject'));d.link('revise','approve');
  d.link('approve','schedule',eq('decision','agree'));d.link('schedule','logistics');
  d.link('logistics','drive',eq('transport','company'));d.link('logistics','info',eq('transport','carrier'));
  d.link('logistics','load');d.link('drive','trip');d.link('drive','end');d.link('load','warehouseCopy');
  d.link('load','deliver');d.link('deliver','archive');d.link('archive','end');
  return d.end(1330,'按成套合同及柜码登记发货。发货与钣金转收分别核算。',{prefix:'CTFH',submitLabel:'提交成套发货申请',writePlan:true});
}

export const kitStates={
  returned:'待修改',assemble:'待装配',wire:'待接线',inspect:'待成品检验',pack:'待包装',packed:'已包装',
  inbound:'待入库确认',stock:'可发货',held:'发货锁定',checking:'待出库确认',cleared:'已核对待装车',
  posted:'已装车',delivered:'已送达',approved:'待发货确认',review:'待审批',logistics:'待物流安排',ready:'待装车',
  shipped:'待送达',driving:'待确认出车',archive:'待回单',correcting:'装车补正',pending:'待确认',done:'已完成'
};
export const kitEvents={
  kitPlan:'成套下单',kitBack:'成套退回',kitAssemble:'成套装配',kitWire:'成套接线',kitInspect:'成套检验',kitPack:'成套包装',
  kitHoldIn:'成套待入库',kitIn:'成套入库',kitReserve:'成套发货锁定',kitRelease:'成套放柜',
  kitCheck:'成套出库核对',kitChecked:'成套出库核准',kitPost:'成套装车出库',kitDeliver:'成套送达',
  kitProgress:'成套发货进度',kitCorrect:'成套出库补正',kitReturn:'成套仓库退回'
};
export const kitFields={received:'钣金转收',planned:'生产下单',assembled:'装配完成',wired:'接线完成',inspected:'成品检验',packed:'已包装',
  inbound:'累计入库',held:'已锁柜',available:'成套可用',posted:'成套实发',delivered:'已送达',planDate:'计划发货日期'};
export const kitStarters={
  [KIT_PLAN]:['kitClerk'],[KIT_SHIP]:['kitClerk'],[KIT_IN]:['kitStock'],[KIT_OUT]:['kitStock']
};
