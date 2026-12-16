import React,{useState} from 'react';
import {Dialog} from './ui.jsx';
import {KIT_PLAN,KIT_SHIP} from '../shared/kit.js';

export default function KitRule({schema,onChange,onClose}){
  const [rule,update]=useState(schema.kit);
  return <Dialog title="成套业务规则" wide onClose={onClose} footer={<>
    <button className="btn" onClick={onClose}>取消</button>
    <button className="btn primary" onClick={()=>{onChange({...schema,kit:rule});onClose()}}>应用到设计稿</button>
  </>}>
    <div className="pp-settings">
      <h3>{schema.title} · {schema.source.flowVersion}</h3>
      <label><input type="checkbox" checked={rule.enabled} onChange={e=>update({...rule,enabled:e.target.checked})}/>允许发起新单</label>
      {rule.id===KIT_PLAN&&<p>CTJH 按下单日期每天编号。装配、接线、成品检验及包装依次确认。退回仅影响本批，原确认记录可在流转历史中查阅。</p>}
      {rule.id===KIT_SHIP&&<>
        <label><input type="checkbox" checked={rule.writePlan} onChange={e=>update({...rule,writePlan:e.target.checked})}/>按要求到达时间回写成套计划发货日期</label>
        <p>CTFH 按要求到达月份编号。公司车辆同时派发出车和装车，物流承运只派装车。送达和回单退回保留原实发流水。</p>
      </>}
      <p>在流程节点中设置办理人和回退权限，在表单发布中分配岗位权限。缺少有效办理人时暂停提交。新版本发布后，在途单据沿用创建时的配置。</p>
    </div>
  </Dialog>;
}
