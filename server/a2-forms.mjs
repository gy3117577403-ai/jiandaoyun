import {contractRegistration} from './a1-registration.mjs';
import {allFields} from '../shared/model.js';
import {A2,INTERNAL,C3,names,assemblyForms} from '../shared/assembly.js';

const role=value=>({mode:'role',value}),person=value=>({mode:'field',value});
const creator={mode:'creator'};
const yes=field=>({field,op:'eq',value:'yes'}),no=field=>({field,op:'eq',value:'no'});
const ack=(id,label,tab,choice='确认完成')=>({id,label,type:'radio',tab,span:2,required:true,options:[{id:'yes',label:choice}]});
const moment=(id,label,tab,field)=>({id,label,type:'date',tab,span:1,system:true,derive:{op:'timeOn',field}});
const signed=(id,label,tab,field)=>({id,label,type:'text',tab,span:1,system:true,derive:{op:'actorOn',field}});
const tab=(id,title)=>({id,title});
const technical=['component','sheetPrice','contractNo','registeredAt','buyer','supplier','description','salesManager','orderItems','job','internalCode',
  'purchaseNo','itemCode','productCode','itemName','cabinet','spec','color','packing','qty','netQty','qtyUnit','deliveryAt',
  'cabinetCodes','itemNotes','needsDrawing','urgency','noticeMemo','orderDrawings','qualityTerms','packingTerms'];
const technicalPlan=['technicalOwner','drawingDue','drawingNotes','designAssignedAt'];
const filingTabs=['quoteLink','parties','contract'];
const aux=['contractMonth','supplierCode','contractSequence','monthlyKey','lineIds','firstDelivery'];
const editable=f=>!f.system&&!f.derive&&!['serial','heading','formula'].includes(f.type)&&!['hide','read'].includes(f.visibility);
const keysIn=(s,tabs)=>allFields(s).filter(f=>tabs.includes(f.tab)).map(f=>f.id);

function flow(s){
  const nodes=[],edges=[];
  s.flow={enabled:true,parallel:true,nodes,edges,channels:{app:true}};
  function node(id,label,x,y,assign,read=[],edit=[],back=false){
    const kind=id==='start'?'start':id==='end'?'end':id.startsWith('cc')?'cc':'stage';
    const permissions=Object.fromEntries(allFields(s).map(f=>[f.id,edit.includes(f.id)?'edit':read.includes(f.id)?'read':'hide']));
    for(const f of s.fields)for(const c of f.columns||[]){
      if(permissions[f.id]==='hide')permissions[c.id]='hide';
      else if(permissions[f.id]==='read'&&permissions[c.id]==='edit')permissions[c.id]='read';
    }
    nodes.push({id,label,kind,x,y,assign:typeof assign==='string'?role(assign):assign,
      defaultPermission:'hide',permissions,actions:{save:id==='start'&&s.assembly.id===A2,...(back&&{back:'previous'})}});
  }
  function cc(id,label,x,y,...targets){
    node(id,label,x,y,{mode:'anyOf',targets:targets.map(t=>typeof t==='string'?role(t):t)},s.assembly.id===A2?technical:
      ['number','contractNo','customer','productCode','codes','quantity','itemName','spec','internalNo','due']);
  }
  function link(from,to,when){
    edges.push({id:'a2_'+from+'_'+to,from,to,...(when&&{when})});
  }
  return {node,link,cc};
}

function materialFields(s,contract){
  const list=s.fields.filter(f=>f.tab==='procurement' && (!contract||!['nonstandard','powderDetails','powderArrived','materialInStock','notPurchasedReason'].includes(f.id)));
  for(const f of list){
    if(f.id==='purchaseRequestedAt')Object.assign(f,{system:true});
    if(f.id==='earlyPurchase'&&contract)f.label='是否有物料提前采购';
    if(contract&&f.visibleWhen)f.visibleWhen={mode:'all',conditions:[{field:'earlyPurchase',value:'yes'}]};
    if(['powderArrived','powderDetails','earlyMaterials'].includes(f.id))f.required=true;
  }
  return list;
}
function contract(){
  const def=structuredClone(contractRegistration());
  const fields=def.fields.filter(f=>!['layoutAssignment','auxiliary','lineCopy','procurement'].includes(f.tab)&&!['layout','designNeeded'].includes(f.id)||aux.includes(f.id));
  const get=k=>fields.find(f=>f.id===k);
  get('hasQuote').label='是否有对应报价';
  get('contractNumberAction').required=true;
  get('proofed').options[0].label='内容已打印校对，所有信息无误';
  fields.splice(fields.indexOf(get('description'))+1,0,{id:'component',label:'元器件',type:'select',tab:'contract',span:1,
    options:[{id:'sales',label:'京能销售'},{id:'agent',label:'自动化代销'}],
    help:'普通成套柜请留空。元器件订单不派内部下单、成套设计或钣金转序。'});
  get('contractMonth').label='3.合同登记yyMM';
  get('supplierCode').label='供方公司合同编码代码';
  get('technicalOwner').memberRole='kitEngineer';
  get('technicalOwner').label='成套技术负责人';
  for(const k of ['noticeConfirmed','erpRegistered'])get(k).required=true;
  const columns=get('orderItems').columns;
  const code=columns.find(c=>c.id==='productCode');
  code.derive.defaultPrefix='CT.';
  columns.splice(columns.findIndex(c=>c.id==='price')+1,0,{id:'sheetPrice',type:'money',tab:'contract',span:1,
    label:'钣金柜体单价（元）',required:true,precision:2,min:0});
  get('orderItems').copyColumns.push('sheetPrice');
  columns.find(c=>c.id==='canceledQty').visibility='read';
  columns.find(c=>c.id==='lineJoinKey').label='成套合同编号+名称+柜型+规格型号';
  columns.splice(columns.indexOf(code)+1,0,{id:'cabinetCodes',type:'text',label:'柜子编码',tab:'contract',span:1,
    help:'多个编码以逗号或空格分隔。留空按产品编码逐台生成。'});
  for(const k of ['qty','canceledQty'])Object.assign(columns.find(c=>c.id===k),{precision:0,freePrecision:true});
  fields.push(...materialFields(def,true),
    ack('managementApproval','总经理审批','contractReview','确认审批通过'),
    ack('requested','所有物料采购计划是否完成','procurement','已完成'),
    moment('requestedAt','确认时间-采购完成','procurement','requested'),
    ack('bought','采购确认','procurement','提前采购已完成'),
    moment('boughtAt','确认时间-采购','procurement','bought'),
    ack('internalConfirmed','内部钣金下单确认','assemblyWork','已完成'),
    signed('internalBy','内部钣金下单确认人','assemblyWork','internalConfirmed'),
    moment('internalAt','内部下单完成时间','assemblyWork','internalConfirmed'),
    ack('designConfirmed','成套设计确认','assemblyWork','已完成'),
    {id:'designFiles',type:'file',label:'成套设计文件',tab:'assemblyWork',span:2,maxFiles:10,maxMB:100},
    signed('designedBy','成套设计确认人','assemblyWork','designConfirmed'),
    moment('designedAt','成套设计完成时间','assemblyWork','designConfirmed'));
  const s={title:names[A2],description:'成套合同按供方和登记月份取号。评审通过后逐行建账，一柜一套，分批下达内部钣金订单。',
    source:{form:names[A2],flowVersion:'V28'},assembly:{id:A2,enabled:true},catalog:false,fields,
    tabs:def.tabs.filter(t=>!['lineCopy','layoutAssignment'].includes(t.id)).map(t=>t.id==='auxiliary'?tab('assemblyWork','3.1成套技术管理'):t.id==='finance'?tab('finance','4.合同登记（财务）'):t).concat(tab('auxiliary','编号及辅助'))};
  const {node,cc,link}=flow(s);
  const filing=allFields(s).filter(f=>filingTabs.includes(f.tab)&&f.visibility!=='hide'||['orderDrawings','contractScan','noticeMemo'].includes(f.id));
  const read=filing.map(f=>f.id),edit=filing.filter(editable).map(f=>f.id);
  const material=keysIn(s,['procurement']).filter(k=>!['bought','boughtAt','requested','requestedAt','purchaseRequestedAt'].includes(k));
  const detail=[...technical,...technicalPlan];
  node('start','合同登记',460,20,{mode:'any'},read,[...edit,'contractNo']);
  node('proof','合同校对修改',460,165,creator,[...read,'proofedAt'],[...edit.filter(k=>!['contractNumberAction','supplier'].includes(k)),'proofed'],true);
  node('review','合同评审',460,310,'a1Review',[...read,'proofed','proofedAt'],['contractAgreed','urgency'],true);
  node('generalManager','总经理审批（限已离职提交人）',60,495,'manager',[...read,'contractAgreed'],['managementApproval']);
  node('notice','合同通知',60,660,creator,[...read,'noticeAt'],['noticeConfirmed','noticeMemo','orderDrawings','contractScan']);
  node('financeRegister','财务登记合同',60,825,'a1Finance',read.filter(k=>!['quoteRef','hasQuote'].includes(k)),['erpRegistered']);
  node('assign','设计任务分配（技术经理）',610,495,'kitManager',detail,['component','technicalOwner','drawingDue','drawingNotes']);
  node('internalDone','内部钣金下单完成确认',665,700,person('technicalOwner'),[...detail,'internalBy','internalAt'],['internalConfirmed']);
  node('designed','成套设计完成确认',1030,700,person('technicalOwner'),[...detail,'designedBy','designedAt'],['designConfirmed','designFiles']);
  node('materials','物料计划提前申报',345,700,person('technicalOwner'),detail,material);
  node('materialDone','物料申购完成确认',550,940,person('technicalOwner'),[...detail,...material,'purchaseRequestedAt','requestedAt'],['requested']);
  node('purchase','采购确认',235,940,'kitBuyer',['contractNo','technicalOwner',...material,'purchaseRequestedAt','boughtAt'],['bought']);
  s.flow.nodes.find(n=>n.id==='purchase').cc=[person('technicalOwner')];
  cc('ccPmc','抄送 PMC',850,20,'a1Pmc');cc('ccManager','抄送总经理',850,170,'manager');
  cc('ccFinance','抄送财务',850,320,'a1Finance');cc('ccSheet','抄送钣金技术部',1050,495,'a1DesignLead');
  node('end','流程结束',610,1245,creator);
  link('start','proof');link('proof','review',{field:'proofed',op:'eq',value:'checked'});
  link('review','generalManager',{field:'sysCreator',op:'eq',value:'kitPastOrigin'});link('generalManager','notice');
  link('notice','financeRegister');link('financeRegister','end');link('review','assign');
  for(const id of ['ccPmc','ccManager','ccFinance'])link('review',id);
  for(const id of ['internalDone','designed','ccSheet'])link('assign',id,{field:'component',op:'empty'});
  link('assign','materials');
  link('internalDone','end');link('designed','end');link('materials','materialDone');
  link('materials','purchase',yes('earlyPurchase'));link('materialDone','end');link('purchase','end');
  return s;
}

function linked(id){
  const internal=id===INTERNAL,fields=[],tabs=[tab('source',internal?'成套订单选择':'转序申请')];
  const add=(key,label,props={})=>fields.push({id:key,label,type:'text',span:1,tab:'source',...props});
  for(const [k,title] of Object.entries({number:internal?'内部单号':'转序单号',contractNo:'成套合同编号',customer:'需方',
    productCode:'成套产品编码',itemName:'产品名称',cabinet:'柜型',spec:'规格型号',quantity:'本批数量（套）',
    ...(!internal&&{internalNo:'钣金内部单号'})}))add(k,title,{system:true});
  add('applicant','申请人',{type:'member',system:true,initial:'actor'});
  add('applyAt',internal?'下单时间':'申请时间',{type:'date',initial:'now',system:true});
  if(internal)tabs.push(tab('parties','需方及供方信息'));
  tabs.push(tab('details',internal?'订单内容':'发货明细'));
  for(const f of fields){
    if(internal&&f.id==='customer')f.tab='parties';
    if(['itemName','productCode','cabinet','spec','quantity'].includes(f.id))f.tab='details';
  }
  if(internal)add('supplierName','供方',{system:true,tab:'parties'});
  add('businessOwner','商务负责人',{type:'member',system:true});
  add('description','成套订单简要描述',{system:true,span:2});
  for(const [k,label] of Object.entries({job:'工装编号/项目号',purchaseNo:'采购编号/订单号码',internalCode:'内部码',itemCode:'编码',unit:'单位',
    urgency:'常规/加急',color:'柜体颜色',drawing:'是否需要图纸设计',delivery:'合同交货时间',
    sourceQty:'订单数量',allocated:internal?'此前下单数量':'此前转序数量'}))
    add(k,label,{system:true,tab:'details'});
  if(internal)add('taxPrice','含税单价（元）',{system:true,type:'money',precision:2,tab:'details'});
  add('sheetPrice','钣金柜体单价（元）',{system:true,type:'money',precision:2,tab:'details'});
  add('sheetTotal','柜体小计（元）',{system:true,type:'money',precision:2,tab:'details'});
  add('amountWords','总金额（大写）',{system:true,span:2,tab:'details'});
  if(internal)add('orderDrawings','订货图纸',{type:'file',maxMB:500,span:2,tab:'details'});
  add('codes','本批柜子编码',{type:'memo',span:2,required:true,help:'按上方订单行选择柜子，一柜一套。'});
  add('due',internal?'要求完成日期':'要求到货时间',{type:'date',required:true});
  add('memo',internal?'执行注意事项':'发货要求',{type:'memo',span:2});
  const s={title:names[id],source:{form:names[id],flowVersion:internal?'V15':'V19'},description:internal?'从本人负责的成套订单行分批选柜，分配钣金技术员，完成物料确认。':
    '按已办结内部单分批送货。只有收货确认过的柜码才计入成套转收。',tabs,fields,catalog:false,assembly:{id,enabled:true}};
  const {node,link,cc}=flow(s),read=fields.map(f=>f.id);
  if(internal){
    tabs.push(tab('design','设计任务分配'),tab('procurement','物料及采购'));
    add('sheetDesign','是否需要图纸设计',{type:'radio',tab:'design',required:true,default:'yes',
      options:[{id:'yes',label:'需要'},{id:'no',label:'不需要'}]});
    add('drawingDue','图纸要求完成日期',{type:'date',tab:'design'});
    add('sheetOwner','指定技术负责人',{tab:'design',type:'member',memberRole:'tech',required:true});
    add('assignment','图纸设计注意事项',{tab:'design',type:'memo',span:2});
    fields.push(...materialFields(structuredClone(contractRegistration()),false));
    const detail=[...read.filter(k=>!['taxPrice','sheetPrice','sheetTotal','amountWords'].includes(k)),'sheetOwner','sheetDesign','drawingDue','assignment'];
    const material=keysIn(s,['procurement']).filter(k=>!['materialInStock','notPurchasedReason','powderArrived','purchaseRequestedAt'].includes(k));
    node('start','1.内部钣金订单登记',375,20,{mode:'any'},read,['codes','due','memo','orderDrawings']);
    node('assign','2.设计任务分配',375,180,'a1DesignLead',detail,['sheetOwner','sheetDesign','drawingDue','assignment'],true);
    node('materials','3.物料计划申报',375,340,person('sheetOwner'),detail,material,true);
    node('purchase','4.采购确认',60,535,'a1Procurement',[...detail,...material,'purchaseRequestedAt'],['materialInStock','notPurchasedReason']);
    node('powder','5.非标塑粉预订确认',705,535,'a1Powder',[...detail,'nonstandard','powderDetails','materialsDue'],['powderArrived']);
    cc('ccLead','抄送成套主管',755,180,'kitLead');
    node('end','流程结束',375,750,creator);
    link('start','assign');link('start','ccLead');link('assign','materials');
    link('materials','purchase',yes('earlyPurchase'));link('materials','powder',yes('nonstandard'));
    link('materials','end',{mode:'all',conditions:[no('earlyPurchase'),no('nonstandard')]});
    link('purchase','end');link('powder','end');
  }else{
    tabs.push(tab('handoff','送收货确认'));
    fields.push(ack('sent','送货确认','handoff','已发货'),moment('sentAt','送货时间','handoff','sent'),
      {...ack('received','收货确认','handoff'),options:[{id:'yes',label:'已送达'},{id:'wrong',label:'未收到或发错'}]},
      signed('receiverName','收货确认人','handoff','received'),
      {id:'deliveredAt',type:'date',tab:'handoff',span:1,label:'送达时间',required:true,visibleWhen:{mode:'all',conditions:[{field:'received',value:'yes'}]}},
      moment('receivedAt','收货确认时间','handoff','received'));
    add('sendNote','交接说明',{tab:'handoff',type:'memo',span:2});
    add('receiveNote','收货说明',{tab:'handoff',type:'memo',span:2});
    node('start','转序申请',235,20,{mode:'any'},read,['codes','due','memo']);
    node('send','送货确认',235,190,'kitCourier',[...read,'sentAt','receiveNote'],['sent','sendNote']);
    node('receive','收货确认',235,360,'a1ShipKit',[...read,'sent','sentAt','sendNote','receiverName','receivedAt'],['received','deliveredAt','receiveNote']);
    cc('ccSales','抄送商务负责人',640,115,'a1Review','kitLead',person('businessOwner'));
    cc('ccWorkshop','抄送发起人、成套车间',640,280,creator,'kitLead','kitClerk');
    cc('ccOffice','抄送文员和生产主管',640,455,'kitClerk','kitLead','a1SheetClerk');
    node('end','流程结束',235,550,creator);
    link('start','send');link('receive','ccSales');link('send','receive');link('send','ccWorkshop');
    link('receive','end',yes('received'));link('receive','send',{field:'received',op:'eq',value:'wrong'});link('receive','ccOffice');
  }
  return s;
}

export function assemblyDefinition(id){return id===A2?contract():linked(id)}

// Keep the business invariants enforced when publishing edited designs. Layout,
// labels, extra fields, recipients and role assignments can still be configured.
export function checkAssemblyPublication(s,id){
  if(!assemblyForms.includes(id))return s.assembly?['成套合同规则仅限指定业务表单']:[];
  const errors=[],base=assemblyDefinition(id),same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
  if(s.assembly?.id!==id||typeof s.assembly.enabled!=='boolean'||s.writeback?.enabled||s.flow.withdraw==='start'||
    !s.flow.parallel||!s.flow.enabled)errors.push('成套联动需要并行流程，禁止撤回和报价回写');
  const fields=new Map(allFields(s).map(f=>[f.id,f]));
  for(const f of allFields(base)){
    const v=fields.get(f.id);
    if(!v||['type','derive','serial','rule','system','memberRole','required','visibleWhen','options','initial','precision','enabledWhen'].some(k=>!same(f[k],v[k])))
      errors.push('请保留成套关联字段及计算规则：'+f.label);
  }
  for(const n of base.flow.nodes){
    const v=s.flow.nodes.find(x=>x.id===n.id);
    if(!v||v.kind!==n.kind||!same(n.actions.back,v.actions?.back)||v.actions?.transfer||v.actions?.terminate||
      (['field','creator'].includes(n.assign.mode)&&!same(n.assign,v.assign))||
      Object.keys(n.permissions).some(k=>n.permissions[k]!==v.permissions?.[k]&&[n.permissions[k],v.permissions?.[k]].includes('edit')))
      errors.push('请保留成套节点、办理字段及回退范围：'+n.label);
  }
  if(base.flow.nodes.length!==s.flow.nodes.length||base.flow.edges.length!==s.flow.edges.length||
    base.flow.edges.some(e=>!s.flow.edges.some(x=>!x.disabled&&x.from===e.from&&x.to===e.to&&same(e.when,x.when))))
    errors.push('请保留成套评审、收货及派工的流程连线和分支条件');
  return errors;
}
