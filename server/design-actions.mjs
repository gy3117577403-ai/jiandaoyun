import {DESIGN,designKey,samePart,selectedRows} from '../shared/design-confirm.js';
import {businessTime} from '../shared/participants.js';
import {fail,version,transaction,getRecord,recordContext} from './store.mjs';
import {recordContent} from './record-content.mjs';
import {designContext,listDesignOrders,lead} from './design-state.mjs';
import {reportOrderFailure} from './order-ledger.mjs';

const json=JSON.stringify;
const conflict=message=>fail(409,message);
const keys=['spec','combinedKey','name','cabinet','color','designer','designedAt'];
const stampOf=(user,stamp)=>({designer:user.id,designedAt:stamp});
const copyKeys=j=>Object.fromEntries(keys.map(k=>[k,j[k]]));
const snapshot=(l,data)=>({sourceRow:l.source_row,position:l.position,active:true,...data});

// Only the stable ledger ids and the designer's editable inputs come from the client.
export function prepareDesign(db,args){
  const {schema,user,body:req,previous,stamp,record}=args;
  const rule=schema.designSync;
  if(!rule?.enabled)fail(403,'当前设计确认版本未启用回写');
  if(!['submit','save'].includes(req.action))fail(403,'该操作不属于设计确认单');
  const ref=req.designRef,patch=req.values?.designLines;
  if(!ref?.source||typeof ref.source!=='string'||!Array.isArray(patch)||!patch.length||patch.length>500)
    fail(422,'请先选择订单和本次完成的产品');
  const ctx=designContext(db,user,ref.source,schema);
  if(!ctx)fail(403,'未分配给当前技术岗位，或合同评审和设计分配尚未生效');
  if(previous._design?.source&&ref.source!==previous._design.source)conflict('已保存的设计单不能更换合同');
  if(ctx.h.rev!==ref.rev)conflict('订单明细或进度已变化，请刷新选单后重新核对');
  const ids=patch.map(l=>l?._row);
  if(new Set(ids).size!==ids.length)fail(422,'同一产品不能重复确认');
  const generated=selectedRows(ctx.order,ids,previous.designLines);
  if(generated.designLines.length!==ids.length)conflict('所选产品不属于此单、已确认或不满足待设计条件');
  const initial={...previous,...generated,designer:user.id};
  const data=recordContent(db,{...args,previous:initial});
  if(data.designLines.length!==ids.length)fail(422,'明细选择与设计确认行数量不符');
  let changed=false;
  for(const [i,l] of data.designLines.entries()){
    if(typeof l.spec!=='string'||!l.spec.trim())fail(422,'第 '+(i+1)+' 行规格不能留空');
    l.spec=l.spec.trim();
    if(ctx.internal&&l.spec.length>180)fail(422,'内部柜体规格最多 180 字');
    if(req.action==='submit'&&rule.requireDrawing&&!l.drawings?.length)fail(422,'第 '+(i+1)+' 行缺少订货图纸');
    l.newKey=designKey(ctx.order.number,l);
    l.seq=String(i+1);
    if(l.newKey!==l.originalKey)changed=true;
  }
  data._design={source:ref.source,rev:ref.rev};
  data.brand=JSON.parse(ctx.rows[0].data).j.jingneng;
  data.designer=user.id;data.designerName=user.name;
  data.changed=changed?'已修改':'';
  data.completedAt=req.action==='submit'?businessTime(stamp):'';
  data.finishedDay=data.completedAt.slice(0,10);
  if(req.action==='submit'){
    const plan=planWrites(ctx,data,rule,user,stamp);
    if(plan.some(({line,next})=>next.spec!==JSON.parse(line.data).j.spec&&
      db.prepare("SELECT 1 FROM production_lines p JOIN records r ON r.id=p.doc WHERE p.line=? AND r.phase<>'stopped'").get(line.id)))
      conflict('同组已有生产计划，不能变更关联行规格');
    if(plan.length>ids.length&&req.designRef.ack!==true)
      fail(422,'本次还会联动未勾选的同规格行，请核对受影响的产品并确认');
    ctx.plan=plan;
    data._affected=plan.map(x=>x.line.id);
  }
  return {data,ctx,record};
}

function planWrites(ctx,data,rule,user,stamp){
  const byId=new Map(data.designLines.map(l=>[l._row,l])),groups=new Map(),destinations=new Map();
  for(const l of data.designLines){
    const old=groups.get(l.originalKey);
    if(rule.match==='group'&&old&&(old.spec!==l.spec||old.color!==l.color))
      fail(422,'同一原组合键不能提交不同的规格或颜色，请统一后再试');
    if(destinations.has(l.newKey)&&destinations.get(l.newKey)!==l.originalKey)
      conflict('本次会将两组产品合并为同一组合键，请先核对');
    destinations.set(l.newKey,l.originalKey);
    groups.set(l.originalKey,l);
  }
  const plan=[];
  for(const line of ctx.rows){
    const current=JSON.parse(line.data),j=current.j;
    const chosen=byId.get(line.id),target=chosen||(rule.match==='group'&&groups.get(j.combinedKey));
    if(!target)continue;
    const row=ctx.sourceRows.get(line.source_row);
    const picked=ctx.order.lines.find(l=>l.id===target._row);
    if(!row||Number(row.netQty)!==Number(j.qty)||row.productCode!==j.code||row.lineJoinKey!==j.combinedKey||j.number!==ctx.h.contract_no||
      !samePart(j,picked)||row.itemName!==j.name||row.spec!==j.spec||row._labels?.cabinet!==j.cabinet)
      conflict('合同与台账的编号、组合键或产品资料不一致，请管理员先核对');
    if(j.historyTag||j.designState!=='0'||row.needsDrawing!=='yes'||!(Number(j.qty)>0))
      conflict('同组合键包括免设计、历史或无有效数量的行，请主管核对，未执行部分回写');
    const primary=ctx.rows.find(x=>x.id===target._row);
    const color=JSON.parse(primary.data).j.color;
    if(j.color!==color||(row._labels?.color||'')!==color)
      conflict('同组合键下柜体颜色不一致，不能静默覆盖其他产品');
    if(ctx.order.lines.find(x=>x.id===line.id).state==='done'&&target.newKey!==j.combinedKey)
      conflict('同规格已有生效的确认，请先退回原确认单再改规格');
    if(target.newKey!==j.combinedKey&&ctx.rows.some(other=>{
      const old=JSON.parse(other.data).j;
      return old.combinedKey===target.newKey&&old.combinedKey!==j.combinedKey;
    }))conflict('新规格将与另一组已有产品合并，请先核对');
    plan.push({line,selected:!!chosen,next:{spec:target.spec,combinedKey:target.newKey,
      name:target.name,cabinet:target.cabinet,color,...stampOf(user,stamp)}});
  }
  if(plan.filter(p=>p.selected).length!==byId.size)conflict('未找到所有应回写的原行');
  return plan;
}

function applyPlan(db,ctx,doc,user,stamp,reason){
  const {a,body,h,plan}=ctx,rev=a.rev+1;
  const action=reason?'designBack':'designSubmit';
  const event={row:{...a,rev},user,stamp,action,ruleVersion:h.rule_ver};
  try{
    const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
      VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`).run(a.id,h.contract_no,rev,h.rule_ver,user.id,stamp,action,plan.length,
      (reason?'设计退回':'设计确认')+' · '+plan.filter(x=>x.selected).length+' 行，联动共 '+plan.length+' 行 · '+doc.id+' v'+doc.ver+' / 修订 '+doc.rev).lastInsertRowid;
    const change=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
    const log=(entity,prev,next)=>change.run(run,entity,action,json(prev),json(next));
    if(reason){
      db.prepare('UPDATE design_lines SET active=0 WHERE batch=?').run(ctx.batch.id);
      db.prepare('UPDATE design_batches SET return_run=? WHERE id=?').run(run,ctx.batch.id);
    }else{
      const batch=db.prepare('INSERT INTO design_batches(doc,rev,header,run,submitted,snapshot) VALUES(?,?,?,?,?,?)')
        .run(doc.id,doc.rev,h.id,run,stamp,doc.body).lastInsertRowid;
      const link=db.prepare('INSERT INTO design_lines(batch,line,selected,active) VALUES(?,?,?,1)');
      for(const step of plan)link.run(batch,step.line.id,Number(step.selected));
    }
    const oldFlag=body.drawingCompletion||'';
    const count=db.prepare('SELECT COUNT(*) n FROM design_batches WHERE header=? AND return_run IS NULL').get(h.id).n;
    body.drawingCompletion=count?'1':'';
    const update=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND rev=? AND active=1');
    let edited=false;
    for(const {line,next,selected} of plan){
      const before=JSON.parse(line.data),after={...before,j:{...before.j,...next}};
      const aLine=ctx.sourceRows.get(line.source_row);
      if(aLine.spec!==next.spec||aLine.lineJoinKey!==next.combinedKey)edited=true;
      aLine.spec=next.spec;aLine.lineJoinKey=next.combinedKey;
      if(ctx.internal)body.spec=next.spec;
      if(!update.run(json(after),stamp,line.id,line.rev).changes)conflict('订单行已变更');
      const prev=snapshot(line,before),current=snapshot(line,after);
      if(selected){prev.confirmed=!!reason;current.confirmed=!reason;}
      log(line.id,prev,current);
    }
    const history=JSON.parse(a.history);
    history.push({actor:user.id,at:stamp,action:reason?'设计退回':'设计确认',fromLabel:'钣金设计确认单',
      toLabel:'联动 '+plan.length+' 行',designDoc:doc.id});
    const fields=db.prepare('INSERT INTO flow_field_revisions VALUES(?,?,?) ON CONFLICT(record,field) DO UPDATE SET rev=excluded.rev');
    if(edited)fields.run(a.id,ctx.internal?'spec':'orderItems',rev);
    fields.run(a.id,'drawingCompletion',rev);
    if(!db.prepare('UPDATE records SET body=?,history=?,rev=?,updated=? WHERE id=? AND rev=?')
      .run(json(body),json(history),rev,stamp,a.id,a.rev).changes)conflict('来源合同已变更');
    if(!db.prepare('UPDATE order_headers SET source_rev=?,rev=rev+1,updated=? WHERE id=? AND rev=?')
      .run(rev,stamp,h.id,h.rev).changes)conflict('订单版本已变化');
    log(h.id,{drawingCompletion:oldFlag,sourceRev:a.rev},{drawingCompletion:body.drawingCompletion,sourceRev:rev});
    return run;
  }catch(e){
    if(e.status)throw e;
    const error=Object.assign(new Error('设计回写失败，本次操作已回滚。请排除故障后重试'),{status:503,orderFailure:event});
    throw error;
  }
}
export function commitDesign(db,prepared,user,stamp){
  const doc=getRecord(db,prepared.record);
  if(doc.phase==='stored')applyPlan(db,prepared.ctx,doc,user,stamp);
}

function returnDesign(db,doc,user,input,stamp){
  if(!lead(user))fail(403,'仅技术主管或管理员可退回设计确认');
  if(doc.form!==DESIGN)fail(404,'未找到设计确认单');
  const schema=version(db,DESIGN,doc.ver);
  const ctx=recordContext(doc,schema,user,{db});
  if(!ctx||!schema.designSync.allowReturn||ctx.node.permissions.designLines==='hide')fail(403,'没有设计退回权限或该版本未开启退回');
  if(doc.rev!==input.rev||doc.phase!=='stored')conflict('确认单已退回或已更新，请重新打开');
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!reason||reason.length>500)fail(422,'请填写 1 至 500 字退回原因');
  const data=JSON.parse(doc.body);
  const current=designContext(db,user,data._design.source,schema,true);
  if(!current)conflict('原订单暂不可用，请核对审批状态和权限');
  const batch=db.prepare('SELECT * FROM design_batches WHERE doc=? AND return_run IS NULL').get(doc.id);
  if(!batch||batch.header!==current.h.id||batch.rev!==doc.rev)conflict('未找到本次有效回写');
  if(db.prepare(`SELECT 1 FROM design_lines l JOIN design_lines newer ON l.line=newer.line
    WHERE l.batch=? AND newer.batch>l.batch AND newer.active=1`).get(batch.id))
    conflict('有后续设计确认使用了同组产品，请先核对并按倒序退回');
  const changes=db.prepare(`SELECT c.entity,c.previous,c.current,d.selected FROM order_changes c
    JOIN design_lines d ON d.line=c.entity WHERE c.run=? AND d.batch=?`).all(batch.run,batch.id);
  if(!changes.length||changes.length!==data._affected.length)conflict('原回写记录不完整，未执行退回');
  if(changes.some(c=>db.prepare("SELECT 1 FROM production_lines p JOIN records r ON r.id=p.doc WHERE p.line=? AND r.phase<>'stopped'").get(c.entity)))
    conflict('关联产品已有生产计划，不能直接退回设计确认');
  current.batch=batch;
  current.plan=changes.map(c=>{
    const line=current.rows.find(l=>l.id===c.entity);
    if(!line)conflict('原行已移除，未执行退回');
    const aLine=current.sourceRows.get(line.source_row),j=JSON.parse(line.data).j,after=JSON.parse(c.current);
    if(line.source_row!==after.sourceRow||j.code!==after.j.code||aLine?.lineJoinKey!==j.combinedKey||
      aLine.spec!==j.spec||aLine.productCode!==j.code||aLine.itemName!==j.name||
      aLine._labels?.cabinet!==j.cabinet||(aLine._labels?.color||'')!==j.color||keys.some(k=>j[k]!==after.j[k]))
      conflict('原产品的设计字段已经变更，不能覆盖后续修改');
    return {line,selected:!!c.selected,next:copyKeys(JSON.parse(c.previous).j)};
  });
  applyPlan(db,current,doc,user,stamp,reason);
  const history=JSON.parse(doc.history);
  history.push({actor:user.id,at:stamp,action:'手动回退',to:'start',toLabel:'设计确认',comment:reason});
  data._design.rev=current.h.rev+1;
  data.finishedDay='';data.completedAt='';
  const rev=doc.rev+1;
  db.prepare("UPDATE records SET phase='draft',rev=?,history=?,assigned=?,body=?,updated=? WHERE id=?")
    .run(rev,json(history),'user:'+doc.owner,json(data),stamp,doc.id);
  db.prepare(`INSERT OR IGNORE INTO notices(record,rev,node,actor,kind,label,due,channel,seen,task)
    VALUES(?,?,'start',?,'task',?,?, '站内',0,NULL)`).run(doc.id,rev,doc.owner,'设计退回 · '+current.h.contract_no,stamp);
  return {id:doc.id,rev,restored:changes.length};
}

export function registerDesign(app,db,clock){
  app.get('/api/design-orders',(req,res)=>{
    const versionNumber=Number(req.query.version||0);
    res.json(listDesignOrders(db,req.user,versionNumber));
  });
  app.get('/api/design-confirmations',(req,res)=>{
    const user=req.user;
    const result=[];
    for(const doc of db.prepare('SELECT * FROM records WHERE form=? ORDER BY updated DESC').iterate(DESIGN)){
      const schema=version(db,DESIGN,doc.ver),ctx=recordContext(doc,schema,user,{db});
      if(!ctx||ctx.node.permissions.number==='hide'||ctx.node.permissions.designLines==='hide')continue;
      const data=JSON.parse(doc.body),history=JSON.parse(doc.history);
      const back=history.findLast(e=>e.action==='手动回退');
      result.push({id:doc.id,rev:doc.rev,version:doc.ver,phase:doc.phase,
        returned:doc.phase==='draft'&&!!back,reason:ctx.metadata('sysHistory')&&doc.phase==='draft'?back?.comment:undefined,
        number:data.number,count:data.designLines.length,designer:ctx.node.permissions.designer!=='hide'?doc.owner:undefined,
        stamp:ctx.metadata('sysUpdated')?doc.updated:undefined,
        canReturn:doc.phase==='stored'&&lead(user)&&schema.designSync.allowReturn});
    }
    res.json(result);
  });
  app.post('/api/design-confirmations/:id/return',(req,res)=>{
    try{
      res.json(transaction(db,()=>returnDesign(db,getRecord(db,req.params.id),req.user,req.body,clock().toISOString())));
    }catch(e){reportOrderFailure(db,e);throw e;}
  });
}
