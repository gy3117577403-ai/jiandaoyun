import {SHIP,issueNodes,postNodes,localLoad,deliveries,archives,shipRoute} from '../shared/shipping.js';
import {productGroup} from '../shared/production.js';
import {assignmentUsers,businessTime,hasRole} from '../shared/participants.js';
import {recordContent} from './record-content.mjs';
import {fail,recordContext,transaction} from './store.mjs';
import {principal,enableExamples} from './accounts.mjs';
import {shippingMembers} from './shipping-setup.mjs';
import {kitOverview} from './kit-state.mjs';
import {shippingBalances,qty} from './shipping-balances.mjs';
import {canIssue,optionsSource,allocation,shippingDesk,shippingOptions,lockInfo} from './shipping-state.mjs';

const json=JSON.stringify;
function nextNumber(db,old,requested){
  if(!requested)return {number:old?.number||null};
  const period=requested.slice(0,7),month=period.slice(2).replace('-','');
  if(old?.number?.slice(4,8)===month)return {number:old.number};
  const seq=db.prepare('SELECT IFNULL(MAX(seq),0)+1 n FROM shipping_numbers WHERE period=?').get(period).n;
  if(seq>999)fail(422,'要求到货月份的发货单号已用尽，请核实三位序号范围');
  return {period,seq,number:'BJFH'+month+String(seq).padStart(3,'0')};
}
function checkDate(x,label){
  if(!x)return;
  const d=new Date(x.slice(0,10)+'T00:00:00Z');
  if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==x.slice(0,10)||!/^\d{4}-\d\d-\d\d(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?)?$/.test(x))
    fail(422,label+'不是有效日期或时间');
}
function application(db,args,old){
  const {user,schema,record,previous,body,row}=args;
  if(!canIssue(user,schema)||!['dispatchItems','quantity','lineNote','price','shipTotal'].every(k=>args.permissionNode.permissions[k]!=='hide'))
    fail(403,'无权选单或修改发货申请');
  const rows=body.values?.dispatchItems??previous.dispatchItems;
  if(!Array.isArray(rows)||!rows.length||rows.length>500)fail(422,'请先选择一个订单的产品编码');
  const keys=rows.map(l=>l?._row);
  if(new Set(keys).size!==keys.length||keys.some(k=>typeof k!=='string'||!/^[a-f0-9]{64}$/.test(k)))fail(422,'同一产品编码只能选一次');
  const choices=new Map(optionsSource(db,old?.header||null,shippingBalances(db,record)).map(o=>[o.key,o]));
  const first=choices.get(keys[0]);
  if(!first)fail(409,'来源订单已变化，请刷新后重选');
  const prior=new Map(previous.dispatchItems.map(r=>[r._row,r]));
  const links={};
  const bound=keys.map(k=>{
    const o=choices.get(k);
    if(!o||o.headerId!==first.headerId)fail(422,'每张发货单只能对应一个有效的外部钣金订单');
    if((body.shippingRef?.[k]??previous._shipment?.links[k]?.stamp)!==o.stamp)fail(409,'订单明细或含税单价已变，请核对来源');
    links[k]={line:o.line,stamp:o.stamp,group:o.group};
    const v=prior.get(k);
    return {...o.fields,_row:k,lineKey:o.lineKey,lineNote:v?.lineNote||'',quantity:v?.quantity||'',actual:'0',batchNumber:'',subtotal:'0.00'};
  });
  const base={...previous,...first.header,applicant:row?.owner||user.id,dispatchItems:bound,decision:'',reason:'',
    _shipment:{links,locked:false}};
  const data=recordContent(db,{...args,previous:base});
  const submit=body.action==='submit';
  let total=qty(0);
  for(const item of data.dispatchItems){
    const o=choices.get(item._row),q=qty(item.quantity);
    if(!q.isFinite()||q.lt(0)||submit&&!q.gt(0)||q.sd()>32)fail(422,'发货数量应大于 0，最多 32 位有效数字');
    if(submit&&q.gt(o.available))fail(409,item.productCode+' 订单可申请 '+o.available+' '+item.unit+'，请刷新后核对已发和待发量');
    if(submit&&['job','purchaseNo','internalCode','itemCode','productCode','name','cabinet','spec','unit'].some(k=>!item[k]?.trim()))
      fail(422,item.productCode+' 缺少工装、采购、编码或规格资料，请先核对订单');
    if(item.quantity)item.quantity=q.toFixed();
    item.subtotal=q.times(item.price).toFixed(2);
    total=total.plus(item.subtotal);
  }
  if(submit&&['contact','address','phone','packRequest'].some(k=>!data[k]?.trim()))fail(422,'请填写收货地点、收货人、联系方式及包装要求');
  data.shipTotal=total.toFixed(2);
  checkDate(data.requestedAt,'要求到货时间');
  const issue=nextNumber(db,old,data.requestedAt);
  data.shipNo=issue.number||'';data.monthKey=data.shipNo.slice(4,8);data.planDate=data.requestedAt?.slice(0,10)||'';
  return {data,issue,header:first.headerId,effect:submit?'reserve':'draft'};
}
const editOK=(node,context)=>Object.entries(node.permissions||{}).filter(([,v])=>v==='edit')
  .every(([k])=>context.permissions[k]==='edit');
function verifyRecipients(db,args,tasks){
  const row=db.prepare('SELECT * FROM records WHERE id=?').get(args.record);
  for(const task of tasks){
    const original=args.schema.flow.nodes.find(n=>n.id===task.node);
    if(!assignmentUsers(task.assigned,args.user.directory).some(id=>{
      const u=principal(db,id),ctx=recordContext(row,args.schema,u,{db,taskId:task.id});
      return ctx?.canAct&&ctx.metadata('sysTask')&&ctx.metadata('sysPhase')&&
        ['dispatchItems','productCode','quantity','unit','shipNo','orderNo'].every(k=>ctx.node.permissions[k]!=='hide')&&
        editOK(original,ctx.node);
    }))fail(422,'没有在岗并具备所需字段权限的「'+original.label+'」办理人');
  }
}
const clear=(v,ids)=>{for(const id of ids)v[id]=''};
function rewind(previous,target){
  const v=structuredClone(previous),meta=v._shipment;
  const posted=!!v.postedAt;
  if(posted&&!['load','directLoad','deliver','directDeliver'].includes(target))
    fail(409,'已经记实发，只允许补正装车、送达或回单');
  if(!posted){
    meta.locked=false;delete meta.lots;delete meta.lockedBy;
    for(const item of v.dispatchItems)item.batchNumber='';
    clear(v,['depart','departedAt','loadCheck','loadedAt']);
    if(['approve','start','revise'].includes(target))clear(v,['decision','reason']);
    if(['plan','directPlan','approve','start','revise'].includes(target))
      clear(v,['confirmShip','loadPlan','arrivalPlan','transport','vehicle','driver','carrierInfo']);
  }
  if(postNodes.includes(target))v.loadCheck='';
  clear(v,['delivered','deliveredAt','archived','archivedAt']);
  return {data:v,effect:posted?'correct':issueNodes.includes(target)?'release':'unload'};
}

function lock(db,args,previous){
  const {record,user,body,node}=args;
  if(!localLoad.includes(node.id)||body.action!=='save'||previous.postedAt||previous._shipment.locked)
    fail(409,'当前节点不能重复锁库');
  if(Object.keys(body.values||{}).length)fail(403,'锁定库存时不允许修改单据内容');
  const rows=allocation(db,previous,record);
  const short=rows.filter(l=>qty(l.missing).gt(0));
  if(short.length)fail(409,'库存不足，未锁定任何产品',short.map(l=>l.product+' 可用 '+l.available+'，缺 '+l.missing+' '+l.unit));
  const data=structuredClone(previous);
  Object.assign(data._shipment,{locked:true,lockedBy:user.id,lots:rows.flatMap(l=>l.lots)});
  for(const [i,l] of data.dispatchItems.entries())l.batchNumber=rows[i].lots.map(x=>x.number+' × '+x.quantity).join('、');
  return {data,effect:'lock'};
}
function planAction(db,args,old){
  const {previous,node,body,stamp,user}=args;
  const stage=node.id,at=businessTime(stamp);
  if(body.shippingLock)return lock(db,args,previous);
  if(body.action==='back')return rewind(previous,body.target);
  if(issueNodes.includes(stage))return application(db,args,old);
  if(body.action!=='submit')fail(403,'当前发货节点只允许提交或回退');
  const data=recordContent(db,args);
  let effect='follow';
  if(stage==='approve'){
    if(data.decision==='reject'){
      if(!data.reason?.trim())fail(422,'请填写不同意发货原因');
      effect='release';
    }else data.reason='';
  }
  if(['plan','directPlan'].includes(stage)){
    checkDate(data.loadPlan,'确定装车时间');checkDate(data.arrivalPlan,'确定到货时间');
    if(data.arrivalPlan&&data.arrivalPlan<data.loadPlan)fail(422,'确定到货时间不能早于装车时间');
  }
  if(stage==='logistics'){
    if(data.transport==='company'){
      if(!user.directory.some(u=>u.id===data.driver&&u.active&&hasRole(u,'a1ShipDriver'))||!data.vehicle?.trim())
        fail(422,'请指定在岗驾驶员和车号');
      data.carrierInfo='';
    }else{
      if(!data.carrierInfo?.trim())fail(422,'请补充物流信息');
      clear(data,['vehicle','driver']);
    }
  }
  if(stage==='drive')data.departedAt=at;
  if(postNodes.includes(stage)){
    if(data.loadCheck!=='yes')fail(422,'请先核对发货清单');
    data.loadedAt||=at;checkDate(data.loadedAt,'装车时间');
    if(!previous.postedAt){
      if(localLoad.includes(stage)&&!previous._shipment.locked)fail(409,'请先补齐并锁定本单实物库存');
      data.postedAt=at;data.loadedBy=user.id;
      data.dispatchItems=data.dispatchItems.map(l=>({...l,actual:l.quantity}));
      effect='post';
    }else effect='correct';
  }
  if(deliveries.includes(stage)){
    checkDate(data.deliveredAt,'送达时间');
    if(!previous.postedAt||data.delivered!=='yes')fail(409,'尚未确认实发');
    if(data.deliveredAt.slice(0,16)<data.loadedAt.slice(0,16))fail(422,'送达时间不能早于装车时间');
    effect='deliver';
  }
  if(archives.includes(stage)){
    if(!previous.deliveredAt||data.archived!=='yes')fail(409,'尚未完成送达确认');
    data.archivedAt=at;
  }
  return {data,effect};
}
export function prepareShipping(db,args){
  const {node,row,body,schema,previous,permissionNode}=args;
  const old=db.prepare('SELECT * FROM shipping_docs WHERE doc=?').get(args.record);
  if(row&&!old)fail(409,'找不到发货单');
  if(!node||!['save','submit','back'].includes(body.action))fail(403,'发货单不允许执行此操作');
  if(!editOK(node,permissionNode))fail(403,'缺少发货必需字段的办理权限');
  if(row&&row.rev!==body.rev&&!['drive','load','deliver','archive'].includes(node.id))fail(409,'请重新载入并核对发货单');
  if(previous.postedAt&&(!['drive','load','deliver','archive','directLoad','directDeliver','directArchive'].includes(node.id)||
    body.action==='back'&&!(deliveries.includes(node.id)||archives.includes(node.id))))fail(409,'出库后禁止撤销或再次扣库');
  const result=planAction(db,args,old);
  const {data}=result;
  if(data.direct==='yes'&&data.kit==='yes')fail(422,'外协直发与转成套不能同时选中');
  if(data.direct==='yes'&&!schema.shipping.direct||data.kit==='yes'&&!schema.shipping.kit)
    fail(422,'该发货方式未启用');
  const route=shipRoute(data);
  if(postNodes.includes(node.id)&&({load:'standard',directLoad:'direct',kitReceipt:'kit'})[node.id]!==route)
    fail(409,'发货方式与装车节点不一致');
  return {...result,old,header:old?.header||result.header,route};
}

function statusFor(result,record,ended){
  const {effect,data}=result;
  if(ended)return 'done';
  if(data.archivedAt)return 'driving';
  if(data.deliveredAt)return 'delivered';
  if(data.postedAt)return 'shipped';
  if(effect==='draft')return result.old?.status||'draft';
  if(effect==='release')return 'returned';
  if(record.node==='approve')return 'review';
  if(record.node==='logistics')return 'logistics';
  if(record.node==='kitReceipt')return 'receiving';
  if(['plan','directPlan'].includes(record.node))return 'approved';
  return 'ready';
}
function movements(db,result,args){
  const {effect,data}=result;
  const {record,user}=args;
  if(effect==='draft')return;
  const meta=data._shipment;
  const lines=data.dispatchItems.map(l=>({line:meta.links[l._row].line,batch:'',quantity:l.quantity}));
  const held=db.prepare('SELECT line,batch,quantity FROM shipping_holds WHERE doc=?').all(record);
  const hasPosted=db.prepare('SELECT 1 FROM shipping_entries WHERE doc=?').get(record);
  const clear=db.prepare('DELETE FROM shipping_holds WHERE doc=?');
  if(hasPosted){
    if(effect==='post'||!data.postedAt||held.length)fail(409,'该发货单已经记账');
    return;
  }
  if(data.postedAt&&effect!=='post')fail(409,'原出库流水缺失，禁止重复确认');
  if(effect==='release'){clear.run(record);return}
  const index=new Map(lines.map(x=>[x.line,x]));
  if(effect!=='reserve'){
    const byLine=new Map();
    for(const x of held)byLine.set(x.line,qty(byLine.get(x.line)).plus(x.quantity));
    if(byLine.size!==lines.length||lines.some(x=>!byLine.get(x.line)?.eq(x.quantity)))fail(409,'发货占用与原明细不符');
  }
  if(['reserve','unload','lock'].includes(effect)){
    clear.run(record);
    const hold=db.prepare('INSERT INTO shipping_holds(doc,line,batch,quantity) VALUES(?,?,?,?)');
    for(const x of effect==='lock'?meta.lots:lines)hold.run(record,x.line,x.batch,x.quantity);
  }
  if(effect!=='post')return;
  const local=result.route!=='direct';
  const balances=shippingBalances(db,record);
  const post=db.prepare('INSERT INTO shipping_entries(doc,line,batch,quantity,price,amount,actor,stamp) VALUES(?,?,?,?,?,?,?,?)');
  // Round by order line even when one product is taken from several batches.
  const priceByLine=new Map(data.dispatchItems.map(l=>[meta.links[l._row].line,l.price]));
  const sum=new Map();
  for(const x of held){
    if(!index.has(x.line)||!!x.batch!==local)fail(409,'锁定批次与发货路径不匹配');
    if(local&&qty(balances.lot(x.batch,x.line).available).lt(x.quantity))fail(409,'已锁定批次库存不足，未出库');
    const price=priceByLine.get(x.line);
    const before=qty(sum.get(x.line)),next=before.plus(qty(x.quantity).times(price));
    const amount=qty(next.toFixed(2)).minus(before.toFixed(2)).toFixed(2);
    sum.set(x.line,next);
    post.run(record,x.line,x.batch,x.quantity,price,amount,user.id,data.postedAt);
  }
  clear.run(record);
}
const events={
  reserve:['shipHold','发货申请占用'],release:['shipRelease','退回释放'],lock:['shipLock','锁定实物'],
  unload:['shipUnlock','退回重核'],post:['shipPost','确认实发'],deliver:['shipDelivered','送达确认'],
  follow:['shipProgress','发货进度'],correct:['shipCorrect','出库后补正']
};
function writeOrder(db,h,source,args,result){
  const {data,effect}=result;
  if(effect==='draft')return;
  const {user,stamp,schema}=args;
  const {links}=data._shipment;
  const groups=new Set(Object.values(links).map(ref=>ref.group));
  const lines=db.prepare('SELECT id,data,rev FROM order_lines WHERE header=? AND active=1').all(h.id)
    .map(l=>({...l,prev:JSON.parse(l.data)})).filter(l=>groups.has(productGroup(l.prev.j)));
  const current=new Map(lines.map(l=>[l.id,l.prev.j]));
  for(const l of data.dispatchItems){
    const j=current.get(links[l._row].line);
    if(!j||j.code!==l.productCode||j.unit!==l.unit||j.number!==data.orderNo)
      fail(409,'来源产品编码已发生变化');
    if(!args.previous.postedAt&&effect!=='release'&&effect!=='unload'&&j.price!==l.price)
      fail(409,'原订单单价有变化，请退回申请重新核对');
  }
  const totals=shippingBalances(db);
  const [action,title]=events[effect];
  const run=db.prepare(`INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message)
    VALUES(?,?,?,?,?,?,?,'done',0,?,0,?)`).run(source.id,h.contract_no,source.rev,h.rule_ver,user.id,stamp,action,lines.length,
    data.shipNo+' · '+title+' · '+data.dispatchItems.length+' 行，关联 '+lines.length+' 行').lastInsertRowid;
  const write=db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=? AND active=1 AND rev=?');
  const audit=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
  for(const {id,data:before,prev,rev} of lines){
    const j={...prev.j},stat=totals.line(id);
    if(qty(stat.quantity).plus(stat.reserved).gt(j.qty))fail(409,'订单剩余量不足');
    // An older partial delivery must not replace a later application's planned date.
    const planChange=schema.shipping.writePlan&&effect==='reserve';
    const planDate=planChange?data.planDate:prev.shipping?.planDate;
    if(planChange)j.shipPlan=planDate.slice(2).replaceAll('-','');
    const transfer=result.route==='kit'&&effect==='post'&&current.has(id)&&Object.values(links).some(l=>l.line===id);
    const after={...prev,j,...(transfer&&{kit:{...prev.kit,...kitOverview(db,id)}}),shipping:{...stat,planDate,group:totals.group(h.id,productGroup(j))}};
    if(!write.run(json(after),stamp,id,rev).changes)fail(409,'订单行已变更，发货未保存');
    audit.run(run,id,action,before,json({...after,shipNo:data.shipNo}));
  }
  if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND status='active' AND rev=?").run(stamp,h.id,h.rev).changes)
    fail(409,'订单状态已变更，发货未保存');
}

export function commitShipping(db,result,args,entered,ended){
  const {record,stamp,user}=args;
  const {old,header,route,issue,data,effect}=result;
  verifyRecipients(db,args,entered);
  const row=db.prepare('SELECT node FROM records WHERE id=?').get(record);
  const status=statusFor(result,row,ended);
  if(ended&&(!data.postedAt||route!=='kit'&&!data.archivedAt))fail(409,'发货或回单任务尚未完成');
  const h=db.prepare("SELECT * FROM order_headers WHERE id=? AND status='active'").get(header);
  if(!h)fail(409,'来源订单已失效');
  const source=db.prepare('SELECT * FROM records WHERE id=?').get(h.source);
  try{
    if(!old)db.prepare('INSERT INTO shipping_docs(doc,header,number,status,route,updated) VALUES(?,?,?,?,?,?)')
      .run(record,header,data.shipNo||null,status,route,stamp);
    else if(!db.prepare('UPDATE shipping_docs SET number=?,status=?,route=?,updated=? WHERE doc=? AND status=?')
      .run(data.shipNo||null,status,route,stamp,record,old.status).changes)fail(409,'单据状态已变化');
    if(issue?.seq)db.prepare('INSERT INTO shipping_numbers(number,period,seq,doc) VALUES(?,?,?,?)').run(issue.number,issue.period,issue.seq,record);
    movements(db,result,args);
    writeOrder(db,h,source,args,result);
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('发货写入失败，单号、任务、库存和订单进度已回滚'),{status:503,
      orderFailure:{row:source,user,stamp,ruleVersion:h.rule_ver,action:events[effect]?.[0]||'shipHold'}});
  }
}
export function registerShipping(app,db,admin){
  app.get('/api/shipping',(req,res)=>res.json(shippingDesk(db,req.user)));
  app.get('/api/shipping/options',(req,res)=>res.json(shippingOptions(db,req.user,req.query.doc)));
  app.get('/api/shipping/lock/:id',(req,res)=>res.json(lockInfo(db,req.user,req.params.id)));
  app.post('/api/members/shipping-trial',admin,(req,res)=>res.json({accounts:transaction(db,()=>enableExamples(db,shippingMembers,{pristineOnly:true}))}));
}
