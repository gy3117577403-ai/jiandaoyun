import {kitStages} from '../shared/kit.js';
import {businessTime,hasRole} from '../shared/participants.js';
import {fail} from './store.mjs';
import {checkTime} from './kit-common.mjs';

const clear=(data,keys)=>{for(const key of keys)data[key]=''};
export function finishOperation(data,args){
  const step=args.node.id,n=kitStages.findIndex(s=>s[0]===step);
  if(n===-1||data[step+'Done']!=='yes'||kitStages.slice(0,n).some(([id])=>!data[id+'At']))
    fail(422,'请按装配、接线、成品检验、包装顺序确认本批全部柜子');
  data[step+'At']=businessTime(args.stamp);
  data[step+'By']=args.user.id;
  data[step+'Qty']=data.quantity;
}

export function returnOperation(data,args){
  const target=args.body.target;
  const note=String(args.body.kitReason||'').trim();
  if(!note||note.length>300)fail(422,'请填写退回原因，最多 300 字');
  data.reworkNote=note;
  const index=target==='start'?0:kitStages.findIndex(s=>s[0]===target);
  if(index<0)fail(422,'无效的返工步骤');
  for(const [op] of kitStages.slice(index)){
    clear(data,[op+'Done',op+'At',op+'By']);
    data[op+'Qty']='0';
  }
}

export function shippingDetails(data,args){
  const {node,stamp,user}=args;
  const at=businessTime(stamp);
  switch(node.id){
    case 'approve':
      if(data.decision==='reject'&&!data.reason?.trim())fail(422,'请填写不同意发货原因');
      if(data.decision==='agree')data.reason='';
      break;
    case 'schedule':
      checkTime(data.loadPlan,'确定装车时间');
      if(data.arrivalPlan){
        checkTime(data.arrivalPlan,'确定到达时间');
        if(data.arrivalPlan<data.loadPlan)fail(422,'确定到达时间不能早于装车时间');
      }
      break;
    case 'logistics':
      if(data.transport==='company'){
        if(!user.directory.some(p=>p.id===data.driver&&p.active&&hasRole(p,'a1ShipDriver'))||!data.vehicle?.trim())
          fail(422,'请选择在岗驾驶员并填写车号');
        data.carrierInfo='';
      }else{
        if(data.transport!=='carrier'||!data.carrierInfo?.trim())fail(422,'请填写物流信息');
        clear(data,['vehicle','driver']);
      }
      break;
    case 'drive':
      if(data.depart!=='yes')fail(422,'请确认出车');
      data.departedAt=at;
      break;
    case 'load':
      if(data.loadCheck!=='yes')fail(422,'请核对装车清单');
      data.loadedAt||=at;checkTime(data.loadedAt,'装车时间');
      if(!data.postedAt){
        data.postedAt=at;data.loadedBy=user.id;data.actual=data.quantity;
      }
      break;
    case 'deliver':
      checkTime(data.deliveredAt,'送达时间');
      if(!data.postedAt||data.delivered!=='yes'||data.deliveredAt.slice(0,16)<data.loadedAt.slice(0,16))
        fail(422,'须确认实发，且送达时间不得早于装车时间');
      break;
    case 'archive':
      if(!data.deliveredAt||data.archived!=='yes')fail(422,'请先核实送达记录并确认回单');
      data.archivedAt=at;
      break;
  }
}

export function returnDelivery(data,target){
  if(data.postedAt&&!['load','deliver'].includes(target))fail(409,'已实发，不能撤销原出库或退回申请');
  if(!data.postedAt){
    clear(data,['depart','departedAt','loadCheck','loadedAt']);
    if(['start','revise','approve'].includes(target))clear(data,['decision','reason','planOK','loadPlan','arrivalPlan']);
    if(['start','revise','approve','schedule'].includes(target))clear(data,['transport','vehicle','driver','carrierInfo']);
  }
  if(target==='load')data.loadCheck='';
  clear(data,['delivered','deliveredAt','archived','archivedAt']);
}
