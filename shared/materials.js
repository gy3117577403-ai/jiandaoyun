// A1 V26: never repurpose the original empty-value route to the printing step.
export const materialDefaults=()=>({directPurchase:true,branchReturn:true,progress:true});
export const materialNodes=['materials','powder','purchasePrint','purchase'];
export const purchasePaperNodes=['materials','purchasePrint','purchase'];
export const materialLabels={
  waiting:'待申报',reported:'已申报',rework:'退回补正',none:'无需办理',pending:'待采购确认',print:'待打印',
  stored:'合格入库',skip:'不采购',registered:'仅申报',powderPending:'待确认到货',
  factory:'厂购到货',self:'自购到货',unconfirmed:'已办理，未确认到货',
};
export const branchName=branch=>branch==='powder'?'非标塑粉':'提前采购';
const directId='materialsToPurchase';
export function configureMaterials(s,rule=materialDefaults()){
  const schema=structuredClone(s);
  const field=id=>schema.fields.find(f=>f.id===id);
  if(!schema.materialRule){
    Object.assign(field('powderDetails'),{type:'text',span:1});
    const table=field('earlyMaterials');
    table.help='钣金：批量机柜的定制板材、特殊板材（非常备库存）、加工件或特殊五金件等。';
    table.columns.find(c=>c.id==='materialFiles').maxFiles=10;
    const qty=table.columns.find(c=>c.id==='materialQty');
    delete qty.min;
    qty.freePrecision=true;
    for(const k of ['purchaseRequestedAt','materialsDue'])field(k).dateOnly=true;
    field('notPurchasedReason').help='当仓库有大量库存，或仓库负责人与技术协商用呆滞库存替代等原因决定不采购时填写本项内容。';
  }
  schema.materialRule={...rule};
  const {flow}=schema;
  flow.edges=flow.edges.filter(e=>e.id!==directId);
  if(rule.directPurchase)flow.edges.push({id:directId,from:'materials',to:'purchase',
    when:{field:'earlyPurchase',op:'eq',value:'yes'},note:'本站扩展 · 提前采购为是，独立送采购确认，跳过打印节点'});
  for(const n of flow.nodes.filter(n=>['powder','purchase'].includes(n.id))){
    if(rule.branchReturn)n.actions.back=['materials'];
    else delete n.actions.back;
  }
  return schema;
}
export function checkMaterials(s,id){
  const r=s.materialRule;
  if(r===undefined)return [];
  if(!r||id!=='a1-contract'||!s.flow.enabled||!s.flow.parallel||s.source?.flowVersion!=='V26')
    return ['物料协同只适用于 A1 V26 并行流程'];
  const errors=[];
  if(Object.keys(materialDefaults()).some(k=>typeof r[k]!=='boolean'))errors.push('请核对物料协同的三个开关');
  if(r.progress&&(!s.orderSync?.enabled||s.orderSync.event!=='changes'))errors.push('物料进度需要启用订单同步并选择修改数据或流程变更');
  const fields=[...s.fields,...(s.fields.find(f=>f.id==='earlyMaterials')?.columns||[])];
  const types={nonstandard:'radio',powderDetails:'text',earlyPurchase:'radio',earlyMaterials:'table',materialName:'text',
    materialSpec:'text',materialQty:'number',materialUnit:'text',materialNotes:'memo',materialFiles:'file',materialsDue:'date',
    purchaseRequestedAt:'date',powderArrived:'radio',materialInStock:'radio',notPurchasedReason:'memo'};
  if(Object.entries(types).some(([k,t])=>!fields.some(f=>f.id===k&&f.type===t)))errors.push('请恢复 A1 物料申购字段及类型');
  const active=s.flow.edges.filter(e=>!e.disabled);
  const matches=(to,field,op,value,extra=0)=>{
    const edges=active.filter(e=>e.to===to&&e.from==='materials');
    const when=edges[0]?.when;
    return edges.length===1&&active.filter(e=>e.to===to).length===1+extra&&
      when?.field===field&&when.op===op&&when.value===value&&!when.conditions;
  };
  if(!matches('purchasePrint','earlyPurchase','empty',undefined))errors.push('请保留 V26 原条件，只有提前采购为空才进入采购单打印');
  if(!matches('powder','nonstandard','eq','yes'))errors.push('非标喷塑为是时应流转到非标塑粉预订确认');
  const print=active.filter(e=>e.from==='purchasePrint');
  if(print.length!==1||print[0].to!=='purchase'||print[0].when)errors.push('采购单打印后应直接流转到采购确认');
  if(r.directPurchase?!matches('purchase','earlyPurchase','eq','yes',1):
    active.some(e=>e.to==='purchase'&&e.from!=='purchasePrint'))errors.push('请通过物料协同设置独立采购确认分支');
  if(!active.some(e=>e.from==='materials'&&e.to==='end'))errors.push('请保留物料计划申报的结束出口');
  for(const id of materialNodes){
    const n=s.flow.nodes.find(x=>x.id===id);
    if(!n||n.kind!=='stage'){errors.push('请恢复物料申购办理节点');continue;}
    if(['powder','purchase'].includes(id)){
      const b=n.actions?.back;
      if(r.branchReturn?!(Array.isArray(b)&&b.length===1&&b[0]==='materials'):!!b)
        errors.push('请通过物料协同设置「'+n.label+'」的分支退回');
    }
  }
  return errors;
}

// A correction is still handled by the existing materials node. Its writable set
// is restricted to the returning lane, even if both lanes are sent back together.
export function correctionNode(node,edit,body){
  if(!edit||node?.id!=='materials')return node;
  const powder=edit.branch==='powder';
  const own=new Set(powder?['nonstandard','powderDetails']:
    ['earlyPurchase','earlyMaterials','materialName','materialSpec','materialQty','materialUnit','materialNotes','materialFiles']);
  if((powder?body._supply?.purchase:body._supply?.powder)==='none'&&Object.keys(body._materialEdits||{}).length===1)
    own.add('materialsDue');
  const permissions={...node.permissions};
  for(const k in permissions)if(permissions[k]==='edit'&&!own.has(k))permissions[k]='read';
  return {...node,label:branchName(edit.branch)+'补正',permissions,materialBranch:edit.branch};
}
export function procurementPrint(doc,values,people){
  if(!doc?.canAct||doc.form!=='a1-contract'||!doc.schema.materialRule||
    !doc.permissionNode?.actions?.print||!purchasePaperNodes.includes(doc.node))return null;
  const p=doc.permissionNode.permissions;
  const show=k=>p[k]&&p[k]!=='hide';
  const get=(k,row=values)=>show(k)?row[k]??'':'';
  const rows=get('earlyPurchase')==='yes'&&show('earlyMaterials')?values.earlyMaterials||[]:[];
  return {buyer:get('buyer')&&values._labels?.buyer||'',number:get('contractNo'),
    applicant:people.find(x=>x.id===get('technicalOwner'))?.name||'',due:get('materialsDue').slice(0,10),
    date:get('purchaseRequestedAt').slice(0,10),rows:rows.map((line,i)=>
      [i+1,...['materialName','materialSpec','materialQty','materialUnit','materialNotes'].map(k=>get(k,line))])};
}
