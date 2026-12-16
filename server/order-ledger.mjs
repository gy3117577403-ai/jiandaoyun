import {supplySnapshot} from './materials.mjs';
import {randomUUID} from 'node:crypto';
import Decimal from 'decimal.js';
import {jFields,fromHeader,sourceField,matchesFilter,checkOrderRule} from '../shared/order-rule.js';

const D=Decimal.clone({precision:64});
const id=prefix=>prefix+'_'+randomUUID();
const encode=JSON.stringify;
const text=v=>String(v??'');
const mainForm='a1-contract';
const invalid=message=>{throw Object.assign(new Error(message),{status:422,orderInput:true});};

export function installLedger(db){
  db.exec(`CREATE TABLE IF NOT EXISTS order_headers(
    id TEXT PRIMARY KEY, source TEXT NOT NULL UNIQUE REFERENCES records(id), contract_no TEXT NOT NULL UNIQUE,
    source_ver INTEGER NOT NULL, rule_ver INTEGER NOT NULL, source_rev INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active','suspended')), rev INTEGER NOT NULL,
    original TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS order_lines(
    id TEXT PRIMARY KEY, header TEXT NOT NULL REFERENCES order_headers(id), source_row TEXT NOT NULL,
    code TEXT NOT NULL, position INTEGER NOT NULL, active INTEGER NOT NULL CHECK(active IN(0,1)),
    rev INTEGER NOT NULL, original TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL,
    UNIQUE(header,source_row));
    CREATE UNIQUE INDEX IF NOT EXISTS order_codes ON order_lines(header,code) WHERE active=1;
    CREATE INDEX IF NOT EXISTS order_line_sort ON order_lines(header,active,position);
    CREATE TABLE IF NOT EXISTS order_runs(
    id INTEGER PRIMARY KEY, source TEXT NOT NULL, contract_no TEXT NOT NULL, source_rev INTEGER NOT NULL,
    rule_ver INTEGER NOT NULL, actor TEXT NOT NULL, stamp TEXT NOT NULL, action TEXT NOT NULL,
    status TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, removed INTEGER NOT NULL, message TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS order_run_source ON order_runs(source,id);
    CREATE TABLE IF NOT EXISTS order_changes(
    id INTEGER PRIMARY KEY, run INTEGER NOT NULL REFERENCES order_runs(id), entity TEXT NOT NULL, action TEXT NOT NULL,
    previous TEXT, current TEXT);
    CREATE INDEX IF NOT EXISTS order_history ON order_changes(run,id);`);
}

function log(db,event,status,counts,message){
  const {row,user,stamp,action,ruleVersion}=event;
  return db.prepare('INSERT INTO order_runs(source,contract_no,source_rev,rule_ver,actor,stamp,action,status,created,updated,removed,message) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(row.id,JSON.parse(row.body).contractNo||'',row.rev,ruleVersion,user.id,stamp,action,status,
      counts.created,counts.updated,counts.removed,message).lastInsertRowid;
}
export function reportOrderFailure(db,error){
  if(!error.orderFailure||db.isTransaction)return;
  // No request, attachments, comment or draft payload is persisted outside the failed transaction.
  try {log(db,error.orderFailure,'failed',{created:0,updated:0,removed:0},error.message);}
  catch {console.error('订单回滚后无法写入故障日志');}
}

export function approvedOrder(db,row,s,body){
  if(s.source?.flowVersion!=='V26'||!s.flow.parallel||!['active','done'].includes(row.phase)||body.contractAgreed!=='yes')return false;
  // 保存评审意见不能代替完成评审。撤回或退回到评审之前的分支同样无效。
  if(db.prepare("SELECT 1 FROM flow_tasks WHERE record=? AND status='open' AND node IN('start','proof','review')").get(row.id))return false;
  return db.prepare("SELECT status FROM flow_tasks WHERE record=? AND node='review' ORDER BY rowid DESC LIMIT 1").get(row.id)?.status==='done';
}

function mappedValue(schema,body,line,key,users){
  const src=fromHeader(key)?body:line, field=sourceField(schema,key);
  if(!field)invalid('映射来源已失效，请核对发布版本');
  const value=text(src[key]);
  if(field.type==='lookup')return text(src._labels?.[key]);
  if(key==='technicalOwner')return users.get(value)||'未指定';
  if(field.options?.length)return field.options.find(x=>x.id===value)?.label||value;
  if(key==='technicalOwnerName')return value||'未指定';
  if(key==='jingneng')return value||'京能';
  if(key==='assemblyOrder'||key==='sheetOrderType')return value||'外部订单';
  return value;
}

function mapLine(event,body,line,previous,users,index){
  const {rule,schema}=event;
  const data={};
  for(const f of jFields){
    const m=rule.mappings[f.id];
    const assign=m&&(!previous||m.update);
    const value=assign?mappedValue(schema,body,line,m.from,users):previous?.j[f.id]??'';
    data[f.id]=f.type==='日期'?value.slice(0,10):value;
    if(f.required&&!data[f.id].trim())invalid('第 '+index+' 行缺少「'+f.label+'」');
  }
  if(!previous&&!data.designPlan&&rule.mappings.designPlan&&rule.dateFallback&&data.planDate){
    const date=new Date(data.planDate+'T00:00:00Z');
    if(!Number.isFinite(+date)) invalid('计划日期格式无效');
    date.setUTCDate(date.getUTCDate()-3);
    data.designPlan=date.toISOString().slice(0,10);
  }
  const ordered=text(line.qty),canceled=text(line.canceledQty||'0');
  if(!data.code.trim()||!line._row||line.lineIdentity!==line._row) invalid('第 '+index+' 行的产品编码或来源行标识无效');
  try{
    const price=new D(data.price);
    if(!price.isFinite()||price.lt(0)||price.decimalPlaces()>2)invalid('单价精度不符');
    data.price=price.toFixed(2);
    const net=new D(ordered).minus(canceled), subtotal=price.times(net).toFixed(2);
    if(!net.isFinite()||net.lt(0)||new D(canceled).lt(0)||!net.eq(data.qty)||!new D(subtotal).eq(data.subtotal))
      invalid('数量或金额不一致');
  }catch{invalid('第 '+index+' 行数量、取消量或含税金额核对失败');}
  if(previous?.shipping?.planDate)data.shipPlan=previous.j.shipPlan;
  return {j:data,...(previous?.kit&&{kit:previous.kit}),...(previous?.shipping&&{shipping:previous.shipping}),...(previous?.stock&&{stock:previous.stock}),...(previous?.workshop&&{workshop:previous.workshop}),ordered,canceled,needsDrawing:line.needsDrawing||'',deliveryAt:line.deliveryAt||''};
}

const snapshotLine=(l,data)=>({sourceRow:l.source_row,position:l.position,active:!!l.active,...data});
const diff=(before,after)=>encode(before)!==encode(after);
function applyLedger(db,event){
  const {row,rule,schema,stamp,user,ruleVersion,action}=event;
  const b=JSON.parse(row.body);
  const oldHead=db.prepare('SELECT * FROM order_headers WHERE source=?').get(row.id);
  const approved=approvedOrder(db,row,schema,b);
  const ready=approved&&matchesFilter(rule,b)&&(rule.event!=='finished'||row.phase==='done');
  if(!ready&&(!oldHead||oldHead.status==='suspended')){
    if(event.manual)invalid('当前合同没有通过有效评审，或未命中已发布规则');
    return;
  }
  if(ready&&rule.event==='review'&&!event.manual&&!(event.node==='review'&&action==='submit')&&
    !(oldHead?.status==='suspended'&&action==='reactivate'))return;
  const valid=checkOrderRule({...schema,orderSync:rule},mainForm);
  if(valid.length)invalid(valid[0]);
  if(!b.contractNo||!Array.isArray(b.orderItems)||!b.orderItems.length) invalid('合同编号和订货明细不能为空');
  const header=oldHead?.id||id('ord');
  if(oldHead&&(oldHead.source_rev>row.rev||oldHead.contract_no!==b.contractNo||oldHead.rule_ver!==ruleVersion))
    invalid('合同号、版本或同步顺序不一致');
  const before=oldHead?JSON.parse(oldHead.data):null;
  const oldLines=db.prepare('SELECT * FROM order_lines WHERE header=? ORDER BY position,id').all(header);
  const protectedLines=new Set(oldHead?db.prepare(`SELECT DISTINCT d.line FROM design_lines d JOIN design_batches b ON b.id=d.batch
    WHERE b.header=? AND d.active=1`).all(oldHead.id).map(r=>r.line):[]);
  const planned=new Set(oldHead?db.prepare("SELECT line FROM production_lines p JOIN production_batches b ON p.doc=b.doc JOIN records r ON b.doc=r.id WHERE b.header=? AND r.phase<>'stopped'").all(oldHead.id).map(r=>r.line):[]);
  const shipping=new Set(oldHead?db.prepare(`SELECT line FROM shipping_holds x JOIN shipping_docs d ON d.doc=x.doc WHERE d.header=?
    UNION SELECT line FROM shipping_entries x JOIN shipping_docs d ON d.doc=x.doc WHERE d.header=?`).all(header,header).map(x=>x.line):[]);
  if(shipping.size&&!ready)invalid('已有发货占用或实发流水，不能挂起订单');
  if(planned.size&&!ready)invalid('已有生效的生产计划，不能直接移除或挂起来源订单');
  const changes=[],counts={created:0,updated:0,removed:0};
  const former=new Map(oldLines.map(l=>[l.source_row,l]));
  const codes=new Map(oldLines.filter(l=>l.active).map(l=>[l.code,l]));
  const users=new Map(user.directory.map(p=>[p.id,p.name]));
  const rowIds=new Set(b.orderItems.map(l=>l._row));
  const seen=new Set(),kept=new Set(),writes=[];
  let total=new D(0),ordered=new D(0),canceled=new D(0);
  if(ready){
    if(rowIds.size!==b.orderItems.length)invalid('来源行标识重复');
    for(const [i,line] of b.orderItems.entries()){
      const code=line.productCode;
      if(seen.has(code))invalid('合同内存在重复产品编码');
      seen.add(code);
      // 同一来源行优先，防止排序后产品编码互换造成串行。仅旧行已消失时按同合同产品编码接续。
      const match=codes.get(code);
      const prev=former.get(line._row)||(!rowIds.has(match?.source_row)?match:null);
      if(prev&&kept.has(prev.id))invalid('有多条明细对应同一个订单行');
      const was=prev?JSON.parse(prev.data):null;
      const data=mapLine(event,b,line,was,users,i+1);
      if(prev&&shipping.has(prev.id)&&(prev.source_row!==line._row||['number','code','combinedKey','name','cabinet','spec','unit','qty','price'].some(k=>data.j[k]!==was.j[k])))
        invalid('订单行已有发货占用或流水，不能直接修改产品、数量或单价');
      if(prev&&planned.has(prev.id)&&(prev.source_row!==line._row||['number','code','combinedKey','name','cabinet','spec','unit','qty'].some(k=>data.j[k]!==was.j[k])))
        invalid('该订单行已有生产计划，不允许直接修改数量或产品标识');
      if(prev&&protectedLines.has(prev.id)&&(prev.source_row!==line._row||
         ['code','combinedKey','name','cabinet','spec','color','job','purchaseNo','unit','delivery'].some(k=>data.j[k]!==was.j[k])||
         data.needsDrawing!==was.needsDrawing||Number(data.j.qty)<=0&&Number(was.j.qty)>0))
        invalid('第 '+(i+1)+' 行已有关联设计记录，请先退回相关设计确认再变更');
      const next={id:prev?.id||id('item'),source_row:line._row,position:i+1,active:1};
      kept.add(next.id);
      total=total.plus(data.j.subtotal);ordered=ordered.plus(data.ordered);canceled=canceled.plus(data.canceled);
      const old=prev?snapshotLine(prev,was):null, current=snapshotLine(next,data);
      if(diff(old,current)){
        changes.push([next.id,!prev?'create':prev.active?'change':'restore',old,current]);
        counts[prev?'updated':'created']++;
        writes.push({next,prev,data});
      }
    }
    if(!total.eq(b.contractTotal))invalid('订单行小计之和与合同金额不一致');
  }
  const status=ready?'active':'suspended';
  const state=ready?{
    number:b.contractNo,sourceQuote:b.quoteRef||'',buyer:b.buyer,supplier:b.supplier,owner:b.salesManager,
    signed:b.signedAt,registered:b.registeredAt,urgency:b.urgency,description:b.description,
    ordered:ordered.toFixed(),canceled:canceled.toFixed(),qty:ordered.minus(canceled).toFixed(),
    total:total.toFixed(2),count:seen.size,phase:row.phase,fulfillment:null,
    ...(schema.materialRule?.progress&&supplySnapshot(b)),
  }:{...before,phase:row.phase};
  if(!oldHead||oldHead.status!==status||diff(before,state)){
    changes.unshift([header,!oldHead?'create':!ready?'suspend':oldHead.status!=='active'?'restore':'change',
      before&&{...before,status:oldHead.status},{...state,status}]);
  }
  const retire=oldLines.filter(l=>l.active&&!kept.has(l.id));
  if([...shipping].some(id=>!kept.has(id)))invalid('不能移除已申请或已发货的订单行');
  if([...planned].some(id=>!kept.has(id)))invalid('不允许直接移除已下单的生产明细');
  if(ready&&[...protectedLines].some(id=>!kept.has(id)))invalid('请先退回对应设计确认再移除订单行');
  for(const l of retire){
    const snapshot=snapshotLine(l,JSON.parse(l.data));
    changes.push([l.id,ready?'retire':'suspend',snapshot,{...snapshot,active:false}]);
    counts.removed++;
  }
  const rev=(oldHead?.rev||0)+(changes.length?1:0);
  if(!oldHead){
    db.prepare('INSERT INTO order_headers VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(header,row.id,b.contractNo,row.ver,ruleVersion,row.rev,status,rev,encode(state),encode(state),stamp,stamp);
  }else if(changes.length||oldHead.source_rev!==row.rev){
    db.prepare('UPDATE order_headers SET source_rev=?,status=?,rev=?,data=?,updated=? WHERE id=?')
      .run(row.rev,status,rev,encode(state),stamp,header);
  }
  // A reorder can exchange two live product codes. Release both before any reassignment.
  const deactivate=db.prepare('UPDATE order_lines SET active=0 WHERE id=?');
  for(const {prev,data} of writes)if(prev?.active&&prev.code!==data.j.code)deactivate.run(prev.id);
  const retireRow=db.prepare('UPDATE order_lines SET active=0,rev=rev+1,updated=? WHERE id=?');
  for(const l of retire)retireRow.run(stamp,l.id);
  const insert=db.prepare('INSERT INTO order_lines VALUES(?,?,?,?,?,1,1,?,?,?)');
  const update=db.prepare('UPDATE order_lines SET source_row=?,code=?,position=?,active=1,rev=rev+1,data=?,updated=? WHERE id=?');
  for(const {next:l,prev,data} of writes){
    const json=encode(data);
    if(prev)update.run(l.source_row,data.j.code,l.position,json,stamp,l.id);
    else insert.run(l.id,header,l.source_row,data.j.code,l.position,json,json,stamp);
  }
  const message=!ready?'原评审已失效或不再满足条件，已暂停有效行':changes.length?'订单已同步':'核对一致，无需改写';
  const run=log(db,event,changes.length?'done':'same',counts,message);
  const audit=db.prepare('INSERT INTO order_changes(run,entity,action,previous,current) VALUES(?,?,?,?,?)');
  for(const [entity,op,old,current] of changes)audit.run(run,entity,op,old?encode(old):null,encode(current));
  return {header,rev,run,status,...counts,message};
}

export function syncOrder(db,args){
  if(args.row.form!==mainForm||!args.rule?.enabled)return;
  if(!db.isTransaction)throw Error('订单写入必须位于合同事务中');
  try{return applyLedger(db,args);}
  catch(cause){
    const msg=cause.orderInput?cause.message:'台账写入失败，请管理员检查存储和执行日志';
    const error=new Error('订单同步失败，本次操作已回滚。'+msg);
    error.status=cause.orderInput?422:503;
    error.orderFailure=args;
    throw error;
  }
}
