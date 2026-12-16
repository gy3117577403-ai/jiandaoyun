import { hasRole } from './participants.js';
export const directoryKinds = {
  customers: '客户档案', issuers: '报价单位', salesRegistry: '业务员登记',
  product: '产品资料', cabinet: '柜型', unit: '单位',
};
export const directoryFields = {
  customers: { company: '客户全称', short: '客户简称', customerCode: '客户编码', rep: '所属业务员',
    contact:'客户联系人', phone:'联系电话', email:'联系邮箱', address:'联系地址' },
  issuers: { company: '公司名称', issuerShort: '单位简称', issuerCode: '报价单位编码', contractCode: '合同编号代码', contact:'商务联系人', phone:'联系电话', email:'联系邮箱',address:'公司地址' },
  salesRegistry: { primary: '指定批准人', delegate: '备用批准人' },
  product: { code: '产品编码', name: '产品名称', spec: '规格型号', cabinet: '柜型', unit: '单位' },
  cabinet: { optionName: '柜型名称' }, unit: { optionName: '单位名称' },
};
export const memberKeys = { rep:'sales', primary:'approval', delegate:'approval' };
export const kindSource = { customers:'customers', issuers:'issuers', salesRegistry:'salesRegistry',
  cabinet:'contractOptions', unit:'contractOptions', product:'contractProducts' };
export const quoteSchema = s => s?.source?.form === '5c24dfbd5613f544d6f50737' && s.source.flowVersion === 'V3';

export function quoteCandidate(s, node, p, owner) {
  if (!quoteSchema(s)) return true;
  const rule = node?.assign;
  if (rule?.mode === 'role' && node.kind !== 'start') return hasRole(p,rule.value);
  if (rule?.mode === 'field') {
    const role = s.fields.find(f => f.id === rule.value)?.memberRole;
    return !role || hasRole(p,role);
  }
  if (rule?.mode === 'anyOf' && rule.targets.some(t => t.value === 'approver'))
    return hasRole(p,'approval');
  if (rule?.mode === 'anyOf' && rule.targets.some(t => t.value === 'handover'))
    return p.id === owner || ['sales','service','review'].some(role => hasRole(p,role));
  return true;
}
