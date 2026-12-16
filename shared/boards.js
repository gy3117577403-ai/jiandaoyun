const month = { period: 'month', date: 'updated' },
  recent = { period: 'year', date: 'updated' },
  submitted = { period: 'year', date: 'submitted' };
const card = (id, title, measure, where) => ({
  id,
  title,
  kind: 'metric',
  measure,
  where,
  export: true,
});
const chart = (id, title, kind, measure, group, where, series) => ({
  id,
  title,
  kind,
  measure,
  group,
  series,
  where,
});
export const boardDefinitions = {
  monthly: {
    title: '报价管理看板',
    source: '5c9a0fa1314d594e66ac01f1',
    cards: [
      card('month-offer', '本月报价金额', 'offer', month),
      { ...card('month-won', '本月中标总金额', 'deal', month), ignoreFilters: ['customer'] },
      card('month-lost', '本月失标总金额', 'offer', { ...month, result: 'lost' }),
      chart(
        'month-won-type',
        '本月中标趋势分析',
        'bar',
        'deal',
        'projectType',
        month,
        'updatedMonth',
      ),
      chart(
        'month-lost-type',
        '本月失标趋势分析',
        'bar',
        'offer',
        'projectType',
        { ...month, result: 'lost' },
        'updatedMonth',
      ),
      {
        id: 'won-detail',
        title: '本月中标明细',
        kind: 'detail',
        columns: [
          'creator',
          'quoteNo',
          'customer',
          'owner',
          'project',
          'projectType',
          'total',
          'deal',
        ],
        where: { ...month, result: 'won' },
      },
      {
        id: 'lost-detail',
        title: '本月失标明细',
        kind: 'detail',
        columns: [
          'creator',
          'quoteNo',
          'customer',
          'lossReason',
          'owner',
          'project',
          'projectType',
          'total',
          'offer',
        ],
        where: { ...month, result: 'lost' },
      },
      chart('active-type', '按项目类型分析正在进行中的报价', 'bar', 'offer', 'projectType', {
        status: 'active',
      }),
      chart('open-client', '按客户分析正在进行中的报价', 'bar', 'offer', 'customerShort', {
        result: 'empty',
      }),
      {
        id: 'open-manager',
        title: '未结案项目自助管理',
        kind: 'issue',
        reason: '原组件过滤条件引用已删除字段。按业务决定保留异常，自助管理停用。',
        where: {},
      },
    ],
  },
  analysis: {
    title: '中失标分析看板',
    source: '5d1a1d6d0031e3323e1e33b7',
    cards: [
      card('year-offer', '总报价金额', 'offer', submitted),
      card('year-won', '总中标金额', 'deal', recent),
      {
        ...card('year-lost', '总失标金额', 'offer', { ...recent, result: 'lost' }),
        ignoreFilters: ['customer', 'owner', 'projectType'],
      },
      {
        ...card('year-open', '未结案报价总金额', 'offer', { ...submitted, result: 'empty' }),
        ignoreFilters: ['customer', 'owner', 'projectType'],
      },
      chart('won-month', '中标趋势分析', 'line', 'deal', 'updatedMonth', recent),
      chart('lost-month', '失标趋势分析', 'line', 'offer', 'updatedMonth', {
        ...recent,
        result: 'lost',
      }),
      chart('won-type', '中标项目类型分析', 'pie', 'offer', 'projectType', {
        ...recent,
        result: 'won',
      }),
      chart('lost-type', '失标项目类型分析', 'pie', 'offer', 'projectType', {
        ...recent,
        result: 'lost',
      }),
      chart('quote-trend', '报价金额趋势分析', 'line', 'offer', 'updatedMonth', {
        ...recent,
        result: 'known',
      }),
    ],
  },
};
export const boardLabels = {
  creator: '提交人',
  quoteNo: '报价编号',
  customer: '客户全称',
  owner: '所属业务员',
  customerShort: '客户简称',
  project: '项目名称',
  projectType: '项目类型',
  total: '成本（元）',
  deal: '成交价格（元）',
  offer: '报价（元）',
  lossReason: '丢标原因',
  updated: '更新时间',
  submitted: '提交时间',
  updatedMonth: '更新时间（年月）',
};
export function metricDescription(card) {
  if (card.kind === 'issue') return card.reason;
  const w = card.where,
    clauses = [];
  if (card.measure) clauses.push(boardLabels[card.measure] + '求和');
  if (w.period)
    clauses.push(boardLabels[w.date] + (w.period === 'month' ? '属于本月' : '在过去一年内'));
  if (w.result)
    clauses.push(
      {
        won: '结案为中标',
        lost: '结案为丢标',
        empty: '报价结案为空',
        known: '结案为空、中标或丢标',
      }[w.result],
    );
  if (w.status) clauses.push('流程状态为进行中');
  return clauses.join(' · ');
}
