import {hasInternal,openInternalLine,transferUnits} from './internal-sheet.mjs';
import Decimal from 'decimal.js';
import {upperRmb} from '../shared/registration.js';
import {randomUUID} from 'node:crypto';
import {A2,INTERNAL,C3,cutCodes} from '../shared/assembly.js';
import {hasRole,businessTime} from '../shared/participants.js';
import {fail} from './store.mjs';
import {recordContent} from './record-content.mjs';
import {assemblyOptions} from './a2-state.mjs';
import {checkCrew,requireFields,checkTime,allocateNumber,dayOf} from './kit-common.mjs';
import {kitOverview} from './kit-state.mjs';

const encode=JSON.stringify;
function validateOrder(db,data){
  const seen=new Set(),products=new Set();
  const exists=db.prepare('SELECT code FROM assembly_units WHERE code=? UNION ALL SELECT code FROM kit_cabinets WHERE code=?');
  if(!data.contractNo||!data._labels?.buyer||!data.orderItems?.length)fail(422,'请补齐合同编号、需方和订货明细');
  if(db.prepare("SELECT 1 FROM kit_docs WHERE contract=? AND status<>'returned'").get(data.contractNo))
    fail(409,'该成套合同号已用于独立转收，不能重复建账');
  for(const [i,item] of data.orderItems.entries()){
    const title='第 '+(i+1)+' 行：',n=Number(item.netQty);
    if(!Number.isInteger(n)||n<1||n>500||!Number.isInteger(Number(item.qty))||!Number.isInteger(Number(item.canceledQty||0)))
      fail(422,title+'一柜一套，数量和取消数量须为整数，净数量应为 1 至 500');
    if(!item.productCode||products.has(item.productCode))fail(422,title+'缺少产品编码或编码重复');
    products.add(item.productCode);
    if([item.itemName,item.spec,item._labels?.cabinet,item._labels?.qtyUnit,data._labels.buyer,item.productCode].some(v=>
      !String(v||'').trim()||String(v).length>180))fail(422,title+'请补齐投产所需的产品和需方资料，单项最多 180 字');
    if(!String(item.sheetPrice??'').trim()||new Decimal(item.sheetPrice).lt(0))fail(422,title+'请补齐钣金柜体单价');
    let codes=cutCodes(item.cabinetCodes);
    if(!codes.length)codes=Array.from({length:n},(_,k)=>item.productCode+'-'+String(k+1).padStart(3,'0')).map(v=>v.normalize('NFKC').toUpperCase());
    if(codes.length!==n||codes.join(',').length>24000)fail(422,title+'柜子编码数量必须等于净订单数量，编码总长最多 24000 字');
    for(const code of codes){
      if(code.length>96||/[\s,，;；、\x00-\x1f\x7f]/u.test(code))fail(422,title+'柜码格式无效');
      if(seen.has(code))fail(422,title+'柜码重复 '+code);
      if(exists.get(code,code))fail(409,title+'柜码已占用 '+code);
      seen.add(code);
    }
    item.cabinetCodes=codes.join(',');
  }
}

function order(db,args,data){
  const {node,body,user,record}=args;
  if(body.action==='submit'){
    if(node.id==='start'&&user.id==='kitPastOrigin')fail(403,'历史提交人仅用于保留原流程条件');
    if(['start','proof','review'].includes(node.id))validateOrder(db,data);
    if(node.id==='review'&&(data.contractAgreed!=='yes'||data.proofed!=='checked'))fail(422,'合同校对或评审未通过');
    if(node.id==='assign'&&!user.directory.some(m=>m.id===data.technicalOwner&&m.active&&hasRole(m,'kitEngineer')))
      fail(422,'请指定在岗的成套技术负责人');
    if(node.id==='internalDone'){
      const pending=db.prepare(`SELECT count(*) n FROM assembly_units u JOIN order_lines l ON l.id=u.line
        JOIN order_headers h ON h.id=l.header LEFT JOIN assembly_batches b ON b.doc=u.internal
        WHERE h.source=? AND (u.internal IS NULL OR b.status<>'done')`).get(record).n;
      const direct=db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_moves'").get()?db.prepare("SELECT COUNT(*) n FROM assembly_units a JOIN order_lines l ON l.id=a.line JOIN order_headers h ON h.id=l.header WHERE h.source=? AND a.internal IS NULL AND (SELECT kind FROM suite_moves m WHERE m.line=a.line AND m.code=a.code AND m.kind IN ('direct','return') ORDER BY m.id DESC LIMIT 1)='direct'").get(record).n:0;
      if(pending>direct)fail(409,'还有 '+pending+' 台柜子未下单或内部单未办结，暂不能确认全部完成');
    }
  }
  if(body.action==='back'&&['review','proof'].includes(node.id)){
    data.proofed='';data.proofedAt='';data.contractAgreed='';
  }
  return {data};
}

export function prepareAssembly(db,args){
  const {body,form,node,permissionNode,previous,user,record,schema,stamp,row}=args;
  if(!node||!['back','submit','save'].includes(body.action))fail(403,'成套订单不允许此操作');
  if(body.action==='back'&&(!node.actions.back||Object.keys(body.values||{}).length))
    fail(403,'请只退回到已启用的上一步');
  // A returned registration keeps the original monthly serial and supplier.
  if(form===A2&&node.id==='start'&&args.phase==='stored'){
    const permissions={...node.permissions};
    for(const k of ['supplier','contractNumberAction','contractNo'])permissions[k]='read';
    requireFields({...node,permissions},permissionNode);
  }else requireFields(node,permissionNode);
  const data=body.action==='back'?structuredClone(previous):recordContent(db,args);
  if(form===INTERNAL&&node.id==='purchase'&&data.materialInStock==='skip'&&!String(data.notPurchasedReason||'').trim())fail(422,'请填写不采购原因');
  if(node.id==='materials'&&body.action==='submit'){
    if(data.earlyPurchase==='yes'){
      if(!data.earlyMaterials?.length||data.earlyMaterials.some(m=>!(Number(m.materialQty)>0)))fail(422,'请补充物料清单和正数申购量');
      data.purchaseRequestedAt=businessTime(stamp);
    }else{data.earlyMaterials=[];data.purchaseRequestedAt=''}
    if(data.nonstandard!=='yes')delete data.powderDetails;
  }
  if(form===A2)return order(db,args,data);
  const old=db.prepare('SELECT * FROM assembly_batches WHERE doc=?').get(record);
  if(row&&(!old||old.kind!==form||old.status==='done'))fail(409,'当前批次已变更');
  const codes=cutCodes(data.codes);
  if(node.id==='start'){
    const ref=body.assemblyRef||previous._assemblyRef;
    if(old&&(old.status!=='returned'||previous._assemblyRef!==ref))fail(409,'重提不能更换来源行或内部订单');
    const src=assemblyOptions(db,user,form,schema).find(x=>x.ref===ref);
    if(!src)fail(409,form===INTERNAL?'没有本人负责的可下单余量，请先核对技术分配和柜码':
      hasInternal(db)?'请先完成内部单、生产包装及实收入库，已锁定柜码不能重复转序':'内部订单尚未办结或柜码已转序');
    if(!codes.length||new Set(codes).size!==codes.length||codes.some(k=>!src.codes.includes(k)))
      fail(409,'柜码重复、已占用或不属于所选订单行');
    checkTime(data.due,'要求日期');
    data.number=old?.number||allocateNumber(db,record,form===INTERNAL?'CTNB':'CTZX',dayOf(stamp));
    for(const [k,v] of Object.entries(src))if(schema.fields.some(f=>f.id===k&&f.system))data[k]=v;
    data.sheetTotal=new Decimal(src.sheetPrice).times(codes.length).toFixed(2);
    try{data.amountWords=upperRmb(data.sheetTotal)}catch{fail(422,'柜体小计超出金额范围')}
    data._assemblyRef=ref;data.quantity=String(codes.length);data.codes=codes.join('\n');
    return {data,codes,old,source:src.source,line:src.line};
  }
  if(node.id==='assign'&&body.action==='submit'&&!user.directory.some(m=>m.id===data.sheetOwner&&m.active&&hasRole(m,'tech')))
    fail(422,'请指定在岗的钣金技术员');
  let retrySender;
  if(form===C3&&node.id==='send'){
    if(data.sent!=='yes'||old.status!=='send')fail(409,'送货任务已变更');
    data._sender=user.id;
    data.received='';data.receivedAt='';data.receiverName='';data.deliveredAt='';
    data.receiveNote='';
  }
  if(form===C3&&node.id==='receive'){
    if(data.sent!=='yes'||!data.sentAt||old.status!=='receive'||!previous._sender)fail(409,'必须先完成送货');
    if(data.received==='wrong'){
      retrySender=previous._sender;
      data.sent='';data.sentAt='';data.deliveredAt='';data.receivedAt='';data.receiverName='';
    }else if(data.received==='yes')checkTime(data.deliveredAt,'送达时间');
    else fail(422,'请选择收货结果');
  }
  return {data,codes,old,retrySender,source:old.source,line:old.line};
}

function event(db,args,line,number,codes,action=args.body.action){
  db.prepare(`INSERT INTO assembly_events(doc,rev,line,number,codes,actor,stamp,node,action) VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(args.record,(args.row?.rev||0)+1,line,number,encode(codes),args.user.id,args.stamp,args.node.id,action);
}
function postContract(db,args,data){
  const {stamp,record,ver,row,node}=args;
  const rev=row.rev+1;
  if(node.id==='review'){
    const header=randomUUID(),buyer=data._labels.buyer.trim(),head=encode({buyer,contractNo:data.contractNo,reviewedAt:stamp,component:data.component||'',
        urgency:data.urgency,supplierName:data._labels.supplier,businessOwner:data.salesManager,description:data.description});
    db.prepare(`INSERT INTO order_headers(id,source,contract_no,source_ver,rule_ver,source_rev,status,rev,original,data,created,updated)
      VALUES(?,?,?,?,?,?,'active',1,?,?,?,?)`).run(header,record,data.contractNo,ver,ver,rev,head,head,stamp,stamp);
    const add=db.prepare(`INSERT INTO order_lines(id,header,source_row,code,position,active,rev,original,data,updated)
      VALUES(?,?,?,?,?,1,1,?,?,?)`),unit=db.prepare('INSERT INTO assembly_units(code,line) VALUES(?,?)');
    for(const [index,l] of data.orderItems.entries()){
      const id=randomUUID(),codes=cutCodes(l.cabinetCodes);
      const details=encode({j:{buyer,number:data.contractNo,code:l.productCode,name:l.itemName.trim(),cabinet:l._labels.cabinet.trim(),
        spec:l.spec.trim(),unit:l._labels.qtyUnit,qty:l.netQty,price:l.price,sheetPrice:l.sheetPrice,
        color:l._labels.color,packing:l._labels.packing,drawing:l.needsDrawing,subtotal:l.subtotal,job:l.job,internalCode:l.internalCode,
        purchaseNo:l.purchaseNo,itemCode:l.itemCode,delivery:l.deliveryAt,orderType:'成套订单'}});
      add.run(id,header,l._row,l.productCode,index+1,details,details,stamp);
      for(const code of codes)unit.run(code,id);
      event(db,args,id,data.contractNo,codes);
    }
    return;
  }
  const h=db.prepare("SELECT * FROM order_headers WHERE source=? AND status='active'").get(record);
  if(!h)fail(409,'未找到评审已通过的成套订单');
  const head={...JSON.parse(h.data),technicalOwner:data.technicalOwner,internalAt:data.internalAt,designedAt:data.designedAt,
    component:data.component||'',drawingDue:data.drawingDue,designedBy:data.designedBy};
  db.prepare('UPDATE order_headers SET source_rev=?,rev=rev+1,data=?,updated=? WHERE id=?').run(rev,encode(head),stamp,h.id);
  if(['assign','internalDone','designed'].includes(node.id))
    for(const l of db.prepare('SELECT id FROM order_lines WHERE header=?').all(h.id))event(db,args,l.id,data.contractNo,[]);
}

function postBatch(db,args,result,entered,ended){
  const {record,form,node,body,stamp,user}=args,{old,data,codes,line,source}=result;
  const internal=form===INTERNAL,issue=node.id==='start',release=body.action==='back'&&body.target==='start';
  const status=ended?'done':release?'returned':internal?'active':entered[0].node;
  if(old)db.prepare('UPDATE assembly_batches SET status=?,updated=? WHERE doc=?').run(status,stamp,record);
  else db.prepare('INSERT INTO assembly_batches(doc,kind,number,source,line,status,updated) VALUES(?,?,?,?,?,?,?)')
    .run(record,form,data.number,source,line,status,stamp);
  const claim=internal?
    db.prepare('UPDATE assembly_units SET internal=? WHERE line=? AND code=? AND internal IS NULL'):
    db.prepare('UPDATE assembly_units SET transfer=? WHERE line=? AND code=? AND transfer IS NULL AND internal=?');
  const releaseUnit=internal?
    db.prepare('UPDATE assembly_units SET internal=NULL WHERE line=? AND code=? AND internal=? AND transfer IS NULL'):
    db.prepare('UPDATE assembly_units SET transfer=NULL WHERE line=? AND code=? AND transfer=? AND received IS NULL');
  const receive=db.prepare('UPDATE assembly_units SET received=?,receiver=? WHERE line=? AND code=? AND transfer=? AND internal=? AND received IS NULL');
  for(const code of codes){
    let write;
    if(issue)write=internal?claim.run(record,line,code):claim.run(record,line,code,source);
    else if(release)write=releaseUnit.run(line,code,record);
    else if(!internal&&ended)write=receive.run(stamp,user.id,line,code,record,source);
    else continue;
    if(!write.changes)fail(409,'柜码归属或状态变化，请刷新后重试');
  }
  const l=db.prepare('SELECT * FROM order_lines WHERE id=? AND active=1').get(line);
  if(!l)fail(409,'成套订单行已变更');
  if(hasInternal(db)){
    if(internal&&ended)openInternalLine(db,args,data,codes,l);
    if(!internal)transferUnits(db,args,result,ended);
  }
  const counts=db.prepare('SELECT count(internal) ordered,count(transfer) transferred,count(received) received FROM assembly_units WHERE line=?').get(line);
  const before=JSON.parse(l.data),after={...before,assembly:counts};
  if(!internal&&ended){
    after.kit={...kitOverview(db,line),planDate:before.kit?.planDate||''};
    if(Number(after.kit.received)!==counts.received||counts.received>Number(after.j.qty))fail(409,'转收数量与柜码不符');
  }
  db.prepare('UPDATE order_lines SET data=?,rev=rev+1,updated=? WHERE id=?').run(encode(after),stamp,line);
  if(!db.prepare("UPDATE order_headers SET rev=rev+1,updated=? WHERE id=? AND status='active'").run(stamp,l.header).changes)
    fail(409,'成套合同不可用');
  event(db,args,line,data.number,codes,result.retrySender?'resend':body.action);
}

export function commitAssembly(db,result,args,entered,ended){
  try{
    const {form,node,body}=args;
    checkCrew(db,args,entered);
    if(form===A2){
      if(body.action==='submit'&&!['start','proof'].includes(node.id))postContract(db,args,result.data);
    }else postBatch(db,args,result,entered,ended);
  }catch(e){
    if(e.status)throw e;
    throw Object.assign(new Error('成套合同、柜码、转序和待办已整体回滚',{cause:e}),{status:503});
  }
}
