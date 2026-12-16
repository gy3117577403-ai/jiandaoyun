import {internalProgress,hasInternal} from './internal-sheet.mjs';
import {A2,INTERNAL,C3,assemblyForms} from '../shared/assembly.js';
import {recordContext,version,visibleTasks,fail} from './store.mjs';
import {grants,rowAccess} from './policy.mjs';
import {liveForm,canCreate} from './kit-state.mjs';

export const hasAssembly=db=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assembly_units'").get();

function loadUnits(db,line,header){
  const progress=internalProgress(db,line);
  const waiting=new Set(db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_jobs'").get()?db.prepare("SELECT payload FROM suite_jobs WHERE line=? AND kind='direct' AND status='open'").all(line).flatMap(x=>JSON.parse(x.payload).codes.normalize('NFKC').toUpperCase().split(/[\s,，、;；]+/)):[]);
  const direct=new Set(db.prepare("SELECT 1 FROM sqlite_master WHERE name='suite_moves'").get()?db.prepare("SELECT code FROM suite_moves WHERE line=? AND kind='direct' GROUP BY code HAVING COUNT(*)>(SELECT COUNT(*) FROM suite_moves r WHERE r.line=? AND r.code=suite_moves.code AND r.kind='return')").all(line,line).map(x=>x.code):[]);
  return db.prepare(`SELECT u.*,i.number internalNo,i.status internalStatus,t.number transferNo,t.status transferStatus,
      c.stage,p.number planNo,s.number shipNo,c.posted,c.delivered
    FROM assembly_units u LEFT JOIN assembly_batches i ON i.doc=u.internal
      LEFT JOIN assembly_batches t ON t.doc=u.transfer
      LEFT JOIN kit_cabinets c ON c.code=u.code AND c.line=u.line
      LEFT JOIN kit_docs p ON p.doc=c.plan LEFT JOIN kit_docs s ON s.doc=c.shipping
    WHERE u.line=? ORDER BY u.rowid`).all(line).map(u=>({...u,...progress?.get(u.code),state:waiting.has(u.code)?'directPending':direct.has(u.code)?'direct':header.component?'component':u.stage?u.stage:
      u.received?(header.designedAt?'released':'waiting'):u.transfer?(u.transferStatus==='receive'?'receiving':'sending'):
        u.internal?(u.internalStatus==='done'?(progress?progress.get(u.code)?.sheetState||'processing':'ready'):'processing'):'open'}));
}

function canRead(ctx,key){return ['read','edit'].includes(ctx.node.permissions[key])}
function contractLines(db,user,row,ctx,s){
  if(!grants(user,A2,s,'summary',rowAccess({...row,assigned:ctx.canAct?'user:'+user.id:null},user)).length||
    !['contractNo','orderItems','productCode','cabinetCodes','netQty','itemName','cabinet','spec','buyer'].every(k=>canRead(ctx,k)))return [];
  const h=db.prepare("SELECT * FROM order_headers WHERE source=? AND status='active'").get(row.id);
  if(!h)return [];
  const head=JSON.parse(h.data);
  return db.prepare('SELECT * FROM order_lines WHERE header=? AND active=1 ORDER BY position').all(h.id).map(l=>{
    const {j,kit}=JSON.parse(l.data),units=loadUnits(db,l.id,head);
    const owner=head.technicalOwner||'';
    return {id:l.id,source:row.id,contractNo:h.contract_no,productCode:l.code,itemName:j.name,spec:j.spec,cabinet:j.cabinet,
      customer:j.buyer,quantity:Number(j.qty),deliveryAt:canRead(ctx,'deliveryAt')?j.delivery:'',
      ...(canRead(ctx,'price')&&canRead(ctx,'subtotal')&&{price:j.price,subtotal:j.subtotal}),
      ...(canRead(ctx,'sheetPrice')&&{sheetPrice:j.sheetPrice}),
      technicalOwner:owner,designedAt:head.designedAt,internalAt:head.internalAt,units,kit:kit||{},
      component:head.component||'',drawingDue:head.drawingDue,designedBy:head.designedBy,
      ...Object.fromEntries(['color','packing','job','internalCode','purchaseNo','itemCode'].filter(k=>canRead(ctx,k)).map(k=>[k,j[k]])),
      unit:canRead(ctx,'qtyUnit')?j.unit:'',urgency:canRead(ctx,'urgency')?head.urgency:'',
      ordered:units.filter(u=>u.internal).length,received:units.filter(u=>u.received).length,
      transferred:units.filter(u=>u.transfer).length,ready:units.filter(u=>u.state==='released').length};
  });
}
function getRows(db,user,forms,collect=true){
  const records=[],lines=[];
  for(const f of forms){
    for(const row of db.prepare('SELECT * FROM records WHERE form=? ORDER BY updated DESC').iterate(f)){
      const schema=version(db,f,row.ver),ctx=recordContext(row,schema,user,{db});
      if(!ctx||!ctx.metadata('sysPhase')||!ctx.metadata('sysTask'))continue;
      if(f===A2)lines.push(...contractLines(db,user,row,ctx,schema));
      if(!collect)continue;
      const data=JSON.parse(row.body),read=k=>canRead(ctx,k)?data[k]:undefined;
      records.push({id:row.id,form:f,phase:row.phase,updated:row.updated,
        number:read(f===A2?'contractNo':'number'),contractNo:read('contractNo'),internalNo:read('internalNo'),
        customer:f===A2?(read('buyer')?data._labels?.buyer:''):read('customer'),productCode:read('productCode'),
        codes:read('codes'),tasks:visibleTasks(ctx,schema,data,user)});
    }
  }
  return {records:records.sort((a,b)=>b.updated.localeCompare(a.updated)),lines};
}

export function assemblyOptions(db,user,form,schema){
  if(![INTERNAL,C3].includes(form)||!canCreate(db,user,form,schema))fail(403,'没有发起该成套业务的权限');
  const options=new Map(),internal=form===INTERNAL;
  for(const l of getRows(db,user,[A2],false).lines){
    if(internal&&l.technicalOwner!==user.id)continue;
    for(const u of l.units){
      if(internal?u.state!=='open':u.state!=='ready')continue;
      const ref=internal?l.id:u.internal;
      if(!options.has(ref)){
        const snapshot=db.prepare('SELECT l.data,h.data head FROM order_lines l JOIN order_headers h ON h.id=l.header WHERE l.id=?').get(l.id);
        const {j}=JSON.parse(snapshot.data),h=JSON.parse(snapshot.head);
        const sourceQty=internal?l.quantity:l.units.filter(v=>v.internal===ref).length;
        options.set(ref,{ref,line:l.id,source:internal?l.source:u.internal,contractNo:l.contractNo,
          productCode:l.productCode,itemName:l.itemName,spec:u.sheetSpec||l.spec,cabinet:l.cabinet,customer:l.customer,
          businessOwner:h.businessOwner,description:h.description,sourceQty:String(sourceQty),
          allocated:String(internal?l.ordered:l.units.filter(v=>v.internal===ref&&v.transfer).length),
          urgency:h.urgency==='rush'?'加急':'常规',delivery:j.delivery,color:j.color||'',unit:j.unit,
          drawing:j.drawing==='yes'?'需要':'不需要',job:j.job,purchaseNo:j.purchaseNo,itemCode:j.itemCode,internalCode:j.internalCode,
          sheetPrice:j.sheetPrice,...(internal?{supplierName:h.supplierName,taxPrice:j.price}:{internalNo:u.internalNo}),codes:[]});
      }
      options.get(ref).codes.push(u.code);
    }
  }
  return [...options.values()];
}

export function assemblyDesk(db,user){
  const forms=assemblyForms.filter(f=>grants(user,f,liveForm(db,f),'read').length);
  if(!forms.length)fail(403,'没有成套订单查看权限');
  const create=forms.filter(f=>canCreate(db,user,f));
  const {records,lines}=getRows(db,user,forms);
  const visible=new Set(lines.map(l=>l.id));
  const events=visible.size?db.prepare('SELECT * FROM assembly_events ORDER BY id DESC').all()
    .filter(e=>visible.has(e.line)).map(e=>({...e,codes:JSON.parse(e.codes)})):[];
  return {forms,create,records,lines,events,internal:hasInternal(db)};
}
