// Synthetic acceptance records. The board reads these in memory only.
const day = (monthDay) => '2026-' + monthDay + 'T04:00:00.000Z';
export const sampleDate = '2026-12-20T08:00:00.000Z';
export const quoteSamples = [
  {
    quoteNo: '甲',
    customer: '客户甲',
    owner: '业务员甲',
    projectType: '钣金',
    offer: '100',
    deal: '72',
    result: 'won',
    submitted: day('11-01'),
    updated: day('12-02'),
  },
  {
    quoteNo: '乙',
    customer: '客户乙',
    owner: '业务员乙',
    projectType: '成套',
    offer: '60',
    deal: '5',
    result: 'lost',
    submitted: day('12-04'),
    updated: day('12-05'),
  },
  {
    quoteNo: '丙',
    customer: '客户乙',
    owner: '业务员乙',
    projectType: '成套',
    offer: '40',
    deal: '',
    result: '',
    submitted: day('11-20'),
    updated: day('11-21'),
  },
].map((r) => ({ ...r, updatedMonth: r.updated.slice(0, 7), status: r.result ? 'done' : 'active' }));
export const expectedAmounts = [
  ['month-offer', '本月报价金额', '160'],
  ['month-won', '本月中标总金额', '77'],
  ['won-detail', '本月中标明细成交合计', '72'],
  ['month-lost', '本月失标总金额', '60'],
  ['year-offer', '过去一年总报价', '200'],
  ['year-open', '未结案报价总金额', '40'],
];
