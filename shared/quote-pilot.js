import Decimal from 'decimal.js';
import { quoteSchema } from './quote-directory.js';
import { access, empty } from './model.js';

const D = Decimal.clone({ precision: 64 });
const numeric = { precision:8, freePrecision:true, roundTo:8 };
export const publicTerms = ['taxBasis','taxPct','validDays','payTerm','leadTime'];
const basis = { a:'offer', b:'recheck', fallback:'total' };
const formula = (id, label, rule, help) => ({
  id, label, type:'formula', rule, help, tab:'commercial', span:1, ...numeric
});
const additions = [
  formula('calcGain','计价毛利（元）',{ op:'subtract', ...basis }, '批准前按当前报价减计价成本计算，不受手工覆写毛利润影响。'),
  formula('netMargin','标准毛利率（%）',{op:'percent',a:'calcGain',b:'offer',zero:'blank'}, '计价毛利 ÷ 报价。分母为零时留空。'),
  formula('costMarkup','成本加价率（%）',{op:'percent',...basis,a:'calcGain',zero:'blank'}, '计价毛利 ÷ 计价成本。正数复核成本优先。'),
  {id:'publicProject',label:'对客项目名称',type:'text',span:2,help:'选填。未填写时使用备案项目名称。用于预览、PDF 和 Excel，最多 100 字。'},
  {id:'taxBasis',label:'报价税别', type:'radio',options:[{id:'gross',label:'含税'},{id:'net',label:'不含税'}],required:true},
  {id:'taxPct',label:'税率（%）',type:'number',precision:4,required:true, help:'按实际约定填写 0–100。税别和税率不会改变审批金额。'},
  {id:'validDays',label:'有效期（天）',type:'number',precision:0,required:true,help:'从批准当日算第 1 天，1–3650 天。'},
  {id:'payTerm',label:'付款条件',type:'text',required:true,help:'将显示在对客报价单，限 80 字。'},
  {id:'leadTime',label:'交货周期',type:'text',required:true,help:'将显示在对客报价单，限 80 字。'},
  {id:'competitorPrice',label:'竞争方成交价（元）',type:'money',...numeric,tab:'tracking',
    visibleWhen:{mode:'all',conditions:[{field:'result',value:'lost'}]},
    help:'可留空，仅用于内部分析。我方丢标成交价格按金额规则另填，不含竞争方价格。'},
].map(f=>({tab:'commercial',span:1,required:false,...f}));

export function canPilot(s) {
  return quoteSchema(s) && ['offerLines','quotedRate','lines','deal','lossReason','result'].every(id=>s.fields.some(f=>f.id===id)) &&
    !additions.some(f=>s.fields.some(o=>o.id===f.id));
}
export function pilotSchema(source, shareCost=false) {
  if(!canPilot(source)) throw Error('需已有成本和商务明细，且经营字段未重复');
  const s=structuredClone(source);
  for(const field of structuredClone(additions)){
    s.fields.push(field);
    for(const n of s.flow.nodes) {
      const reference=field.id==='competitorPrice'?'lossReason':publicTerms.includes(field.id)||field.id==='publicProject'?'offer':'profit';
      const mode=n.permissions?.[reference] || 'hide';
      (n.permissions ||= {})[field.id]=mode==='edit' && field.type==='formula'?'read':mode;
    }
  }
  // Explicit opt-in only. Do not share internal project identifiers or notes.
  if (shareCost) {
    const n=s.flow.nodes.find(n=>n.id==='business');
    n.permissions.lines='read';
    for (const c of s.fields.find(f=>f.id==='lines').columns)
      n.permissions[c.id]=['item','spec','qty','unit','price','subtotal'].includes(c.id)?'read':'hide';
  }
  return s;
}
export function pilotIssues(schema,node,d) {
  if(!schema.fields.some(f=>f.id==='competitorPrice')) return [];
  const errors=[];
  if(node==='business'||node==='approve'||node==='review') {
    if(d.publicProject && (typeof d.publicProject!=='string' || d.publicProject.length>100 || /[\x00-\x1F]/.test(d.publicProject))) errors.push('对客项目名称请填写 100 字以内单行文字');
    if (!['gross','net'].includes(d.taxBasis)) errors.push('请选择含税或不含税');
    if (!/^\d+(?:\.\d{1,4})?$/.test(d.taxPct) || Number(d.taxPct)>100) errors.push('税率请填写 0 至 100，最多 4 位小数');
    if (!/^\d+$/.test(d.validDays) || Number(d.validDays)<1 || Number(d.validDays)>3650) errors.push('报价有效期须为 1 至 3650 的整数');
    for(const [id,name] of [['payTerm','付款条件'],['leadTime','交货周期']])
      if(typeof d[id]!=='string' || !d[id].trim() || d[id].length>80 || /[\x00-\x1f]/.test(d[id])) errors.push(name+'请填写 1–80 字');
  }
  if(node==='track' && d.result==='lost' && !empty(d.competitorPrice) && !(Number(d.competitorPrice)>=0)) errors.push('竞争方成交价不能为负数');
  return errors;
}
export function terms(d,date) {
  const base = new D(d.offer), multiplier = new D(d.taxPct).div(100).add(1);
  const gross = d.taxBasis==='gross'?base:base.mul(multiplier).toDecimalPlaces(2);
  const net = d.taxBasis==='net'?base:base.div(multiplier).toDecimalPlaces(2);
  const until=new Date(Date.parse(date+'T00:00:00Z')+(Number(d.validDays)-1)*86400000).toISOString().slice(0,10);
  return {basis:d.taxBasis==='gross'?'含税':'不含税', percent:new D(d.taxPct).toFixed(), net:net.toFixed(2),
    gross:gross.toFixed(2), tax:gross.minus(net).toFixed(2), until, payment:d.payTerm.trim(), delivery:d.leadTime.trim()};
}
export function expiry(until,today) {
  if(!until) return '';
  const days=(Date.parse(until)-Date.parse(today))/86400000;
  return days<0?'已过期':days===0?'今日到期':days<=3?days+' 天后到期':'';
}
export function priceEdit(rows,selected,mode,raw) {
  if(!['markup','rate','delta'].includes(mode) || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(String(raw).trim())) throw Error('请输入调整数值，可带负号');
  const by=new D(String(raw).trim().replace(/^\+/,''));
  const changed=[];
  const output=rows.map((r,i)=>{
    if(mode!=='markup' && !selected.has(r._row)) return r;
    const value=mode==='markup'?r.price:r.offerPrice;
    if(empty(value) || !Number.isFinite(Number(value))) throw Error('第 '+(i+1)+' 行缺少有效单价');
    const price=new D(value);
    const v=(mode==='delta'?price.plus(by):price.mul(by.div(100).plus(1))).toDecimalPlaces(8);
    if(v.lt(0)||v.e>30) throw Error('第 '+(i+1)+' 行调价后为负数或超出金额范围');
    const next=v.toFixed();
    changed.push({index:i+1,name:r.offerItem||r.item,old:price.toFixed(),price:next});
    if(mode==='markup') return {offerItem:r.item,offerSpec:r.spec,offerQty:r.qty,offerUnit:r.unit,offerPrice:next};
    return {...r,offerPrice:next};
  });
  if(!changed.length) throw Error('请先选择明细行');
  return {output,changed};
}
export function matchCostFields(schema,node) {
  const table=schema.fields.find(f=>f.id==='lines');
  return table?.type==='table' && ['price','item','spec','qty','unit'].every(k=>{
    const c=table.columns.find(c=>c.id===k);
    return c && access(schema,node,c,table)!=='hide';
  });
}
