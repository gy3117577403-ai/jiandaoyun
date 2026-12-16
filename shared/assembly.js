export const A2='a2-assembly', INTERNAL='a2-internal', C3='c3-transfer';
export const assemblyForms=[A2,INTERNAL,C3];
export const names={[A2]:'A2.成套订单',[INTERNAL]:'A2.钣金内部订单',[C3]:'C3.内部钣金转序单'};
export const createLabels={[A2]:'登记成套合同',[INTERNAL]:'下内部单',[C3]:'申请转序'};
export const assemblyStarters={[A2]:['sales','service'],[INTERNAL]:['kitEngineer'],[C3]:['a1Plan','a1SheetClerk']};
export const assemblyButtons={
  [A2]:'提交成套合同',[INTERNAL]:'提交内部订单',[C3]:'提交转序申请',
  proof:'提交合同校对',review:'通过合同评审',generalManager:'提交总经理审批',notice:'确认合同通知',
  financeRegister:'确认财务登记',assign:'分配设计任务',materials:'提交物料计划',materialDone:'确认申购完成',
  purchase:'提交采购确认',powder:'确认塑粉到货',internalDone:'确认内部下单完成',designed:'确认成套设计完成',
  send:'确认送货',receive:'提交收货结果'
};
export const unitStateLabels={directPending:'直发办理中',direct:'外协直发签收',component:'元器件免转序',open:'待下内部单',processing:'内单办理中',ready:'待转序',sending:'待送货',
  receiving:'待收货',waiting:'已收待设计',released:'可投产'};
export const cutCodes=v=>String(v||'').normalize('NFKC').toUpperCase().split(/[\s,，、;；]+/u).filter(Boolean);
