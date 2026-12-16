import {matchesFilter} from '../shared/order-rule.js';
import {reportOrderFailure,syncOrder,approvedOrder} from './order-ledger.mjs';
import {getRecord,transaction,formRow,version,fail,now} from './store.mjs';

const FORM='a1-contract';
function context(db,id){
  const row=getRecord(db,id);
  if(row.form!==FORM)fail(404,'没有这份 A1 合同');
  const schema=version(db,FORM,row.ver);
  const head=db.prepare('SELECT * FROM order_headers WHERE source=?').get(id);
  const legacy=schema.orderSync===undefined;
  const ruleVersion=legacy?(head?.rule_ver||formRow(db,FORM).published):row.ver;
  const rule=version(db,FORM,ruleVersion).orderSync;
  const body=JSON.parse(row.body);
  const ready=approvedOrder(db,row,schema,body);
  const qualifies=ready&&rule?.enabled&&matchesFilter(rule,body)&&(rule.event!=='finished'||row.phase==='done');
  const canImport=legacy&&!head&&row.phase==='done'&&!!qualifies;
  const canSync=!legacy&&!!rule?.enabled&&(!!qualifies||head?.status==='active');
  return {row,schema,head,rule,ruleVersion,canImport,canSync,legacy};
}
function detail(db,id) {
  const {row,head,ruleVersion,canImport,canSync,legacy,rule}=context(db,id);
  const lines=head?db.prepare('SELECT * FROM order_lines WHERE header=? ORDER BY active DESC,position,id').all(head.id):[];
  const runs=db.prepare('SELECT * FROM order_runs WHERE source=? ORDER BY id DESC LIMIT 80').all(row.id);
  return {record:row.id,rev:row.rev,number:JSON.parse(row.body).contractNo,sourceVersion:row.ver,
    ruleVersion,legacy,enabled:!!rule?.enabled,canImport,canSync,runs,
    header:head&&{id:head.id,rev:head.rev,status:head.status,sourceRev:head.source_rev,
      created:head.created,updated:head.updated,original:JSON.parse(head.original),data:JSON.parse(head.data)},
    lines:lines.map(l=>({id:l.id,row:l.source_row,rev:l.rev,active:!!l.active,position:l.position,
      original:JSON.parse(l.original),data:JSON.parse(l.data)}))};
}
export function registerOrderAdmin(app,db,admin){
  app.get('/api/order-sync/runs',admin,(req,res)=>{
    const onlyFailures=req.query.status==='failed';
    const before=Number(req.query.before)||Number.MAX_SAFE_INTEGER;
    const logs=db.prepare("SELECT * FROM order_runs WHERE id<? AND (?=0 OR status='failed') ORDER BY id DESC LIMIT 51").all(before,Number(onlyFailures));
    res.json({rows:logs.slice(0,50),more:logs.length>50});
  });
  app.get('/api/order-sync/runs/:run',admin,(req,res)=>{
    const run=db.prepare('SELECT * FROM order_runs WHERE id=?').get(req.params.run);
    if(!run)fail(404,'执行日志不存在');
    const changes=db.prepare('SELECT * FROM order_changes WHERE run=? ORDER BY id').all(run.id)
      .map(c=>({entity:c.entity,action:c.action,previous:JSON.parse(c.previous),current:JSON.parse(c.current)}));
    res.json({run,changes});
  });
  app.get('/api/order-sync/records/:id',admin,(req,res)=>res.json(detail(db,req.params.id)));
  app.post('/api/order-sync/records/:id',admin,(req,res)=>{
    try{
      const result=transaction(db,()=>{
        const x=context(db,req.params.id);
        if(x.row.rev!==req.body.rev||req.body.ruleVersion!==x.ruleVersion||req.body.headerRev!==(x.head?.rev||0))
          fail(409,'合同、同步规则或台账已更新，请重新打开核对');
        if(!(x.canImport&&req.body.action==='backfill')&&!(x.canSync&&req.body.action==='reconcile'))
          fail(409,'只允许补录已完成且未入账的旧合同，或按本单生效规则重新核对');
        return syncOrder(db,{...x,action:req.body.action,user:req.user,stamp:now(),manual:true});
      });
      res.json(result);
    }catch(e){reportOrderFailure(db,e);throw e;}
  });
}
