export const a1PendingWriteback = {
  enabled: false,
  event: '',
  node: '',
  lookup: 'quoteRef',
  field: 'orderStatus',
  before: '未下单',
  value: '已下单',
  allowBlank: false,
  returnMode: '',
  touchUpdated: false,
};

export const writebackEvents = { submit: '提交指定节点', finish: '整单完成' };
export const returnModes = { retain: '保留占用和状态', restore: '越过触发点时恢复原状态' };

export function writebackField(field) {
  return Boolean(field && ['text', 'radio', 'select'].includes(field.type) &&
    !field.unique && !field.derive && !field.system && field.writebackEligible !== false);
}

export function writebackValue(field, value) {
  return typeof value === 'string' && value.length <= 240 &&
    (field.type === 'text' || field.options?.some((o) => o.id === value));
}

export function canTakeWriteback(rule, state) {
  return state === rule.before || (rule.allowBlank === true && (state === '' || state == null));
}

export function checkWriteback(schema, sources, formId) {
  const rule = schema.writeback;
  if (rule === undefined) return [];
  if (!rule || typeof rule !== 'object' || Array.isArray(rule) || typeof rule.enabled !== 'boolean')
    return ['关联回写规则格式无效'];
  if (!rule.enabled) return [];

  const errors = [];
  const lookup = schema.fields.find((f) => f.id === rule.lookup && f.type === 'lookup');
  const target = sources[lookup?.source]?.schema;
  const field = target?.fields?.find((f) => f.id === rule.field);
  if (!schema.flow.enabled || !Object.hasOwn(writebackEvents, rule.event) ||
    (rule.event === 'submit' && !schema.flow.nodes.some((n) => n.id === rule.node && ['start', 'stage'].includes(n.kind))))
    errors.push('请选择有效的回写触发节点或整单完成事件');
  if (!lookup || lookup.source === formId || !target?.flow?.enabled || target.catalog)
    errors.push('回写需要选择指向另一张流程表的关联字段');
  if (!writebackField(field)) errors.push('请选择有效的回写目标字段');
  else if (!writebackValue(field, rule.before) || !writebackValue(field, rule.value) ||
    !rule.before.trim() || !rule.value.trim() || rule.before === rule.value)
    errors.push('回写目标字段的原状态和写入值须有效且不同');
  if (!Object.hasOwn(returnModes, rule.returnMode))
    errors.push('请选择回退或撤回越过触发点后的处理方式');
  if (typeof rule.allowBlank !== 'boolean' || typeof rule.touchUpdated !== 'boolean')
    errors.push('请检查回写的空状态和更新时间设置');
  return errors;
}
