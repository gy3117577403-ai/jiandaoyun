import {KIT_PLAN,KIT_IN,KIT_OUT,KIT_SHIP,codeList} from '../shared/kit.js';
import {businessTime} from '../shared/participants.js';
import {hasAssembly} from './a2-state.mjs';
import {kitReceipts} from './kit-receipts.mjs';
import {qty} from './shipping-balances.mjs';
import {fail} from './store.mjs';

const distinct=items=>[...new Set(items)];
const identical=(x,y)=>x.length===y.length&&x.every(k=>y.includes(k));
const reference=(db,code)=>db.prepare('SELECT * FROM kit_cabinets WHERE code=?').get(code);
function assignReceipt(db,args,data,codes,ref){
  const receipt=kitReceipts(db).find(r=>r.key===ref);
  if(!receipt)fail(409,'请选择一行已完成的钣金转收记录');
  if(receipt.assembly){
    if(!receipt.designed)fail(409,'须先确认成套设计完成');
    if(codes.some(k=>!receipt.codes.includes(k)))fail(409,'柜码不在该 C3 转序收货批次内');
    if(['contract','product','name','spec','cabinet','customer'].some(k=>data[k]!==receipt[k]))
      fail(409,'成套合同、产品及需方必须与 C3 转序行一致');
  }else if(hasAssembly(db)){
    const reserved=db.prepare('SELECT 1 FROM assembly_units WHERE code=?');
    if(codes.some(k=>reserved.get(k))||db.prepare("SELECT 1 FROM order_headers h JOIN records r ON r.id=h.source WHERE r.form='a2-assembly' AND h.contract_no=?").get(data.contract))
      fail(409,'A2 合同和柜码只能通过 C3 转序投产，不能改走 C1');
  }
  if(args.row&&args.previous._kitRef!==ref)fail(409,'退回重提不可更换原转收行');
  const used=db.prepare('SELECT COUNT(*) n FROM kit_cabinets c JOIN kit_docs d ON d.doc=c.plan WHERE d.source=? AND c.line=?')
    .get(receipt.doc,receipt.line).n;
  if(qty(receipt.received).minus(used).lt(codes.length))fail(409,'超过该转收行剩余可下单数量，请重新核对');
  if(codes.some(k=>reference(db,k)))fail(409,'柜子编码已被占用，请更换重复的编码');
  for(const p of db.prepare(`SELECT DISTINCT r.body FROM kit_docs d JOIN records r ON r.id=d.doc
      WHERE d.kind=? AND d.contract=? AND d.status<>'returned'`).iterate(KIT_PLAN,data.contract)){
    const other=JSON.parse(p.body);
    if(other.customer!==data.customer)fail(409,'同一成套合同的需方不一致');
    if(other.product===data.product&&['name','cabinet','spec','unit'].some(k=>other[k]!== (k==='unit'?receipt.unit:data[k])))
      fail(409,'同一成套产品编码的名称、柜型、规格或单位不一致');
  }
  data._kitRef=receipt.key;
  for(const k of ['receipt','sheetOrder','sheetProduct','receivedAt','received','unit','job','purchaseNo','internalCode','itemCode'])
    data[k]=receipt[k]||'';
  return {source:receipt.doc,line:receipt.line};
}

export function resolveSource(db,args,data,codes,ref){
  const {form}=args;
  if(form===KIT_PLAN)return assignReceipt(db,args,data,codes,ref);
  const rows=codes.map(k=>reference(db,k));
  if(rows.some(r=>!r))fail(409,'柜码不存在或已退回，请核对实物');
  const required=form===KIT_IN?'packed':form===KIT_OUT?'held':'stock';
  if(rows.some(r=>r.stage!==required))fail(409,'柜子状态已变更或已被其他单据占用，请重新核对');
  if(distinct(rows.map(r=>r.contract)).length!==1)fail(422,'一张单据只能选择同一成套合同的柜子');
  const bodies=new Map();
  for(const r of rows)if(!bodies.has(r.plan))bodies.set(r.plan,JSON.parse(db.prepare('SELECT body FROM records WHERE id=?').get(r.plan).body));
  const first=rows[0];
  data.contract=first.contract;
  data.customer=bodies.get(first.plan).customer;
  data.product=distinct(rows.map(r=>r.product)).join('、');
  if(form===KIT_SHIP){
    if(args.row&&args.previous.contract!==data.contract)fail(409,'重提时不能更换成套合同');
    if(rows.some(r=>!r.received||r.posted||r.shipping||!bodies.get(r.plan).inspectAt||!bodies.get(r.plan).packAt))
      fail(409,'仅可申请已检验、已包装并且可用的成套柜');
    const grouped=new Map();
    for(const r of rows){
      const m=bodies.get(r.plan);
      if(!grouped.has(r.product))grouped.set(r.product,{m,units:[]});
      grouped.get(r.product).units.push(r.code);
    }
    data.manifest=[...grouped.values()].map(({m,units})=>[m.product,m.name,m.cabinet,m.spec,units.length+' '+m.unit,units.join('、')].join(' · ')).join('\n');
  }
  if(form===KIT_OUT){
    if(args.row&&args.previous._kitRef!==ref)fail(409,'重提时不能更换来源发货单');
    if(!ref||rows.some(r=>r.shipping!==ref||r.outbound||!r.received||r.posted))fail(409,'柜子不属于该发货单或已经核对');
    const ship=db.prepare('SELECT d.number,r.body FROM kit_docs d JOIN records r ON r.id=d.doc WHERE d.doc=? AND d.kind=? AND d.status=?')
      .get(ref,KIT_SHIP,'ready');
    if(!ship||!identical(codes,codeList(JSON.parse(ship.body).codes)))fail(409,'须在物流安排完成后按发货单核对完整柜码，不能漏扫或替换');
    data._kitRef=ref;data.shipment=ship.number;
    data.warehouse=distinct(rows.map(r=>r.warehouse)).join('、');
    return {source:ref};
  }
  return {};
}

function stepUnit(before,args,result,progress,code){
  const {form,record,stamp,body,node}=args;
  const {action,status}=progress,{data}=result;
  const at=businessTime(stamp),back=body.action==='back';
  const stale=()=>fail(409,'柜码 '+code+' 状态或来源已变更，未保存任何变动');
  if(action==='kitPlan'){
    if(before)stale();
    return {code,plan:record,line:result.line,contract:data.contract,product:data.product,stage:'assemble'};
  }
  if(!before)stale();
  if(form===KIT_PLAN){
    if(before.plan!==record||before.stage!==node.id||before.inbound)stale();
    if(status==='returned')return null;
    return {...before,stage:status==='done'?'packed':status};
  }
  if(form===KIT_IN){
    if(action==='kitHoldIn'){
      if(before.stage!=='packed'||before.inbound)stale();
      return {...before,stage:'inbound',inbound:record};
    }
    if(before.inbound!==record||before.stage!=='inbound')stale();
    return back?{...before,stage:'packed',inbound:null}:
      {...before,stage:'stock',warehouse:data.warehouse,received:at};
  }
  if(form===KIT_OUT){
    if(before.shipping!==result.source||before.posted)stale();
    if(action==='kitCheck'){
      if(before.stage!=='held'||before.outbound)stale();
      return {...before,stage:'checking',outbound:record};
    }
    if(before.stage!=='checking'||before.outbound!==record)stale();
    return back?{...before,stage:'held',outbound:null}:
      {...before,stage:'cleared',checked:at};
  }
  if(action==='kitReserve'){
    if(before.shipping||before.posted||before.stage!=='stock')stale();
    return {...before,stage:'held',shipping:record};
  }
  if(before.shipping!==record)stale();
  if(back&&before.outbound&&!before.posted)
    fail(409,'已有成套出库核对单，不能越过仓库核对退回物流或更换柜码');
  if(action==='kitRelease'){
    if(before.posted||before.outbound)stale();
    return {...before,stage:'stock',shipping:null};
  }
  if(action==='kitPost'){
    if(before.posted||before.stage!=='cleared'||!before.checked||!before.outbound)fail(409,'请先由成套仓管完成出库核对，尚未扣减库存');
    return {...before,stage:'posted',posted:data.postedAt};
  }
  if(action==='kitDeliver'){
    if(!before.posted||before.delivered)stale();
    return {...before,stage:'delivered',delivered:data.deliveredAt};
  }
  if(action==='kitCorrect'){
    if(!before.posted||before.posted!==data.postedAt)stale();
    return {...before,stage:'posted',delivered:null};
  }
  return before;
}

export function moveUnits(db,args,result,step){
  const lines=[];
  const {record,user,row,stamp}=args;
  const event=db.prepare(`INSERT INTO kit_events(doc,rev,code,line,action,actor,stamp,before_state,after_state,number,contract)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const insert=db.prepare('INSERT INTO kit_cabinets(code,plan,line,contract,product,stage,updated) VALUES(?,?,?,?,?,?,?)');
  const update=db.prepare(`UPDATE kit_cabinets SET stage=?,inbound=?,warehouse=?,received=?,shipping=?,outbound=?,
    checked=?,posted=?,delivered=?,updated=? WHERE code=? AND plan=? AND stage=?`);
  const drop=db.prepare('DELETE FROM kit_cabinets WHERE code=? AND plan=? AND stage=?');
  for(const code of result.codes){
    const b=reference(db,code),a=stepUnit(b,args,result,step,code);
    const line=(b||a).line;
    if(!b)insert.run(a.code,a.plan,line,a.contract,a.product,a.stage,stamp);
    else if(a!==b){
      const write=a?update.run(a.stage,a.inbound,a.warehouse,a.received,a.shipping,a.outbound,
        a.checked,a.posted,a.delivered,stamp,b.code,b.plan,b.stage):drop.run(b.code,b.plan,b.stage);
      if(!write.changes)fail(409,'柜码状态已变化，请刷新后重试');
    }
    event.run(record,(row?.rev||0)+1,code,line,step.action,user.id,stamp,b?.stage||'',a?.stage||'',result.data.number,result.data.contract);
    lines.push(line);
  }
  return lines;
}
