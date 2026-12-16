import React,{useState} from 'react';
import {people} from './directory.js';
import {Dialog} from './ui.jsx';
import {procurementPrint,branchName} from '../shared/materials.js';
import './materials.css';

export function MaterialPaper({paper}){
  const fields=[['需方',paper.buyer],['申购人',paper.applicant],['合同编号',paper.number],['需求日期',paper.due],['申购日期',paper.date]];
  return <div className="ma-paper">
    <h2>钣金采购申请</h2>
    <dl>{fields.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v||'—'}</dd></div>)}</dl>
    <table><thead><tr>{['序号','名称','规格型号','数量','单位','备注'].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{paper.rows.length?paper.rows.map(row=><tr key={row[0]}>{row.map((v,i)=><td key={i}>{v}</td>)}</tr>):
        <tr><td colSpan={6}>暂无提前采购物料</td></tr>}</tbody>
    </table>
  </div>;
}

export function MaterialGuide({doc,values}){
  const [preview,show]=useState(false);
  const paper=procurementPrint(doc,values,people);
  const edit=doc.materialEdit,rule=doc.schema.materialRule;
  const changed=edit?.branch;
  const lanes=[];
  if(values.earlyPurchase==='yes'&&rule.directPurchase&&changed!=='powder')lanes.push('钣金采购负责人确认');
  if(values.nonstandard==='yes'&&changed!=='purchase')lanes.push('钣金半成品检验岗确认塑粉');
  return <div className="ma-guide">
    <div className="ma-head"><strong>{doc.permissionNode.label}</strong>
      {paper&&<button className="text-btn" onClick={()=>show(true)}>采购申请预览</button>}</div>
    {edit&&<p className="ma-warning">{branchName(changed)}退回原因　{edit.reason}<br/>
      仅补正本分支。{doc.permissionNode.permissions.materialsDue==='read'?'共享需求日期已锁定。':''}其他分支保持原进度。</p>}
    {doc.node==='materials'&&<>
      <p>{lanes.length?'本次提交将送'+lanes.join('、')+'。':'按本次申报内容分派待办。'}采购单打印保留原流程的空值条件。</p>
      {changed!=='powder'&&values.earlyPurchase==='yes'&&!values.earlyMaterials?.length&&<p className="ma-warning">尚未填写物料行。原表允许空清单，请核实后再提交。</p>}
      {changed!=='purchase'&&values.nonstandard==='yes'&&!values.powderDetails&&<p>建议填写色卡号与喷塑面积，便于检验岗核对。</p>}
    </>}
    {doc.node==='powder'&&<p>按实际来源确认塑粉到货。未勾选到货结果时提交，订单会显示“已办理，未确认到货”。</p>}
    {doc.node==='purchase'&&<p>核对物料清单后确认入库或不采购。{rule.branchReturn?'需技术员修改时，请在下方使用“手动回退”。':''}</p>}
    {doc.node==='purchasePrint'&&<p>原流程的提前采购空值分支。提交后进入采购确认。</p>}
    {preview&&paper&&<Dialog wide title="采购申请预览" onClose={()=>show(false)} footer={<button className="btn" onClick={()=>show(false)}>关闭预览</button>}>
      <MaterialPaper paper={paper}/><p>预览不会提交。未填写或本岗位不可见的字段显示为“—”。</p>
    </Dialog>}
  </div>;
}
