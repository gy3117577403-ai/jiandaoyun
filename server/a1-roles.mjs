export const contractMembers = [
  { id: 'a1Review', name: '合同评审试用', role: 'a1Review', department: '销售服务中心' },
  { id: 'a1Design', name: '钣金技术主管试用', role: 'a1DesignLead', department: '技术部' },
  { id: 'a1Layout', name: '成套布局组长试用', role: 'a1LayoutLead', department: '成套技术组' },
  { id: 'a1Buyer', name: '钣金采购试用', role: 'a1Procurement', department: '采购' },
  { id: 'a1Quality', name: '非标塑粉确认试用', role: 'a1Powder', department: '质检' },
  { id: 'a1Finance', name: '合同财务试用', role: 'a1Finance', department: '财务' },
  { id: 'a1Pmc', name: 'PMC专员试用', role: 'a1Pmc', department: 'PMC' },
  { id: 'a1PmcSheet', name: '钣金PMC试用', role: 'a1PmcSheet', department: 'PMC' },
  { id: 'a1Legacy', name: '历史提交人条件试用', role: 'a1LegacyStarter', department: '销售服务中心' },
];

export function installContractMembers(db) {
  const add = db.prepare('INSERT OR IGNORE INTO members(id,name,department,roles,active) VALUES(?,?,?,?,1)');
  for (const member of contractMembers) add.run(member.id, member.name, member.department, JSON.stringify([member.role]));
}
