// C1 V28. Stable field IDs are also used by the ledger and the stock transaction.
export const SHIP='sheet-shipping';
export const planners=['a1ShipManager','a1ShipClerk','a1SheetClerk','a1SheetInstall','a1PmcSheet','a1Pmc'];
export const shipPrices=['price','subtotal','shipTotal'];
export const shipmentStages={draft:'草稿',returned:'待修改',review:'待审批',approved:'待发货确认',logistics:'待物流安排',receiving:'待成套收货',ready:'待装车',
  shipped:'已发货',delivered:'待回单',driving:'待确认出车',done:'已完成'};
export const role=value=>({mode:'role',value});
const owner={mode:'creator'};
const anyOf=(...targets)=>({mode:'anyOf',targets});
const yes=[['yes','是'],['no','否']];
export const localLoad=['load','kitReceipt'];
export const postNodes=[...localLoad,'directLoad'];
export const deliveries=['deliver','directDeliver'];
export const archives=['archive','directArchive'];
export const issueNodes=['start','revise'];
export const routeNames={standard:'本仓发货',direct:'外协直发',kit:'转成套'};
export const shipRoute=v=>v.direct==='yes'?'direct':v.kit==='yes'?'kit':'standard';
const eq=(field,value)=>({field,op:'eq',value});
const all=(...conditions)=>({mode:'all',conditions});
export function shippingSchema(){
  const tabs=['发货申请','发货审批','发货确认','物流管理','装车确认','回单管理','辅助区域']
    .map((title,i)=>({title,id:'dispatchTab'+i}));
  const field=(id,label,type='text',props={},tab=0)=>({id,label,type,tab:tabs[tab].id,span:1,required:false,
    system:true,visibility:'read',...(type==='number'?{precision:8,freePrecision:true}:{}),...props});
  const manual={system:false,visibility:'edit'},required={...manual,required:true};
  const input=(id,label,tab=0,type='text',extra={})=>field(id,label,type,{...required,...extra},tab);
  const radio=(id,label,tab,items,extra={})=>input(id,label,tab,'radio',{
    options:items.map(([id,label])=>({id,label})),...extra});
  const choice=(id,label,tab,caption)=>radio(id,label,tab,[['yes',caption]]);
  const visible=(field,value)=>({visibleWhen:{mode:'all',conditions:[{field,value}]}});
  const money={precision:2,freePrecision:false},wide={span:2};
  const columns=[
    field('batchNumber','包装批次'),field('productCode','产品编码'),field('name','名称'),field('cabinet','柜型'),
    field('spec','规格型号（W×H×D）'),field('color','柜体颜色'),field('packing','包装方式'),
    field('ordered','订货数量','number'),field('sent','已发数量','number'),
    input('quantity','发货数量',0,'number',{min:'0'}),field('unit','单位'),
    field('price','含税单价（元）','number',money),field('subtotal','小计（元）','number',money),
    input('lineNote','备注',0,'text',{required:false}),field('contractDate','合同发货时间'),
    field('job','工装编号'),field('purchaseNo','采购编号'),field('internalCode','内部码'),field('itemCode','编码'),
    field('lineKey','订单编号+名称+柜型+规格型号'),field('actual','实际发货数量','number')];
  const fields=[
    field('shipNo','发货单号','text',{help:'首次保存或提交按要求到货月份生成 BJFH + 年月 + 三位序号。'}),
    field('applicant','申请人','member',{initial:'actor'}),field('orderNo','钣金订单编号'),field('customer','客户名称（需方）'),
    field('supplier','供方名称（供方）'),field('description','订单简要描述','memo',wide),
    radio('direct','是否外协厂家直发',0,yes,{default:'no'}),
    radio('kit','外部钣金转内部成套',0,yes,{default:'no'}),
    field('dispatchItems','订货明细','table',{...required,...wide,columns}),field('shipTotal','发货金额合计（元）','number',money),
    input('address','收货地点',0,'text',wide),input('contact','收货人'),input('phone','收货人联系方式'),
    input('requestedAt','要求到货时间',0,'date'),input('packRequest','包装要求'),
    input('memo','发货注意事项',0,'memo',{...wide,required:false}),
    radio('decision','发货审批',1,[['agree','同意发货'],['reject','不同意发货']],wide),
    input('reason','不同意发货原因',1,'memo',{...visible('decision','reject'),...wide}),
    choice('confirmShip','确定发货',2,'确定发货'),input('loadPlan','确定装车时间',2,'date'),
    input('arrivalPlan','确定到货时间',2,'date',{required:false}),
    radio('transport','物流安排',3,[['company','公司车辆'],['carrier','物流']],wide),
    input('vehicle','车号选择',3,'text',visible('transport','company')),
    input('driver','指定驾驶员',3,'member',{memberRole:'a1ShipDriver',...visible('transport','company')}),
    input('carrierInfo','物流信息',3,'memo',{...visible('transport','carrier'),...wide,help:'请登记物流公司、运单号及联系方式。'}),
    choice('depart','出车确认',3,'确认安排出车'),field('departedAt','出车确认时间','date',{},3),
    choice('delivered','送货确认',3,'已送达'),input('deliveredAt','送达时间',3,'date'),
    choice('loadCheck','装车确认',4,'已按发货清单装车，确认无误'),input('loadedAt','装车时间',4,'date',{required:false,help:'不填时记录确认时间。'}),
    field('postedAt','实发记账时间','date',{},4),field('loadedBy','确认人','member',{},4),
    choice('archived','财务确认',5,'回单已收到，并存档'),input('scan','回单扫描件',5,'file',{required:false,maxFiles:6,maxMB:20}),
    field('archivedAt','归档时间','date',{},5),
    field('monthKey','要求到货时间 yyMM','text',{},6),field('planDate','计划发货时间','date',{dateOnly:true},6)
  ];

  const flat=[...fields,...columns];
  const issue=['direct','kit','dispatchItems','quantity','lineNote','address','contact','phone','requestedAt','packRequest','memo'];
  const base=flat.filter(f=>f.tab===tabs[0].id&&!shipPrices.includes(f.id)&&!['lineKey','supplier'].includes(f.id)).map(f=>f.id);
  const timing=['loadPlan','arrivalPlan','confirmShip'],logistics=['transport','driver','vehicle','carrierInfo'];
  const stock=['loadCheck','loadedAt','postedAt','loadedBy'],received=['delivered','deliveredAt'];

  const define=(id,label,kind,sourceId,x,y,assign,edit,view,actions={})=>{
    const shown=new Set([...base,...view,...edit]);
    return {id,label,kind,sourceId,x,y,assign,defaultPermission:'hide',actions,
      fixedRows:['dispatchItems'],permissions:Object.fromEntries(flat.map(f=>[f.id,
        edit.includes(f.id)?'edit':shown.has(f.id)?'read':'hide']))};
  };
  const stage=(id,label,num,x,y,assign,edit,view=[],actions={back:'previous'})=>
    define(id,label,'stage',num,x,y,assign,edit,view,{save:false,...actions});
  const cc=(id,label,num,x,y,targets,view)=>define(id,label,'cc',num,x,y,anyOf(...targets),[],view);
  const finance=(id,num,x,y)=>stage(id,'回单管理',num,x,y,role('a1ShipFinance'),['archived','scan'],
    [...timing,...logistics,...stock,...received,...shipPrices,'archivedAt']);
  const warehouse=role('a1ShipWarehouse');
  const nodes=[
    define('start','发货申请','start',0,470,30,{mode:'any'},issue,[...shipPrices,'monthKey','planDate'],{save:true}),
    stage('approve','发货审批',1,470,200,role('a1Review'),['decision','reason','memo','direct'],shipPrices,{back:'previous',comment:true}),
    stage('revise','发货申请修改',2,860,200,owner,issue,[...shipPrices,'decision','reason','planDate','monthKey'],{}),
    stage('plan','发货确认',3,470,385,anyOf(...planners.map(role)),timing),
    stage('logistics','物流安排',4,470,570,role('a1ShipPlanner'),logistics,timing),
    stage('load','装车确认',10,770,765,role('a1ShipLoad'),['loadCheck','loadedAt'],[...timing,...logistics,'postedAt','loadedBy']),
    stage('drive','出车确认',11,190,765,{mode:'field',value:'driver'},['depart'],[...timing,'transport','driver','vehicle','departedAt']),
    stage('deliver','送达确认',6,770,960,owner,received,[...timing,...logistics,...stock]),
    finance('archive',14,770,1150),
    cc('sendInfo','物流信息抄送',12,85,570,[owner],[...timing,...logistics]),
    cc('sendTrip','司机送达确认抄送',13,75,955,[owner],['driver','vehicle','depart','departedAt']),
    cc('sendLoad','装车确认抄送',19,1100,765,[warehouse,owner],[...timing,...stock,...logistics]),
    stage('directPlan','发货确认-直发',15,1450,385,owner,timing),
    stage('directLoad','装车确认-直发',16,1450,765,owner,['loadCheck','loadedAt'],[...timing,'postedAt','loadedBy']),
    stage('directDeliver','送达确认直发',17,1450,960,owner,received,[...timing,...stock]),
    finance('directArchive',18,1450,1150),
    cc('sendDirect','直发装车抄送',20,1790,765,[owner],[...timing,...stock]),
    stage('kitReceipt','外部钣金转成套收货确认',21,2050,570,role('a1ShipKit'),['loadCheck','loadedAt'],[...timing,'postedAt','loadedBy']),
    cc('sendKit','仓库确认抄送',23,2370,570,[warehouse,owner],[...timing,...stock]),
    {id:'finish',label:'流程结束',kind:'end',sourceId:-1,x:630,y:1360,assign:owner,actions:{},permissions:{}}
  ];
  const edges=[];
  const link=(from,to,when)=>edges.push({id:'via_'+from+'_'+to,from,to,...(when&&{when})});
  link('start','approve');link('revise','approve');link('approve','revise',eq('decision','reject'));
  link('logistics','load');
  link('logistics','drive',eq('transport','company'));
  link('logistics','sendInfo',eq('transport','carrier'));
  link('drive','sendTrip');link('drive','finish');
  link('load','sendLoad');link('load','deliver');link('deliver','archive');link('archive','finish');
  link('approve','plan',all(eq('decision','agree'),eq('direct','no')));
  link('approve','directPlan',all(eq('decision','agree'),eq('direct','yes')));
  link('plan','logistics',eq('kit','no'));link('plan','kitReceipt',eq('kit','yes'));
  link('kitReceipt','sendKit');link('kitReceipt','finish');link('directPlan','directLoad');
  link('directLoad','sendDirect');link('directLoad','directDeliver');
  link('directDeliver','directArchive');link('directArchive','finish');
  return {title:'C1.钣金外部订单发货',description:'按订单行分批申请。装车或转成套收货前先锁定库存，外协直发不扣本仓。',
    catalog:false,tabs,fields,source:{form:'C1.钣金外部订单发货',flowVersion:'V28'},
    shipping:{enabled:true,direct:true,kit:true,writePlan:true,reserveAt:'submit',postAt:'load',prefix:'BJFH'},
    flow:{enabled:true,parallel:true,nodes,edges,channels:{app:true}}};
}

export function checkShipping(s,id){
  if(id!==SHIP)return s.shipping?['发货规则只能用于 C1']:[]; 
  const config=s.shipping,base=shippingSchema(),errors=[];
  if(!s.flow.enabled||!s.flow.parallel||s.flow.withdraw==='start'||config?.prefix!=='BJFH'||
    config.reserveAt!=='submit'||config.postAt!=='load'||['enabled','direct','kit','writePlan'].some(k=>typeof config[k]!=='boolean'))
    return ['请保留 C1 发货编号、订单占用和装车记账规则'];
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const all=s=>s.fields.flatMap(f=>[f,...(f.columns||[])]);
  const fields=all(s),locked=all(base);
  const table=s.fields.find(f=>f.id==='dispatchItems');
  for(const f of locked){
    const item=fields.find(x=>x.id===f.id);
    if(!item||!['type','required','system','initial','freePrecision','memberRole','visibleWhen','default'].every(k=>eq(item[k],f[k]))||
      item.derive||item.enabledWhen||item.roundTo!=null||!eq(item.options?.map(x=>x.id),f.options?.map(x=>x.id))||
      !(base.fields.includes(f)?s.fields:table?.columns)?.includes(item))errors.push('请恢复发货字段「'+f.label+'」的位置、类型、选项及系统设置');
  }
  for(const n of base.flow.nodes){
    const x=s.flow.nodes.find(item=>item.id===n.id);
    if(!x||x.kind!==n.kind){errors.push('请恢复「'+n.label+'」节点');continue}
    if(n.kind==='end')continue;
    const a=x.actions||{};
    if(a.transfer||a.terminate||a.back&&a.back!==n.actions.back||n.kind==='stage'&&a.save!==false||
      !x.fixedRows?.includes('dispatchItems')||locked.some(f=>n.permissions[f.id]!==x.permissions?.[f.id]))
      errors.push('请恢复「'+n.label+'」发货字段权限、明细限制和办理操作');
    if(n.id==='drive'&&!eq(x.assign,n.assign))errors.push('出车确认必须派给指定驾驶员');
  }
  if(base.flow.nodes.length!==s.flow.nodes.length||base.flow.edges.length!==s.flow.edges.length||
    !base.flow.edges.every(e=>s.flow.edges.some(x=>!x.disabled&&e.from===x.from&&e.to===x.to&&eq(x.when,e.when))))
    errors.push('请保留 C1 各分支连线、条件及抄送，避免跳过审批或重复扣库');
  return errors;
}
