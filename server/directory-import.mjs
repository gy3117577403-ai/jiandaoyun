import { createHash } from 'node:crypto';
import { directoryKinds, directoryFields, memberKeys } from '../shared/quote-directory.js';
import { newKey, now, transaction, fail } from './store.mjs';
import { principal, isAdmin } from './accounts.mjs';

const norm=x=>String(x||'').trim().normalize('NFKC').toLowerCase();
const validate=k=>{ if(!Object.hasOwn(directoryKinds,k)) fail(404,'未知的资料类型'); };
const signature=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function parse(kind,encoded) {
  if(typeof encoded!=='string'||encoded.length>2800000) fail(422,'请选择不超过 2 MB 的 xlsx 文件');
  const Excel=(await import('exceljs')).default;
  const book=new Excel.Workbook();
  try {await book.xlsx.load(Buffer.from(encoded,'base64'),{ignoreNodes:['dataValidations','drawing','conditionalFormatting']});}
  catch{fail(422,'Excel 读取失败，请下载模板填写后重试');}
  const sheet=book.worksheets[0], keys=Object.keys(directoryFields[kind]);
  if(book.worksheets.length!==1 || !sheet || sheet.rowCount>501 || sheet.columnCount>keys.length)
    fail(422,'只接收单个工作表，最多 500 行资料，列数不得超过模板');
  const values=[];
  sheet.eachRow((row,index)=>{
    const fields={};
    for(const [pos,k] of keys.entries()) {
      const cell=row.getCell(pos+1), value=cell.value;
      if(value!=null && !['string','number'].includes(typeof value)) fail(422,'第 '+index+' 行请使用文本或数值，不能包含公式和链接');
      fields[k]=String(value??'').trim();
    }
    if(index===1){
      if(keys.some(k=>fields[k]!==directoryFields[kind][k])) fail(422,'表头与当前资料类型不一致，请下载本页模板');
    } else if(Object.values(fields).some(Boolean)) values.push({index,fields});
  });
  if(!values.length || !sheet.getRow(1).hasValues) fail(422,'未找到表头或有效资料');
  return values;
}

export function registerImports(app,db,admin,{directoryRows,columns,problems,mirrorDirectory}){
  app.get('/api/quote-import/:kind',admin,async(req,res)=>{
    const kind=req.params.kind;
    validate(kind);
    const Excel=(await import('exceljs')).default;
    const book=new Excel.Workbook(), sheet=book.addWorksheet(directoryKinds[kind],{views:[{state:'frozen',ySplit:1}]});
    sheet.columns=Object.values(directoryFields[kind]).map(header=>({header,width:24,style:{numFmt:'@'}}));
    sheet.getRow(1).font={bold:true,color:{argb:'FF086A64'}};
    res.attachment(kind+'-template.xlsx').send(Buffer.from(await book.xlsx.writeBuffer()));
  });
  app.post('/api/quote-import/:kind',admin,async(req,res)=>{
    const kind=req.params.kind;
    validate(kind);
    const input=await parse(kind,req.body.file);
    transaction(db,()=>{
      const user=principal(db,req.user.id);
      if(!isAdmin(user)) fail(403,'仅管理员可导入');
      const people=user.directory, rows=directoryRows(db,people);
      const items=[],errors=[];
      for(const {index,fields} of input){
        const v=columns(kind,fields);
        for(const [key,value] of Object.entries(v)){
          if(!value) continue;
          const options=memberKeys[key]?people.filter(p=>p.active):
            ['unit','cabinet'].includes(key)?rows.filter(r=>r.enabled && r.kind===key):null;
          if(!options) continue;
          const exact=options.find(r=>r.id===value);
          const matches=exact?[exact]:options.filter(r=>norm(r.name||r.values?.optionName)===norm(value));
          if(matches.length!==1) errors.push('第 '+index+' 行 '+directoryFields[kind][key]+'没有唯一匹配，请核对名称或编号');
          v[key]=matches[0]?.id||'';
        }
        if(kind==='salesRegistry') v.personName=people.find(p=>p.id===v.primary)?.name||'';
        const r={id:'import-'+index,kind,enabled:true,values:v};
        const issues=problems(r,rows,people);
        if(issues.length) errors.push('第 '+index+' 行 '+issues.join('、'));
        rows.push(r); items.push(v);
      }
      if(errors.length) fail(422,'整批未写入，请修正后重试',errors.slice(0,30));
      const key=signature([user.id,kind,items]);
      if(req.body.commit===undefined) return res.json({count:items.length,key,sample:input.slice(0,5).map(r=>r.fields)});
      if(req.body.commit!==key) fail(409,'导入内容或关联资料已变化，请重新预检');
      const put=db.prepare('INSERT INTO quote_directory VALUES(?,?,?,1,1,?,?)');
      for(const v of items){
        const id=newKey('qd');
        put.run(id,kind,JSON.stringify(v),user.id,now());
        mirrorDirectory(db,id,kind,v,user.id);
      }
      res.json({count:items.length});
    });
  });
}
