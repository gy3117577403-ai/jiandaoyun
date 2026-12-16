import {kitOverview} from './kit-state.mjs';
import {kitEvents} from '../shared/kit.js';
import {fail} from './store.mjs';

export function writeKitProgress(db,args,lines,{data,action}){
  const ids=[...new Set(lines)];
  if(!ids.length)fail(409,'没有可关联的转收来源行');
  const {stamp,user,schema}=args;
  const load=db.prepare(`SELECT l.*,h.contract_no,h.rule_ver,h.source,h.rev AS headRev,r.rev AS sourceRev
    FROM order_lines l JOIN order_headers h ON h.id=l.header JOIN records r ON r.id=h.source
    WHERE l.id=? AND l.active=1 AND h.status='active'`);
  const groups=new Map();
  for(const id of ids){
    const l=load.get(id);if(!l)fail(409,'关联的订单已经变更');
    if(!groups.has(l.header))groups.set(l.header,[]);
    groups.get(l.header).push(l);
  }
  const update=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND rev=? AND active=1');
  const record=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
  for(const [header,items] of groups){
    const h=items[0];
    const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
      VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`).run(h.source,h.contract_no,h.sourceRev,h.rule_ver,user.id,stamp,action,items.length,
        data.number+' · '+kitEvents[action]+' · 关联 '+items.length+' 行').lastInsertRowid;
    for(const l of items){
      const before=JSON.parse(l.data);
      const kit=kitOverview(db,l.id);
      if(kit.planned>Number(kit.received)||kit.packed>kit.inspected||kit.inbound>kit.packed||
        kit.inbound!==kit.held+kit.posted+kit.available||kit.delivered>kit.posted)fail(409,'成套进度与库存不平，办理已回滚');
      kit.planDate=action==='kitReserve'&&schema.kit.writePlan?data.requestedAt.slice(0,10):before.kit?.planDate||'';
      const after=JSON.stringify({...before,kit});
      if(!update.run(after,stamp,l.id,l.rev).changes)fail(409,'订单行已更新，请重新核对');
      record.run(run,l.id,action,l.data,after);
    }
    if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND rev=? AND status='active'")
      .run(stamp,header,h.headRev).changes)fail(409,'来源订单状态已变化');
  }
}
