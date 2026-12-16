import {cutCodes} from '../shared/assembly.js';
import {changeReceiptUnits} from './internal-sheet.mjs';
import {STOCK} from '../shared/stock.js';
import {businessTime,assignmentUsers} from '../shared/participants.js';
import {Exact} from './production-state.mjs';
import {formRow,version,entryNode,fail,recordContext,transaction} from './store.mjs';
import {principal,enableExamples} from './accounts.mjs';
import {productGroup} from '../shared/production.js';
import {recordContent} from './record-content.mjs';
import {stockMembers} from './stock-setup.mjs';
import {balances,sourceOptions,stockAccess,optionsFor,stockDesk,canAmend} from './stock-state.mjs';

const json=JSON.stringify;
const num=x=>new Exact(x||0);
const find=(db,id)=>db.prepare('SELECT * FROM stock_receipts WHERE doc=?').get(id);
function numberFor(db,at){
  const period=at.slice(0,7);
  const seq=db.prepare('SELECT IFNULL(MAX(seq),0)+1 n FROM stock_receipts WHERE period=?').get(period).n;
  if(seq>999)fail(422,'本月入库单号已用尽，请核实三位序号范围');
  return {period,seq,number:'BJRK'+period.slice(2).replace('-','')+String(seq).padStart(3,'0')};
}
function assertAvailable(items,choices,post){
  if(post&&!items.some(l=>num(l.quantity).gt(0)))fail(422,'本单未收到货物，请退回申请释放预占');
  const batchUse=new Map(),lineUse=new Map();
  function take(map,key,amount){
    map.set(key,num(map.get(key)).plus(amount));
    return map.get(key);
  }
  for(const item of items){
    const o=choices.get(item._row);
    const q=num(item.quantity);
    if(!q.isFinite()||q.lt(0)||!post&&q.isZero()||q.sd()>32)
      fail(422,'「'+item.product+'」'+(post?'实收数量不能为负':'申请数量必须大于 0')+'，最多 32 位有效数字');
    if(take(batchUse,o.batch,q).gt(o.byBatch))fail(409,'批次 '+item.planNumber+' 可入库 '+o.byBatch+' '+item.unitName+'，请核对同批各编码合计');
    if(take(lineUse,o.line,q).gt(o.byLine))fail(409,'产品 '+item.product+' 尚可入库 '+o.byLine+' '+item.unitName+'，请核对跨批累计');
  }
}

// Called inside writeRecord's BEGIN IMMEDIATE. The client sends row tokens
// and quantities or cabinet selections. Product, price and both limits always come from SQLite.
export function prepareStock(db,args,amend=false){
  const {record,row,body,stamp,previous,permissionNode,schema,node,user}=args;
  const old=find(db,record),action=body.action,at=businessTime(stamp);
  const applying=node?.id==='start'&&!amend,post=!applying&&!amend&&action==='submit';
  if(row&&(!old||row.rev!==body.rev))fail(409,'入库单已变更，请重新打开核对数量');
  if(!amend&&!(applying?['submit','save']:['submit','back']).includes(action))fail(403,'入库单只允许申请、确认或退回');
  if(old&&(applying?!['draft','returned'].includes(old.status):old.status!=='pending'))fail(409,'入库状态已变更');
  if(action==='back'){
    if(body.target!=='start'||!node.actions?.back?.includes('start'))fail(403,'当前不允许退回入库申请');
    return {old,status:'returned',data:{...previous,confirmReceipt:''}};
  }
  if(applying&&!stockAccess(user,schema).create)fail(403,'未开放入库申请或缺少办理权限');
  if(!['receiptItems','quantity',...(post?['confirmReceipt']:[])].every(k=>permissionNode.permissions[k]==='edit'))
    fail(403,'缺少入库明细或确认权限');
  const rows=body.values?.receiptItems??previous.receiptItems;
  if(!Array.isArray(rows)||!rows.length||rows.length>500)fail(422,'请至少选择一项已包装的生产批次和产品编码');
  const ids=rows.map(r=>r?._row);
  if(new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))fail(422,'每个批次下的同一编码只能选择一次');
  if(!applying&&(ids.length!==previous.receiptItems.length||ids.some((id,i)=>id!==previous.receiptItems[i]._row)))
    fail(403,'已申请的入库单仅可改量，换行请先退回文员');
  const choices=new Map(sourceOptions(db,old?.header||null,balances(db,record)).map(o=>[o.key,o]));
  const first=choices.get(ids[0]);
  if(!first)fail(409,'来源未完工或已变化，请核对已包装批次');
  const header=first.headerId;
  const links={},prior=new Map(previous.receiptItems.map(item=>[item._row,item]));
  const bound=ids.map(id=>{
    const o=choices.get(id);
    if(!o||o.headerId!==header)fail(422,'同一张入库单只能选择同一订单的已包装批次');
    const oldRef=previous._stock?.links[id];
    if((applying?body.stockRef?.[id]??oldRef?.stamp:oldRef?.stamp)!==o.stamp)
      fail(409,'订单、价格或产品资料有变化，请重新核对来源'+(applying?'':'并退回文员'));
    links[id]={stamp:o.stamp,batch:o.batch,line:o.line,group:o.group};
    const line=prior.get(id);
    return {...o.fields,...(o.internal&&{requestedCodes:line?.requestedCodes||'',unitCodes:line?.unitCodes||''}),_row:id,unitPrice:o.price,quantity:line?.quantity??'',requested:line?.requested??'0',actual:'0',lineTotal:'0.00'};
  });
  const issued=old||numberFor(db,at);
  const base={...previous,...first.header,receiptNo:issued.number,applicant:row?.owner||user.id,
    appliedAt:row?previous.appliedAt:at,receiptItems:bound,confirmReceipt:'',_stock:{links}};
  const data=recordContent(db,{...args,previous:base,body:{...body,action:amend?'submit':action}});
  if(post&&data.confirmReceipt!=='yes')fail(422,'请由仓库确认已按清单入库');
  let total=num(0);
  const hold=action==='submit'||amend;
  if(hold)assertAvailable(data.receiptItems,choices,post);
  for(const item of data.receiptItems){
    const choice=choices.get(item._row);
    if(choice.internal){
      if(!schema.receipt.internal||permissionNode.permissions.unitCodes!=='edit')fail(403,'没有内部柜码办理权限');
      const selected=cutCodes(item.unitCodes),valid=post?cutCodes(prior.get(item._row).requestedCodes):choice.unitCodes;
      if(new Set(selected).size!==selected.length||selected.some(c=>!valid.includes(c)||!choice.unitCodes.includes(c)))
        fail(409,'存在重复、跨批次、已占用或未经申请的内部柜码');
      if((hold||item.quantity)&&!num(item.quantity).eq(selected.length))fail(422,'内部数量须与本行勾选的柜码数一致');
      item.unitCodes=selected.join('\n');
      if(!post)item.requestedCodes=item.unitCodes;
    }else if(item.unitCodes)fail(422,'外部订单不能选择内部柜码');
    if(hold)item.quantity=num(item.quantity).toFixed();
    if(!post)item.requested=item.quantity||'0';
    if(hold&&['jobNumber','purchaseNumber','insideCode','customerCode','productName','cabinetName','specification','unitName'].some(k=>!item[k]?.trim()))
      fail(422,'产品 '+item.product+' 缺少工装编号、采购编号、内部码、编码或规格单位，请核对订单明细');
    if(post){
      item.actual=item.quantity;
      item.lineTotal=num(item.quantity).times(item.unitPrice).toFixed(2);
      total=total.plus(item.lineTotal);
    }
  }
  data.receiptTotal=total.toFixed(2);
  if(post){data.receivedAt=at;data.receiver=user.id;}
  return {old,issued,header,data,status:post?'posted':hold?'pending':old?.status||'draft',amend};
}

function checkRecipient(db,tasks,args){
  const {schema,user,record}=args;
  const r=db.prepare('SELECT * FROM records WHERE id=?').get(record);
  for(const task of tasks){
    const enabled=assignmentUsers(task.assigned,user.directory).some(id=>{
      const u=principal(db,id),ctx=recordContext(r,schema,u,{db,taskId:task.id});
      const needed=['receiptItems','quantity',...(JSON.parse(r.body).orderType==='内部订单'?['unitCodes']:[]),...(task.node==='receive'?['confirmReceipt']:[])];
      return ctx?.canAct&&ctx.metadata('sysTask')&&needed.every(k=>ctx.node.permissions[k]==='edit');
    });
    if(!enabled)fail(422,'找不到具备入库办理权限的在岗人员，未流转');
  }
}
const actions={pending:'stockHold',posted:'stockPost',returned:'stockBack'};
export function commitStock(db,result,args,entered){
  const {old,issued,data,status,amend}=result;
  const {record,user,stamp}=args;
  checkRecipient(db,entered,args);
  if(status==='pending'&&!amend&&entered[0]?.node!=='receive')fail(409,'未生成仓库入库确认待办');
  if(status==='posted'&&entered.length)fail(409,'入库确认尚未结束');
  const header=old?.header||result.header;
  const h=db.prepare("SELECT * FROM order_headers WHERE id=? AND status='active'").get(header);
  if(!h)fail(409,'找不到生效的来源订单');
  const source=db.prepare('SELECT * FROM records WHERE id=?').get(h.source);
  const action=amend?'stockAmend':actions[status];
  try{
    if(!old)db.prepare('INSERT INTO stock_receipts(doc,header,number,period,seq,status,updated) VALUES(?,?,?,?,?,?,?)')
      .run(record,header,issued.number,issued.period,issued.seq,status,stamp);
    else if(!db.prepare('UPDATE stock_receipts SET status=?,updated=? WHERE doc=? AND status=?')
      .run(status,stamp,record,old.status).changes)fail(409,'入库单已被处理');
    if(status==='draft'||(status==='returned'&&old.status==='returned'))return;
    const released=db.prepare('DELETE FROM stock_holds WHERE doc=?').run(record).changes;
    if(old?.status==='pending'&&released!==data.receiptItems.length)fail(409,'原申请预占与明细不符，已停止入库');
    const hold=db.prepare('INSERT INTO stock_holds VALUES(?,?,?,?)');
    const post=db.prepare('INSERT INTO stock_entries(doc,batch,line,quantity,price,amount,actor,stamp) VALUES(?,?,?,?,?,?,?,?)');
    const lines=new Set(),affected=db.prepare('SELECT line FROM production_lines WHERE doc=?');
    for(const item of data.receiptItems){
      const {batch,line}=data._stock.links[item._row];
      if(status==='pending')hold.run(record,batch,line,item.quantity);
      if(status==='posted'&&num(item.actual).gt(0))post.run(record,batch,line,item.actual,item.unitPrice,item.lineTotal,user.id,data.receivedAt);
      for(const x of affected.all(batch))lines.add(x.line);
    }
    if(data.orderType==='内部订单')changeReceiptUnits(db,record,status,data);
    const totals=balances(db);
    const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
      VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`).run(source.id,h.contract_no,source.rev,h.rule_ver,user.id,stamp,action,lines.size,
        data.receiptNo+' · '+({stockHold:'入库预占',stockBack:'退回释放',stockAmend:'申请改量',stockPost:'确认入库'})[action]+' · '+data.receiptItems.length+' 条明细').lastInsertRowid;
    const update=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND active=1 AND rev=?');
    const audit=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
    for(const id of lines){
      const l=db.prepare('SELECT * FROM order_lines WHERE header=? AND id=? AND active=1').get(header,id);
      if(!l)fail(409,'订单行已变化，入库未保存');
      const before=JSON.parse(l.data),stat=totals.line(id);
      const after={...before,stock:{...stat,group:totals.group(header,productGroup(before.j))}};
      if(!update.run(json(after),stamp,id,l.rev).changes)fail(409,'来源订单进度已变化');
      audit.run(run,id,action,l.data,json({...after,receiptNo:data.receiptNo}));
    }
    if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND status='active' AND rev=?").run(stamp,header,h.rev).changes)
      fail(409,'来源订单已变化，未写入入库进度');
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('入库写入失败，单号、预占、库存、待办和订单进度已回滚'),{
      status:503,orderFailure:{row:source,user,stamp,action:action||'stockHold',ruleVersion:h.rule_ver}});
  }
}

// The original applicant may amend quantities before confirmation only. Keep
// the warehouse task, advancing its revision to reject an already open form.
export function amendStock(db,args){
  const {row,schema,user,body,stamp}=args;
  const ctx=recordContext(row,schema,user,{db});
  if(!canAmend(user,schema,row,ctx,find(db,row.id)?.status))fail(403,'只允许本人修改待确认申请的数量');
  if(body.action!=='save'||!Array.isArray(body.values?.receiptItems)||Object.keys(body.values).length!==1)
    fail(422,'待确认入库单只能修改原明细数量');
  const node=entryNode(schema,user,STOCK);
  const previous=JSON.parse(row.body);
  const result=prepareStock(db,{...args,node,permissionNode:node,previous,phase:'stored'},true);
  const history=JSON.parse(row.history);
  history.push({actor:user.id,at:stamp,from:'start',fromLabel:'入库申请',to:'receive',toLabel:'入库确认',action:'申请改量',
    comment:result.data.receiptItems.flatMap((l,i)=>l.quantity===previous.receiptItems[i].quantity&&l.unitCodes===previous.receiptItems[i].unitCodes?[]:
      [l.planNumber+' / '+l.product+'　'+(previous.receiptItems[i].unitCodes||previous.receiptItems[i].quantity)+' → '+(l.unitCodes||l.quantity)]).join('，')});
  if(!db.prepare("UPDATE records SET rev=rev+1,body=?,history=?,updated=? WHERE id=? AND rev=? AND phase='active'")
    .run(json(result.data),json(history),stamp,row.id,body.rev).changes||
    db.prepare("UPDATE flow_tasks SET rev=rev+1 WHERE record=? AND node='receive' AND status='open'").run(row.id).changes!==1)
    fail(409,'仓库已办理或单据已变化，请刷新');
  commitStock(db,result,args,[]);
}
export function registerStock(app,db,admin){
  app.get('/api/stock',(req,res)=>res.json(stockDesk(db,req.user)));
  app.get('/api/stock/options',(req,res)=>res.json(optionsFor(db,req.user,
    version(db,STOCK,formRow(db,STOCK).published),req.query.doc)));
  app.post('/api/members/stock-trial',admin,(req,res)=>res.json({
    accounts:transaction(db,()=>enableExamples(db,stockMembers,{pristineOnly:true}))}));
}
