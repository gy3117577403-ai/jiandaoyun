import {stagePath,stages,joining,reworkOptions,stageInputs} from '../shared/workshop.js';
import {businessTime} from '../shared/participants.js';
import {productGroup} from '../shared/production.js';
import {recordContent} from './record-content.mjs';
import {fail} from './store.mjs';
import {groupBatches} from './production-state.mjs';

const json=JSON.stringify;
function validatePictures(db,pictures){
  if(!Array.isArray(pictures)||pictures.length<1||pictures.length>10||new Set(pictures.map(p=>p.id)).size!==pictures.length)
    fail(422,'请上传 1–10 张不同的喷塑单图片');
  const header=db.prepare('SELECT substr(COALESCE(content,(SELECT bytes FROM file_parts WHERE file=files.id AND part=0)),1,16) head FROM files WHERE id=?');
  for(const p of pictures){
    const bytes=Buffer.from(header.get(p.id)?.head||[]);
    const mark=bytes.toString('hex'),name=p.name.toLowerCase();
    const valid=(/\.jpe?g$/.test(name)&&mark.startsWith('ffd8ff'))||
      (name.endsWith('.png')&&mark.startsWith('89504e470d0a1a0a'))||
      (name.endsWith('.gif')&&/^GIF8[79]a/.test(bytes.toString('ascii')))||
      (name.endsWith('.webp')&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')||
      (name.endsWith('.bmp')&&mark.startsWith('424d'));
    if(!valid||p.size<=16||p.size>20*1048576)fail(422,'喷塑单须为有效的 JPG、PNG、WebP、GIF 或 BMP 图片，单张不超过 20 MB');
  }
}

export function prepareStage(db,args){
  const {schema,row,body,user,stamp,node,previous,permissionNode}=args;
  const id=node.id,action=body.action;
  if(!previous._workshop||!stagePath(previous.jobType).includes(id)||previous[id+'At']||
     !db.prepare('SELECT 1 FROM production_batches WHERE doc=? AND number=? AND quantity=?').get(row.id,previous.planNo,previous.quantity))
    fail(409,'本批次与待办工序不一致，请重新打开生产计划');
  if(!stageInputs(id).every(k=>permissionNode.permissions[k]==='edit'))fail(403,'缺少本工序的必填字段编辑权限');
  const data=recordContent(db,args);
  if(id==='spray'&&(action==='submit'||data.sprayPictures?.length))validatePictures(db,data.sprayPictures);
  if(action==='back'){
    if(!reworkOptions(schema,id,previous).includes(body.target))fail(422,'只能退回本批已完成且允许返工的工序');
    const reason=typeof body.workshopReason==='string'?body.workshopReason.trim():'';
    if(!reason||reason.length>500)fail(422,'请填写返工原因，最多 500 字');
    const rework={from:id,target:body.target,actor:user.id,at:businessTime(stamp),reason};
    data._workshop={rework};
    // Only the chosen path is invalidated. A returned weld bend must be welded again.
    for(const key of [id,body.target,...(body.target==='weldBend'?['weld']:[])]){
      data[key+'Done']='';data[key+'At']='';data[key+'Qty']='0';
    }
    if(id==='spray')data.sprayArrivalAt='';
    return {data,rework,progress:true};
  }
  if(action==='save')return {data};
  if(data[id+'Done']!=='yes')fail(422,'请由本工序负责人确认已完成');
  if(id==='spray'&&!joining.filter(k=>stagePath(data.jobType).includes(k)).every(k=>data[k+'At']))
    fail(409,'上游工序尚未全部完成');
  const at=businessTime(stamp);
  data[id+'At']=at;data[id+'Qty']=previous.quantity;
  if(id==='spray')data.sprayArrivalAt=at;
  if(id==='pack'){
    if(!stagePath(data.jobType).every(k=>data[k+'At']&&data[k+'Qty']===data.quantity))
      fail(409,'本批还有未完成的工序，无法登记包装完工');
    data.finishedQty=data.quantity;
  }
  if(data._workshop.rework?.from===id)data._workshop={};
  return {data,progress:true};
}

// SQLite serializes writers. The second branch sees the first one's committed
// stamp even when its own form was opened before the other task was submitted.
export function workshopTargets(id,data,targets){
  if(!joining.includes(id)||data.jobType!=='both')return targets;
  return joining.every(k=>!!data[k+'At'])?targets:[];
}

export function writeWorkshop(db,args,data){
  const {record,stamp,user,node,body}=args;
  const batch=db.prepare('SELECT * FROM production_batches WHERE doc=?').get(record);
  const h=db.prepare("SELECT * FROM order_headers WHERE id=? AND status='active'").get(batch.header);
  if(!h||batch.group_key!==data._production.key||h.source!==data._production.source)
    fail(409,'来源订单与本生产批次不一致，未写入工序进度');
  const source=db.prepare('SELECT * FROM records WHERE id=?').get(h.source);
  const rows=db.prepare('SELECT l.* FROM production_lines p JOIN order_lines l ON l.id=p.line WHERE p.doc=?').all(record);
  if(!source||!rows.length||rows.some(l=>!l.active||l.header!==h.id||productGroup(JSON.parse(l.data).j)!==batch.group_key))
    fail(409,'生产批次的产品范围有变，请核对订单明细');
  if(data._production.codes){
    const codes=db.prepare('SELECT code FROM internal_units WHERE batch=? AND line=?').all(record,rows[0].id);
    if(rows.length!==1||codes.length!==Number(data.quantity)||codes.some(c=>!data._production.codes.includes(c.code)))
      fail(409,'内部生产批次与柜码不符，未写入车间进度');
  }
  const action=body.action==='back'?'workshopBack':'workshopSubmit';
  const label=stages[node.id].label+(body.action==='back'?'退回'+stages[body.target].label:'完成');
  try{
    const group=groupBatches(db,h.id).get(batch.group_key);
    const {workshop}=group;
    if(!workshop||(group.dispatched||group.scheduled).lt(workshop.finished))fail(409,'生产进度数量不一致');
    const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
      VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`).run(source.id,h.contract_no,source.rev,h.rule_ver,user.id,stamp,action,rows.length,
        data.planNo+' · '+label+' · 同组已包装 '+workshop.finished+' '+data.unit+' · 更新 '+rows.length+' 行').lastInsertRowid;
    const update=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND rev=? AND active=1');
    const audit=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
    for(const l of rows){
      const before=JSON.parse(l.data),after={...before,j:{...before.j,...workshop.times},workshop};
      if(!update.run(json(after),stamp,l.id,l.rev).changes)fail(409,'订单行已变更，请重新核对');
      audit.run(run,l.id,action,l.data,json({...after,planNo:data.planNo,stage:node.id}));
    }
    if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND rev=? AND status='active'").run(stamp,h.id,h.rev).changes)
      fail(409,'订单进度已变更，请刷新后办理');
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('工序回写失败，待办、完成数量及订单进度均已回滚'),{
      status:503,orderFailure:{row:source,user,stamp,action,ruleVersion:h.rule_ver}});
  }
}
