import {addWorkshop,checkWorkshop} from './workshop.js';
import {parallelTransitions} from './model.js';

export const PRODUCTION='sheet-production';
export const starterRoles=['a1Plan','a1ShopLead','a1SheetDirector','a1SheetClerk'];
export const jobTypes={install:'安装件',both:'安装件+焊接件',external:'外购件或借用件'};
export const firstSteps={
  installCut:{title:'安装件下料',role:'a1SheetCut',source:'2.1'},
  weldCut:{title:'焊接件下料',role:'a1SheetCut',source:'2'},
  assembly:{title:'装配',role:'a1SheetInstall',source:'6'}
};
export const groupFields=['number','name','cabinet','spec'];
// Match the four values separately. Raw concatenation can collapse distinct names and models.
export const productGroup=j=>JSON.stringify(groupFields.map(k=>j[k]));
const choices=o=>Object.entries(o).map(([id,label])=>({id,label}));
const eq=(field,value)=>({field,op:'eq',value});
const all=(...conditions)=>({mode:'all',conditions});
export function productionSchema(internal=false){
  const tabs=['生产计划单','生产进度更新','辅助区域','设计说明','辅助区域2'].map((title,i)=>({id:'prodTab'+i,title}));
  const fields=[];
  const add=(id,label,type='text',props={},tab=0)=>{
    fields.push({id,label,type,tab:tabs[tab].id,span:1,required:false,visibility:'read',system:true,
      ...(type==='number'?{precision:8,freePrecision:true}:{}),...props});
  };
  const edit={visibility:'edit',system:false},wide={span:2},req={required:true};
  const file={...wide,maxFiles:10,maxMB:500};
  add('issueChoice','单号生成及刷新','radio',{...edit,default:'issue',options:choices({issue:'生成单号',refresh:'刷新单号'})});
  add('planNo','生产单号','serial',{...edit,...req,serial:{prefix:'BJJH',period:'day',digits:3,date:'planDay',sequence:'planSequence',trigger:'issueChoice',refreshValue:'refresh'}});
  for(const [id,label] of Object.entries({number:'钣金订单编号',buyerName:'需方',name:'名称',cabinet:'柜型',spec:'规格型号（W×D×H）',
    unit:'单位',job:'工装编号/项目号',purchaseNo:'采购编号/订单号码',internalCode:'内部码',itemCode:'编码',code:'产品编码',cabinetCode:'柜子编码',
    color:'柜体颜色',packing:'包装方式'}))add(id,label,'text',{required:['number','name','cabinet','spec','job','purchaseNo'].includes(id)});
  if(internal){
    add('orderType','钣金订单类型');
    add('assemblyNumber','成套合同编号');
    const codes=fields.find(f=>f.id==='cabinetCode');
    Object.assign(codes,{type:'memo',span:2,help:'内部单按上方已选柜码排产，选择后同步数量。'});
  }
  add('qualityTerms','质量要求、技术标准、供方对质量负责的条件和期限','memo',{...wide,...edit});
  add('noticeMemo','合同执行注意事项','memo',{...wide,...edit});
  add('available','还应下单生产数量','number',{help:'按同一订单、名称、柜型、规格汇总。显示本批提交前的余量。'});
  add('quantity','下单生产数量','number',{...edit,...req});
  add('plannedDelivery','计划交货时间','text',{...edit,help:'由合同交货时间带入，可调整本批计划。'});
  add('due','计划完工时间','date',{...edit,...req,dateOnly:true});
  add('jobType','生产类型','radio',{...wide,...edit,...req,options:choices(jobTypes)});
  add('remarks','生产注意事项','memo',{...edit,...wide});
  add('sourceDrawings','设计确认图纸','file',{...file,maxFiles:50});
  add('drawings','订货图纸','file',{...file,...edit});
  add('confirmPlan','下单确认','radio',{...edit,...req,options:choices({yes:'确认'})});
  for(const [id,step] of Object.entries(firstSteps)){
    add(id+'Done',step.title,'radio',{...edit,...req,options:choices({yes:'已完成'})},1);
    add(id+'At',step.title+'完成时间','date',{},1);
  }
  add('planDay','计划登记YYMMDD','text',{},2);
  add('planSequence','序号','number',{precision:0},2);
  add('entryKind','钣金下单方式','select',{default:'manual',options:choices({manual:'手动触发',background:'后台触发'})},2);
  add('affected','匹配产品编码','memo',wide,2);
  add('groupQty',internal?'同组可排产总量（含内部免设计）':'同组已设计订单量','number',{},2);
  add('scheduled','本批前已下单','number',{},2);
  add('submittedAt','生产下单时间','date',{},2);
  add('designNotes','设计说明','memo',wide,3);
  add('sourceKey','订单编号＋名称＋柜型＋规格型号','text',wide,4);
  add('externalCode','编码_外部订单','text',{},4);
  add('internalProduct','编码_内部订单','text',{},4);
  const common=['planNo','number','buyerName','name','cabinet','spec','unit','quantity','due','remarks'];
  const node=(id,label,kind,x,y,assign,read,write,sourceId)=>({
    id,label,kind,x,y,assign,sourceId,actions:{save:true,print:kind==='start'},
    defaultPermission:'hide',permissions:Object.fromEntries(fields.map(f=>[f.id,
      write.includes(f.id)?'edit':read.includes(f.id)?'read':'hide']))
  });
  const main=fields.filter(f=>!f.id.endsWith('Done')&&(!f.id.endsWith('At')||f.id==='submittedAt')).map(f=>f.id);
  const input=fields.filter(f=>!f.system&&f.tab==='prodTab0').map(f=>f.id);
  const nodes=[
    node('start','生产下单','start',20,30,{mode:'any'},main,input,0),
    node('planReview','生产下单 · 后台确认','stage',1070,30,{mode:'creator'},main,
      ['quantity','plannedDelivery','due','jobType','remarks','confirmPlan'],12),
    ...Object.entries(firstSteps).map(([id,v],i)=>node(id,v.title,'stage',205+i*340,342,
      {mode:'role',value:v.role},[...common,id+'At',...(id==='assembly'?['drawings','sourceDrawings']:[])],[id+'Done'],v.source)),
    node('handoff','首道任务结束','end',545,521,{mode:'creator'},[],[])
  ];
  const edges=[{id:'preplan',from:'start',to:'planReview',when:eq('entryKind','background')}];
  const rules={installCut:{field:'jobType',op:'in',value:['install','both']},weldCut:eq('jobType','both'),assembly:eq('jobType','external')};
  for(const [to,when] of Object.entries(rules)){
    edges.push({id:'manual_'+to,from:'start',to,when:all(eq('entryKind','manual'),when)},
      {id:'auto_'+to,from:'planReview',to,when},{id:'finish_'+to,from:to,to:'handoff'});
  }
  return {title:'钣金生产计划单',description:'按订单组合键分批下单，派发首道任务。首道完成后仍需后续生产及成品检验。',catalog:false,
    source:{form:'钣金生产计划单',flowVersion:'V9'},tabs,fields,flow:{enabled:true,parallel:true,nodes,edges,channels:{app:true}},
    production:{...(internal&&{internal:true}),enabled:true,match:'group',writeTime:'productionAt',allowBackground:true}};
}

export function checkProduction(s,id){
  if(id!==PRODUCTION)return s.production?['生产计划规则只能在钣金生产计划单上配置']:[];
  const rule=s.production;
  if(!s.flow?.enabled||!s.flow.parallel||rule?.match!=='group'||rule.writeTime!=='productionAt'||
     typeof rule.enabled!=='boolean'||typeof rule.allowBackground!=='boolean')return ['请保留生产计划的并行流程、同组扣量和下单时间回写规则'];
  const full=Object.hasOwn(rule,'workshop'),original=full?addWorkshop(productionSchema(rule.internal)):productionSchema();
  const issues=full?checkWorkshop(s,original):[];
  if(!full&&s.fields.some(f=>f.id==='finishedQty'))issues.push('不能移除在用的车间执行规则');
  for(const base of original.fields){
    const f=s.fields.find(x=>x.id===base.id);
    if(!f||f.type!==base.type||!!base.system!==!!f.system||base.required&&!f.required||
      base.options?.some(o=>!f.options?.some(v=>v.id===o.id))||f.derive||
      base.id==='planNo'&&JSON.stringify(f.serial)!==JSON.stringify(base.serial)||
      base.id==='quantity'&&(!f.freePrecision||f.roundTo!=null)||base.id==='drawings'&&!(f.maxFiles>0&&f.maxFiles<=10))
      issues.push('请恢复生产计划字段「'+base.label+'」的类型、选项或系统属性');
  }
  for(const base of original.flow.nodes){
    const n=s.flow.nodes.find(x=>x.id===base.id);
    if(!n||n.kind!==base.kind){issues.push('缺少节点「'+base.label+'」');continue;}
    if(base.kind==='end')continue;
    if(n.actions?.back||n.actions?.transfer||n.actions?.terminate||s.flow.withdraw==='start')issues.push('生产计划只允许在生产下单规则中启用检验返工，请关闭通用回退、撤回、转交或终止');
    for(const f of original.fields){
      const p=n.permissions?.[f.id]||n.defaultPermission;
      if((f.required||f.system||base.permissions[f.id]==='hide')&&p!==base.permissions[f.id])
        issues.push('请核对「'+base.label+'」的字段权限「'+f.label+'」');
    }
    if(base.id==='start'&&n.assign?.mode!=='any')issues.push('生产下单须在发布权限中设置发起岗位');
    if(base.id==='planReview'&&n.assign?.mode!=='creator')issues.push('后台确认应由流程发起人办理');
  }
  try{
    for(const [entryKind,jobType] of [['background',''],...Object.keys(jobTypes).map(t=>['manual',t])]){
      for(const from of entryKind==='manual'?['start','planReview']:['start']){
        const values={entryKind:from==='planReview'?'background':entryKind,jobType};
        const route=x=>parallelTransitions(x,from,values).map(n=>n.id).sort().join('/');
        if(route(s)!==route(original))throw Error();
      }
    }
    if(!full)for(const id of Object.keys(firstSteps)){
      const edges=s.flow.edges.filter(e=>e.from===id&&!e.disabled);
      if(edges.length!==1||edges[0].to!=='handoff'||edges[0].when)throw Error();
    }
  }catch{issues.push('请保留 V9 的三种生产类型与后台确认分流，核对首道任务去向');}
  return issues;
}
