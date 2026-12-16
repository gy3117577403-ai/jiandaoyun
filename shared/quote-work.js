export const queues = {
  exception:'人员异常',
  all:'全部报价', mine:'我的报价', todo:'我的待办', processed:'我已办理', copied:'抄送我的',
  returned:'退回待修改', cost:'待成本', business:'待商务', review:'待审核 / 批准',
  track:'待跟踪', dealReview:'待成交复批', soon:'即将超期', overdue:'已超期', won:'中标', lost:'丢标',
};
export const phases = { draft:'草稿', active:'进行中', done:'已结束', stopped:'已终止' };
export const dueHours = 2;
export function timeLeft(deadline, stamp) {
  if (!deadline || !stamp) return '';
  const delta = Date.parse(deadline) - Date.parse(stamp);
  const minutes = Math.floor(Math.abs(delta) / 60000);
  const text = !minutes ? '不足 1 分钟' :
    (minutes >= 1440 ? Math.floor(minutes/1440)+' 天 ' : '') +
    (minutes >= 60 ? Math.floor(minutes/60)%24+' 小时 ' : '') +
    (minutes%60 ? minutes%60+' 分钟' : '');
  return (delta > 0 ? '剩余 ' : '已超期 ') + text.trim();
}
export const auditKinds = {
  batch:'批量交接', handover:'指定交接人', cancelRelay:'取消交接', transfer:'转交', reassign:'调整办理人',
  terminate:'结束流程', reactivate:'激活流程', back:'手动回退', withdraw:'撤回',
  export:'导出报价明细', rights:'保存岗位权限',
};
