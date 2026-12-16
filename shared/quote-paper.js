import {publicTerms} from './quote-pilot.js';
import {quoteSchema} from './quote-directory.js';
import {access} from './model.js';

export const blankProfile=()=>({issuer:'',title:'报价单',contact:'',logo:''});
export function profileIssue(list){
  if(!Array.isArray(list) || list.length>8) return '报价单模板最多 8 个';
  const issuers=new Set();
  for(const profile of list){
    if(!profile || Object.keys(blankProfile()).some(k=>typeof profile[k]!=='string')) return '请核对报价单模板内容';
    const {issuer,title,contact,logo}=profile;
    if(!title.trim() || title.length>18 || issuer.length>150 || contact.length>80 ||
      /[\x00-\x1F]/.test(issuer+title+contact)) return '请填写 18 字以内的标题，单位和联系方式分别限 150 和 80 字';
    if(issuers.has(issuer.trim())) return '同一报价单位只能有一个模板，通用模板只能有一个';
    issuers.add(issuer.trim());
    if(logo){
      if(logo.length>280000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(logo))
        return '标志须为 200 KB 以内的 PNG 图片';
      try{
        const bytes=atob(logo.split(',')[1]);
        const dim=new DataView(Uint8Array.from(bytes.slice(0,24),c=>c.charCodeAt(0)).buffer);
        if(dim.getUint32(16)>1200 || dim.getUint32(20)>1200 || !dim.getUint32(16) || !dim.getUint32(20) ||
            !bytes.endsWith('IEND\xae\x42\x60\x82')) return '标志尺寸应为 1–1200 像素的有效 PNG';
      }catch{return '标志图片读取失败';}
    }
  }
  return '';
}
export function paperIssues(s){
  if(!quoteSchema(s)) return [];
  const err=profileIssue(s.paperProfiles??[]);
  const issues=err?[err]:[];
  const expected={taxBasis:'radio',taxPct:'number',validDays:'number',payTerm:'text',leadTime:'text',competitorPrice:'money'};
  if(!s.fields.some(f=>Object.hasOwn(expected,f.id)))return issues;
  if(s.fields.some(f=>f.id==='publicProject')) expected.publicProject='text';
  for(const id of Object.keys(expected)){
    const f=s.fields.find(f=>f.id===id);
    const stage=id==='competitorPrice'?'track':'business';
    const node=s.flow.nodes.find(n=>n.id===stage);
    if(!node||f?.type!==expected[id]||access(s,node,f)!=='edit'||f.derive||f.system)
      issues.push('经营字段缺失、类型错误或不可填写 · '+(f?.label||id));
    else if(id!=='competitorPrice' && s.flow.nodes.some(n=>['review','approve'].includes(n.id) && access(s,n,f)!=='read'))
      issues.push('对客条款需在审核与批准时可见并只读 · '+f.label);
  }
  return issues;
}
export function paperProfile(profiles,issuer){
  const p=profiles?.find(p=>p.issuer.trim()===issuer)||profiles?.find(p=>!p.issuer.trim());
  if(p)return {title:p.title.trim(),contact:p.contact.trim(),logo:p.logo};
}
export function publicLines(q){
  const t=q.terms;
  return [
    ...(t?['报价口径　'+t.basis+' · 税率 '+t.percent+'%　　有效至 '+t.until,
      '未税金额 '+t.net+' 元　　税额 '+t.tax+' 元　　含税金额 '+t.gross+' 元',
      '付款条件　'+t.payment,'交货周期　'+t.delivery]:[]),
    ...(q.profile?.contact?['商务联系　'+q.profile.contact]:[])
  ];
}
