import { candidate } from './registration.js';
import { choice, defaultValues, uid } from './model.js';
export function tsv(rows) {
  return rows.map((row) => row.map((value) => {
    const text = String(value ?? '');
    return /["\t\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join('\t')).join('\n');
}

function tsvRows(text) {
  const rows = [];
  const cell = /("(?:(?:"")|[^"])*"|[^\t\r\n"]*)(\t|\r\n|\n|\r|$)/gy;
  let row = [];
  while (cell.lastIndex < text.length) {
    const match = cell.exec(text);
    if (!match?.[0].length) throw Error('表格中有无法识别的引号或分隔符');
    const value = match[1];
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (match[2] === '\t') {
      if (cell.lastIndex === text.length) row.push('');
    } else {
      rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push(row);
  return rows;
}

function findOption(field, text, sources) {
  const available = field.type === 'lookup'
    ? (sources[field.source]?.rows || []).filter((row) => candidate(field, row)).map((r) => ({ id: r.id, label: r.values[field.display] }))
    : field.options || [];
  const selected = available.filter((option) => option.label === text || option.id === text);
  if (selected.length !== 1) throw Error(field.label + '未找到唯一匹配项「' + text + '」');
  return selected[0].id;
}

export function pastedRows(table,columns,rows,sources,buffer) {
  if (buffer.length>1000000) throw Error('粘贴内容过大，请分批导入');
  const list=tsvRows(buffer.replace(/^\uFEFF/,''));
  const headers=list[0]||[];
  const headerMap=headers.map(h=>columns.find(c=>c.label===h.trim()));
  let map=columns;
  if (headerMap.length && headerMap.every(Boolean)) {
    if(new Set(headerMap).size!==headers.length) throw Error('表头存在重复列');
    map=headerMap;
    list.shift();
  } else if(headerMap.filter(Boolean).length>=2) throw Error('请检查表头，含未授权或无法识别的列');
  const content=list.filter(row=>row.some(cell=>cell!==''));
  if(!content.length||rows.length+content.length>500)throw Error('没有可添加的明细，或合计超过 500 行');
  return content.map((cells,i)=>{
    if(cells.length>map.length) throw Error('第 '+(i+1)+' 行的列数超出当前复制配置');
    const row={...defaultValues(table.columns),_row:uid('row')};
    for(const [j,field] of map.entries()) {
      const value=cells[j]??'';
      try{
        if(['money','number'].includes(field.type)&&value!==''&&!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()))
          throw Error(field.label+'请使用不含货币符号、分组逗号的数值');
        row[field.id]=value && (choice(field)||field.type==='lookup')?findOption(field,value,sources):value;
      } catch(e){throw Error('第 '+(i+1)+' 行 '+e.message);}
    }
    return row;
  });
}
