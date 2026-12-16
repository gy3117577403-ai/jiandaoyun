// Shared field and routing vocabulary. The server owns transitions, snapshots and calculations.
export const roles={sales:'销售',service:'售后',a1Review:'商务评审',a1Finance:'合同财务',a1Plan:'钣金计划',a1ShopLead:'车间主管',
 a1SheetStock:'成品仓库',a1SheetInspect:'成品检验',a1SheetCut:'下料',a1SheetInstall:'装配',a1ShipWarehouse:'仓库主管',
 a1ShipPlanner:'物流安排',a1ShipFinance:'回单签收',kitClerk:'成套计划',kitLead:'成套生产负责人',kitStock:'成套仓管',kitInspect:'成套检验'};
export const labels={buyer:'客户',supplier:'供方',product:'产品名称',spec:'规格型号',cabinet:'柜型名称',unit:'单位名称',itemCode:'客户产品编码',
 qty:'数量',price:'含税单价（元）',newQty:'调整后净数量',newPrice:'调整后含税单价',due:'计划日期',codes:'柜码（空格分隔）',reason:'事由或依据',
 batch:'生产批次',lot:'库存来源',shipment:'发货来源',part:'配件编码',partQty:'配件用量',detail:'工作内容',address:'交付地址',receiver:'签收人',
 evidence:'签收凭证号',report:'维修报告',tracking:'运单号',amount:'金额（元）',externalNo:'凭证编号',ref:'关联流水',quote:'中标报价',
 target:'目标合同及产品',proof:'实施记录',planQty:'新计划数量（0 撤销）',comment:'审核意见',memo:'备注',tax:'开票信息',approved:'核对记录'};
export const optional=['memo','codes','part','partQty','itemCode','newQty','newPrice','planQty','due','tax'];
const step=(role,label,fields='')=>({role,label,fields:fields?fields.split(' '):[]});
const review=step('a1Review','商务审核'),finance=step('a1Finance','财务确认'),warehouse=step('a1ShipWarehouse','仓库主管审核');
const lead=step('a1ShopLead','车间主管确认'),dispatch=step('a1ShipPlanner','发货通知','tracking'),sign=step('a1ShipFinance','签收核对','receiver evidence');
const stock=step('a1SheetStock','配件出库'),notify=step('service','维修通知'),report=step('service','登记维修报告','report');
const financial=step('a1Finance','财务登记');
const op=(label,role,fields,route=[],scope='line')=>({label,role,fields:fields.split(' '),route,scope});
export const operations={
 link:op('补关联中标报价','sales','quote reason',[],'contract'),
 change:op('调量或改价','sales','newQty newPrice codes reason',[review,finance]),
 cancel:op('取消整单','sales','reason',[review,finance],'contract'),
 plan:op('调整生产计划','a1Plan','batch planQty due codes reason',[lead]),
 rectify:op('补料整改','a1Plan','batch detail qty reason',[lead,step('a1SheetInstall','补料实施','proof'),step('a1SheetInspect','整改检验'),step('a1SheetCut','下料确认'),step('a1Plan','抄送计划岗')]),
 scrap:op('成品报废','a1SheetStock','lot qty codes reason',[warehouse,finance]),
 reverse:op('入库冲销','a1SheetStock','lot qty codes reason',[warehouse,finance]),
 kitPlan:op('成套计划变更','kitClerk','batch planQty due codes reason',[step('kitLead','生产负责人确认')]),
 kitScrap:op('成套报废','kitStock','codes reason',[warehouse,finance]),
 kitReverse:op('成套入库冲销','kitStock','codes reason',[warehouse,finance]),
 direct:op('成套外协直发','sales','codes address reason',[review,dispatch,sign]),
 return:op('退货入待处理库','sales','shipment qty codes reason',[review,step('a1SheetStock','核实退货实收','proof')]),
 resend:op('配件退货后补发','sales','qty address reason',[review,stock,dispatch,sign]),
 parts:op('配件入库','a1SheetStock','part product qty reason',[warehouse],'new'),
 repair:op('A3 维修登记','sales','buyer supplier product spec qty price part partQty address detail reason',[review,notify,stock,dispatch,report,step('a1Review','维修报告审核'),sign,financial],'new'),
 accessory:op('A4 配件销售','sales','buyer supplier product spec qty price part address reason',[review,dispatch,stock,sign,financial],'new'),
 reserve:op('B 备货订单','sales','product spec cabinet unit itemCode qty reason',[review,step('a1Plan','备货排产','due'),lead,step('a1SheetInstall','生产与装配','proof'),step('a1SheetInspect','成品检验'),step('a1SheetInstall','包装完成'),step('a1SheetStock','备货实收入库')],'new'),
 allocate:op('分配备货','a1Plan','target qty reason',[warehouse],'contract'),
 statement:op('净签收对账','a1Finance','amount externalNo reason',[],'contract'),
 invoice:op('登记开票','a1Finance','amount externalNo tax reason',[],'contract'),
 receive:op('登记回款','a1Finance','amount externalNo reason',[],'contract'),
 offset:op('回款核销','a1Finance','amount ref externalNo reason',[],'contract'),
 void:op('冲销登记','a1Finance','ref externalNo reason',[],'contract'),
 close:op('申请结案','sales','reason',[finance],'contract')
};
export const moneyKinds=['statement','invoice','receive','offset','void'];
export const auxKinds=['repair','accessory','reserve'];
export const stockKinds=['scrap','reverse','kitScrap','kitReverse'];
export const typeNames={'a1-contract':'A1 钣金','a2-assembly':'A2 成套','a2-internal':'内部钣金',repair:'A3 维修',accessory:'A4 配件',reserve:'B 备货'};
export const jobStatus={open:'流转中',done:'已完成',returned:'已退回',withdrawn:'已撤销'};
export const stageLabel={assemble:'装配',wire:'接线',inspect:'检验',pack:'包装',packed:'已包装',inbound:'入库中',stock:'在库',held:'已锁',checking:'核对中',cleared:'待装车',posted:'已发',delivered:'已送达',direct:'直发签收',returned:'退货待处理'};
