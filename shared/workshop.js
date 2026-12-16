// The old production v1 ends at its first tasks. New definitions carry an
// explicit versioned workshop rule; existing records never infer it by date.
export const workshopRoles=['a1SheetBend','a1SheetWeld','a1Powder','a1SheetInspect'];
export const stages={
  installCut:{label:'安装件下料',role:'a1SheetCut',source:15,next:'installBend'},
  weldCut:{label:'焊接件下料',role:'a1SheetCut',source:3,next:'weldBend'},
  installBend:{label:'安装件折弯',role:'a1SheetBend',source:16,next:'spray',terms:true,drawings:true},
  weldBend:{label:'焊接件折弯',role:'a1SheetBend',source:4,next:'weld'},
  weld:{label:'焊接',role:'a1SheetWeld',source:5,next:'spray',drawings:true},
  spray:{label:'喷涂（半成品检验）',field:'半成品检验（送喷涂）',role:'a1Powder',source:17,next:'assembly',drawings:true},
  assembly:{label:'装配',role:'a1SheetInstall',source:6,next:'inspect',drawings:true,print:true},
  inspect:{label:'成品检验',role:'a1SheetInspect',source:7,next:'pack',drawings:true,terms:true,print:true},
  pack:{label:'成品包装',field:'包装',role:'a1SheetInstall',source:8,next:'handoff',drawings:true,terms:true}
};
export const stageIds=Object.keys(stages);
export const stagePath=type=>type==='external'?['assembly','inspect','pack']:
  stageIds.filter(id=>type==='both'||!id.startsWith('weld'));
export const joining=['installBend','weld'];
export function reworkOptions(schema,node,v){
  const w=schema.production?.workshop;
  const options=node==='spray'&&w?.semiReturn?['installBend','weldBend','weld']:
    node==='inspect'&&w?.finalReturn?['assembly']:[];
  return options.filter(id=>stagePath(v.jobType).includes(id)&&v[id+'At']);
}
export const stageInputs=id=>id==='spray'?['sprayArea','sprayPictures','sprayDone']:[id+'Done'];
const positions={start:[70,20],planReview:[870,20],installCut:[145,342],weldCut:[795,255],
  installBend:[145,512],weldBend:[795,410],weld:[795,565],spray:[470,708],assembly:[470,861],
  inspect:[75,1020],pack:[470,1020],handoff:[865,1020]};

export function addWorkshop(s){
  if(s.production?.workshop)return s;
  if(!s.production||!s.tabs.some(t=>t.id==='prodTab1'))throw Error('请先恢复生产进度更新页签');
  const fields=s.fields.filter(f=>!stageIds.some(id=>[id+'Done',id+'At'].includes(f.id)));
  const extra=[];
  const add=(id,label,type,props={})=>extra.push({id,label,type,tab:'prodTab1',span:1,required:false,system:true,
    visibility:'read',...(type==='number'?{precision:8,freePrecision:true}:{}),...props});
  const input={system:false,visibility:'edit',required:true};
  for(const [id,step] of Object.entries(stages)){
    const name=step.field||step.label;
    if(id==='spray'){
      add('sprayArea','喷涂面积（平方米）','number',input);
      add('sprayPictures','喷塑单图片','file',{...input,span:2,maxFiles:10,maxMB:20,imagesOnly:true,
        help:'上传 1–10 张喷塑单图片，单张不超过 20 MB。'});
    }
    const existing=key=>s.fields.find(f=>f.id===key);
    add(id+'Done',name,'radio',{...input,options:[{id:'yes',label:'已完成'}],...existing(id+'Done')});
    add(id+'At',name+'完成时间','date',{...existing(id+'At')});
    add(id+'Qty',name+'数量','number',{tab:'prodTab2'});
    if(id==='spray')add('sprayArrivalAt','喷涂到货完成时间','date',{tab:'prodTab2',help:'按送喷涂确认时间同步计算，不作为实际入库凭证。'});
  }
  add('finishedQty','实际生产完成数量（下单数）','number',{tab:'prodTab2',help:'包装正式提交后才计入本批下单数量。'});
  const all=[...fields,...extra];
  const common=['planNo','number','buyerName','name','cabinet','spec','unit','quantity','due','remarks'];
  const find=id=>s.flow.nodes.find(n=>n.id===id);
  const nodes=['start','planReview',...stageIds,'handoff'].map(id=>{
    const [x,y]=positions[id],old=find(id),stage=stages[id];
    if(!stage){
      const permissions={...old.permissions};
      for(const f of extra)permissions[f.id]='hide';
      return {...old,permissions,x,y,...(id==='handoff'&&{label:'生产完成'})};
    }
    const readable=[...common,...(s.production.internal?['cabinetCode','orderType','assemblyNumber','code']:[]),...(id==='weldCut'?[]:[id+'At']),...(id==='spray'?['color']:[]),
      ...(stage.terms?['qualityTerms','noticeMemo']:[]),...(stage.drawings?['drawings','sourceDrawings']:[])];
    const editable=stageInputs(id);
    return {id,kind:'stage',label:stage.label,x,y,sourceId:String(stage.source),
      assign:old?.assign||{mode:'role',value:stage.role},
      actions:{save:true,print:!!stage.print},defaultPermission:'hide',
      permissions:Object.fromEntries(all.map(f=>[f.id,editable.includes(f.id)?'edit':readable.includes(f.id)?'read':'hide']))};
  });
  const edges=[...s.flow.edges.filter(e=>['start','planReview'].includes(e.from)),
    ...stageIds.map(id=>({id:'after_'+id,from:id,to:stages[id].next}))];
  return {...s,description:'下料、折弯、焊接、送喷涂、装配、成品检验与包装。包装提交后按本批下单数计完工。',
    fields:all,flow:{...s.flow,nodes,edges},production:{...s.production,workshop:{
      semiReturn:true,finalReturn:true,finishAt:'pack',joinAt:'spray'}}};
}
export function checkWorkshop(s,expected){
  const w=s.production.workshop,issues=[];
  if(typeof w?.semiReturn!=='boolean'||typeof w.finalReturn!=='boolean'||w.finishAt!=='pack'||w.joinAt!=='spray')
    issues.push('请恢复车间返工开关、送喷涂汇合和包装完工规则');
  const photo=s.fields.find(f=>f.id==='sprayPictures');
  if(!photo?.imagesOnly||photo.maxFiles!==10||photo.maxMB!==20)issues.push('喷塑单图片须保留 10 张、每张 20 MB 的限制');
  if(s.flow.nodes.length!==expected.flow.nodes.length)issues.push('车间执行须保留已核对的节点范围');
  for(const id of stageIds){
    const step=stages[id],n=s.flow.nodes.find(n=>n.id===id),edges=s.flow.edges.filter(e=>e.from===id&&!e.disabled);
    if(edges.length!==1||edges[0].to!==step.next||edges[0].when)
      issues.push('「'+step.label+'」须流向「'+(stages[step.next]?.label||'生产完成')+'」');
    if(!n)continue;
    if(n.actions?.print&&!step.print)issues.push('「'+step.label+'」未开放提交并打印');
    for(const key of stageInputs(id)){
      const f=s.fields.find(f=>f.id===key);
      if(f?.visibleWhen||f?.default||f?.type==='radio'&&f.options?.length!==1)issues.push('请保留「'+step.label+'」的手工确认与必填字段');
    }
  }
  return issues;
}
