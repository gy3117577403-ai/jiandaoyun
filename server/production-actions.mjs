import {cutCodes} from '../shared/assembly.js';
import {dispatchUnits} from './internal-sheet.mjs';
import {stageInputs,stages} from '../shared/workshop.js';
import {prepareStage,writeWorkshop} from './workshop-actions.mjs';
import {PRODUCTION,firstSteps} from '../shared/production.js';
import {businessTime,assignmentUsers} from '../shared/participants.js';
import {fail,version,transaction} from './store.mjs';
import {recordContent} from './record-content.mjs';
import {productionMembers} from './production-setup.mjs';
import {enableExamples,principal} from './accounts.mjs';
import {grants,permitsField,permitsEdit} from './policy.mjs';
import {Exact,resolveProduction,productionSummary,listGroups} from './production-state.mjs';

const json=JSON.stringify;
const validDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;

export function prepareProduction(db,args){
  const {schema,user,body,previous,node,permissionNode,stamp,row}=args;
  const action=body.action;
  const workshopStage=schema.production.workshop&&node&&Object.hasOwn(stages,node.id);
  if(!['submit','save'].includes(action)&&!(workshopStage&&action==='back'))fail(403,'生产计划暂不允许撤销、转交或终止，请保留原始生产记录');
  const submit=action==='submit',at=businessTime(stamp);
  if(workshopStage)return prepareStage(db,args);
  if(Object.hasOwn(firstSteps,node.id)){
    if(!row||!db.prepare('SELECT 1 FROM production_batches WHERE doc=?').get(row.id))fail(409,'未找到生效生产批次');
    const data=recordContent(db,args);
    const field=node.id+'Done';
    if(submit){
      if(permissionNode.permissions[field]!=='edit'||data[field]!=='yes')fail(422,'请由本工序负责人确认已完成');
      data[node.id+'At']=at;
    }
    return {data};
  }
  if(!['start','planReview'].includes(node.id))fail(403,'当前节点不可下单');
  // Preparation creates an owner task. Only dispatch consumes the shared balance.
  const queue=body.prepareOnly===true;
  if(queue&&(!schema.production.allowBackground||row||!submit||Object.keys(body.values||{}).length||body.print))
    fail(403,'后台预派仅允许从启用的生产选单入口发起');
  if(node.id==='planReview'&&previous.entryKind!=='background')fail(409,'后台确认来源不匹配');
  const {g,preview,files}=resolveProduction(db,user,schema,body.productionRef,previous);
  const base={...previous,...preview.fields,sourceDrawings:files,entryKind:queue||node.id==='planReview'?'background':'manual'};
  if(row)for(const k of ['plannedDelivery','qualityTerms','noticeMemo'])base[k]=previous[k]??'';
  if(g.internal){
    if(!schema.production.workshop||permissionNode.permissions.cabinetCode!=='read')fail(403,'内部排产需启用完整车间流程及柜码权限');
    const selected=cutCodes(body.productionRef.codes??previous._production?.codes);
    if(new Set(selected).size!==selected.length||selected.some(c=>!preview.codes.includes(c)))
      fail(409,'所选柜码重复、已排产或不属于本内部订单');
    base.cabinetCode=selected.join('\n');
  }else if(body.productionRef.codes?.length)fail(422,'外部订单不使用内部柜码');
  const data=recordContent(db,{...args,previous:base,body:queue?{...body,action:'save'}:body});
  data._production={source:g.a.id,line:preview.line,stamp:preview.stamp,key:g.key};
  if(g.internal)data._production.codes=cutCodes(data.cabinetCode);
  if(queue||!submit)return {data};
  if(g.internal&&(!data._production.codes.length||!new Exact(data.quantity).eq(data._production.codes.length)))
    fail(422,'内部生产必须选择本批柜码，数量与所选柜码逐一对应');
  if(g.lines.length>1&&body.productionRef.ack!==true)fail(422,'请确认同规格全部匹配行的共用余量和时间回写范围');
  if(!['quantity','jobType','due','confirmPlan'].every(k=>permissionNode.permissions[k]==='edit'))fail(403,'缺少生产下单的必填字段权限');
  if(!validDay(data.due))fail(422,'请填写有效的计划完工日期');
  if(data.confirmPlan!=='yes'||!data.jobType)fail(422,'请确认生产类型和下单操作');
  if(!data.planNo||!data.job||!data.purchaseNo)fail(422,'缺少生产单号、项目号或采购编号，请检查订单资料');
  const quantity=new Exact(data.quantity);
  if(!quantity.isFinite()||quantity.lte(0)||quantity.gt(preview.fields.available))
    fail(422,'下单生产数量必须大于 0 且不得超过剩余 '+preview.fields.available+' '+data.unit);
  data.quantity=quantity.toFixed();data.submittedAt=at;
  if(schema.production.workshop){data._workshop={};data.finishedQty='0';}
  return {data,g};
}

export function commitProduction(db,{g,data,progress},args,tasks){
  const {record,user,stamp,schema}=args;
  for(const t of tasks){
    const fields=t.node==='planReview'?['confirmPlan','quantity','jobType','due']:stageInputs(t.node);
    const canReceive=assignmentUsers(t.assigned,user.directory).some(id=>{
      const u=principal(db,id),rel={related:true,assigned:true,own:id===user.id,all:true};
      const read=grants(u,PRODUCTION,schema,'read',rel),handle=grants(u,PRODUCTION,schema,'handle',rel);
      const file=t.node!=='spray'||permitsField(grants(u,PRODUCTION,schema,'file',rel),'sprayPictures',true);
      return file&&permitsField(read,'sysTask',true)&&fields.every(k=>permitsField(read,k,true)&&permitsEdit(handle,k));
    });
    if(!canReceive)fail(422,'「'+schema.flow.nodes.find(n=>n.id===t.node).label+'」缺少有办理权限的在岗人员，本次未流转');
  }
  if(progress)return writeWorkshop(db,args,data);
  if(!g)return;
  if(!tasks.length||tasks.some(t=>!firstSteps[t.node]))fail(422,'未匹配到有效的首道工序');
  const {a,h,key,lines}=g;
  try{
    const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
      VALUES(?,?,?,?,?,?,'productionSubmit','done',0,?,0,?)`).run(a.id,h.contract_no,a.rev,h.rule_ver,user.id,stamp,lines.length,
        data.planNo+' · 下单 '+data.quantity+' '+data.unit+' · 同组回写 '+lines.length+' 行 · '+record).lastInsertRowid;
    db.prepare('INSERT INTO production_batches VALUES(?,?,?,?,?,?,?)').run(record,data.planNo,h.id,key,data.quantity,data.submittedAt,run);
    if(g.internal)dispatchUnits(db,lines[0].row.id,record,data._production.codes);
    const link=db.prepare('INSERT INTO production_lines VALUES(?,?)');
    const update=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND rev=? AND active=1');
    const audit=db.prepare("INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,'productionSubmit',?,?)");
    for(const {row,data:before} of lines){
      const after={...before,j:{...before.j,productionAt:data.submittedAt}};
      const prev={...before,groupScheduled:data.scheduled};
      const next={...after,groupScheduled:g.scheduled.plus(data.quantity).toFixed(),planNo:data.planNo};
      link.run(record,row.id);
      if(!update.run(json(after),stamp,row.id,row.rev).changes)fail(409,'订单明细发生变化，请刷新后重试');
      audit.run(run,row.id,json(prev),json(next));
    }
    if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND rev=? AND status='active'").run(stamp,h.id,h.rev).changes)
      fail(409,'来源订单已变更，请重新选择');
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('生产计划写入失败，任务、批次、余量和时间均已回滚'),{
      status:503,orderFailure:{row:a,user,stamp,action:'productionSubmit',ruleVersion:h.rule_ver}});
  }
}

export function registerProduction(app,db,admin){
  app.get('/api/production',(req,res)=>res.json(productionSummary(db,req.user)));
  app.get('/api/production/groups',(req,res)=>res.json(listGroups(db,req.user,version(db,PRODUCTION,Number(req.query.version)))));
  app.post('/api/members/production-trial',admin,(req,res)=>{
    res.json({accounts:transaction(db,()=>enableExamples(db,productionMembers,{pristineOnly:true}))});
  });
}
