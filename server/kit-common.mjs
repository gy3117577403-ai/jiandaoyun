import {assignmentUsers,businessTime} from '../shared/participants.js';
import {principal} from './accounts.mjs';
import {fail,recordContext} from './store.mjs';

export function requireFields(node,actual,locked=[]) {
  const fields=Object.entries(node.permissions);
  if(fields.some(([k,p])=>p==='edit'&&!locked.includes(k)&&actual.permissions[k]!=='edit')||
    fields.some(([k,p])=>['codes','number','quantity'].includes(k)&&p!=='hide'&&!['edit','read'].includes(actual.permissions[k])))
    fail(403,'缺少成套流程所需字段权限，请核对发布范围');
}
export function checkCrew(db,args,entered){
  if(!entered.length)return;
  const row=db.prepare('SELECT * FROM records WHERE id=?').get(args.record);
  for(const task of entered){
    const node=args.schema.flow.nodes.find(n=>n.id===task.node);
    const eligible=assignmentUsers(task.assigned,args.user.directory).some(id=>{
      const u=principal(db,id),ctx=recordContext(row,args.schema,u,{db,taskId:task.id});
      if(!ctx?.canAct||!ctx.metadata('sysTask')||!ctx.metadata('sysPhase'))return false;
      const locked=task.returned&&node.id==='start'&&args.form==='a2-assembly'?['supplier','contractNumberAction','contractNo']:[];
      try{requireFields(node,ctx.node,locked);return true}catch(e){if(e.status!==403)throw e;return false}
    });
    if(!eligible)fail(422,'「'+node.label+'」没有在岗且具备办理权限的成员，请先补齐岗位');
  }
}

export function checkTime(value,label){
  const text=String(value||''),date=new Date(text.slice(0,10)+'T00:00:00Z');
  if(!/^\d{4}-\d\d-\d\d(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?)?$/.test(text)||
    !Number.isFinite(+date)||date.toISOString().slice(0,10)!==text.slice(0,10))fail(422,label+'无效');
}
export function allocateNumber(db,record,prefix,period){
  const issued=db.prepare('SELECT number,period FROM kit_numbers WHERE doc=? ORDER BY rowid DESC LIMIT 1').get(record);
  if(issued?.period===period)return issued.number;
  const seq=db.prepare('SELECT COALESCE(MAX(seq),0)+1 n FROM kit_numbers WHERE prefix=? AND period=?').get(prefix,period).n;
  if(seq>999)fail(422,'本期成套单号已用尽，请核对编号范围');
  const number=prefix+period+String(seq).padStart(3,'0');
  db.prepare('INSERT INTO kit_numbers(number,doc,prefix,period,seq) VALUES(?,?,?,?,?)').run(number,record,prefix,period,seq);
  return number;
}
export const dayOf=stamp=>businessTime(stamp).slice(2,10).replaceAll('-','');
