export const actionLabels = {
  start: '发起登记',
  handle: '办理分配的任务',
  read: '查看单据',
  manage: '管理流程',
  summary: '看板汇总',
  export: '导出汇总',
  file: '读取附件',
  reference: '引用单据',
};
export const scopeLabels = {
  related: '本人参与',
  own: '本人提交',
  department: '提交人同部门',
  all: '全部单据',
};
export const flowControls = {
  reassign: '调整负责人', handover: '办理交接', terminate: '结束流程', reactivate: '激活流程',
};
export const reservedActions = {
  editRecord: '编辑原始记录', batchPrint: '批量打印', deleteRecord: '删除记录',
};
const { manage, ...commonActions } = actionLabels;
export const quoteActions = { ...commonActions, ...flowControls,
  recordExport:'导出报价明细', batchHandover:'批量交接（还需办理交接）', ...reservedActions };
// Preserve the effective scope of a previously saved combined management grant.
export function splitManagement(groups) {
  return groups.map(g => g.actions.includes('manage') ? { ...g,
    actions: [...new Set([...g.actions.filter(a => a !== 'manage'), ...Object.keys(flowControls)])],
  } : g);
}
export const quoteRoles = {
  sales: '销售服务中心 · 业务员', service: '销售服务中心 · 服务管理员',
  review: '销售服务中心总监 · 报价审核', cost: '项目成本核算人员-报价指定', approval: '业务经理 · 报价批准',
};
export const fieldModes = { node: '随办理节点', all: '全部字段', list: '指定字段' };
export const systemFields = [
  { id: 'sysCreator', label: '提交人' },
  { id: 'sysSubmitted', label: '提交时间' },
  { id: 'sysUpdated', label: '更新时间' },
  { id: 'sysPhase', label: '流程状态' },
  { id: 'sysTask', label: '当前节点 / 负责人' },
  { id: 'sysHistory', label: '办理历史及意见' },
];
