import { createHash } from 'node:crypto';
import { grants, permitsField } from './policy.mjs';
import { findQuotes } from './quote-work.mjs';
import { authenticate } from './accounts.mjs';
import { operation } from './quote-audit.mjs';
import { fail, transaction } from './store.mjs';
import { businessTime } from '../shared/participants.js';
import { phases, queues } from '../shared/quote-work.js';
import { access } from '../shared/model.js';

const fields = [
  ['number','报价编号',20],['project','项目名称',30],['customer','客户全称',30],['rep','所属业务员',17],
  ['amount','报价金额（元）',19],['node','当前节点',17],['assigned','当前负责人',23],
  ['deadline','截止时间',24],['urgency','时限状态',15],['status','流程状态',16],
  ['submitted','首次提交时间',24],['updated','更新时间',24],
];
const date=stamp=>stamp ? businessTime(stamp).replace('T',' ') : null;

// Workbench data and the groups that explicitly grant detail export must
// BOTH allow a value. A dashboard export grant is unrelated.
function dataset(db,u,query,stamp) {
  const byRecord=new Map();
  const data=findQuotes(db,u,query,stamp,(row,r,s,ctx)=>{
    const groups=grants(u,'quote',s,'recordExport',ctx.relation);
    if (!groups.length) return;
    const field=id=>{
      const f=s.fields.find(f=>f.id===id);
      return !!f && access(s,ctx.node,f)!=='hide' && permitsField(groups,id,ctx.nodeAllows(f));
    };
    const meta=id=>ctx.metadata(id) && permitsField(groups,id,ctx.relation.related);
    const values={}, allow=(key,allowed,v)=>{if(allowed) values[key]=v ?? null;};
    allow('number',field('quoteNo'),row.number);
    allow('project',field('project'),row.project);
    allow('customer',field('customer'),row.customer);
    allow('rep',field('owner'),row.rep);
    allow('amount',field('offer'),row.amount==null || row.amount==='' ? null : Number(row.amount));
    const task=meta('sysTask');
    allow('node',task,row.node);
    allow('assigned',task,row.assigned);
    const limit=s.flow.nodes.find(n=>n.id===r.node)?.deadline;
    const timed=task && (limit?.mode!=='field' || field(limit.field));
    allow('deadline',timed,date(row.deadline));
    allow('urgency',timed,row.urgency ? queues[row.urgency] : row.deadline ? '时限内' : null);
    allow('status',meta('sysPhase'),(row.phase==='done' && !field('result')) || !task ? phases[row.phase] : row.status);
    allow('submitted',meta('sysSubmitted'),date(row.submitted));
    allow('updated',meta('sysUpdated'),date(row.updated));
    if (Object.values(values).some(v=>Array.isArray(v) ? v.length : v!=null)) byRecord.set(r.id,{rev:r.rev,values});
  });
  if (!data.canExport) fail(403,'没有导出报价明细权限');
  const rows=[];
  for (const {id} of data.rows) {
    const item=byRecord.get(id);
    if (!item) continue;
    const v=item.values;
    if (v.rep) v.rep=data.reps[v.rep] || null;
    if (v.assigned) v.assigned=v.assigned.map(x=>data.handlers[x]).filter(Boolean).join('、');
    rows.push({id,...item});
  }
  const columns=fields.filter(([key])=>rows.some(r=>Object.hasOwn(r.values,key)));
  const signature=createHash('sha256').update(JSON.stringify([u.id,query,rows])).digest('hex');
  const preview={signature,matched:data.rows.length,count:rows.length,columns:columns.map(c=>c[1])};
  return {rows,columns,preview};
}

async function workbook({rows,columns}) {
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('报价查询',{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=columns.map(([key,header,width])=>({key,header,width}));
  sheet.autoFilter={from:{row:1,column:1},to:{row:rows.length+1,column:columns.length}};
  const header=sheet.getRow(1);
  header.height=26;
  header.eachCell(c=>{
    c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF403D85'}};
    c.font={bold:true,color:{argb:'FFFFFFFF'}};
  });
  for (const {values} of rows) {
    const line=sheet.addRow(columns.map(([key])=>values[key] ?? null));
    line.height=22;
    line.eachCell(c=>{
      c.alignment={vertical:'middle'};
      if (typeof c.value==='number') c.numFmt='#,##0.00';
      else if (typeof c.value==='string') c.numFmt='@';
      if (line.number%2===0) c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF2F4FB'}};
    });
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

export function registerWorkExport(app,db,clock) {
  app.post('/api/quote-work/export/preview',(req,res)=>
    res.json(dataset(db,req.user,req.body?.query,clock()).preview));
  app.post('/api/quote-work/export',async(req,res)=>{
    const {query,signature}=req.body || {};
    const check=(user,stamp)=>{
      const result=dataset(db,user,query,stamp);
      if (!result.rows.length) fail(403,'当前查询没有可导出的报价');
      if (result.preview.signature!==signature) fail(409,'查询结果或权限已变化，请重新预览');
      return result;
    };
    const data=check(req.user,clock());
    const bytes=await workbook(data);
    // Workbook creation is async. Recheck after that gap, before serving a file.
    const stamp=clock();
    transaction(db,()=>{
      const current=authenticate(db,req);
      if (!current || current.id!==req.user.id) fail(401,'请重新登录');
      const {preview}=check(current,stamp);
      operation(db,current,stamp.toISOString(),'export',{count:preview.count,columns:preview.columns,
        tab:queues[query.tab || 'all'],filters:Object.keys(query).filter(k=>!['picker','tab','page','sort'].includes(k) && query[k])});
    });
    const filename='报价查询-'+businessTime(stamp).slice(0,10)+'.xlsx';
    res.set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(filename))
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(bytes);
  });
}
