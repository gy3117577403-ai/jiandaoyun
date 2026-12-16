// Explicit, opt-in acceptance of an empty localhost trial. Never point at the ordinary workspace.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import ExcelJS from 'exceljs';
import {login,start,conditions} from './pilot-fixture.mjs';
import {businessTime} from '../shared/participants.js';
import {priceEdit} from '../shared/quote-pilot.js';
import {tsv,pastedRows} from '../shared/table-paste.js';

export async function runSamples(users,out){
  const {admin,review}=users;
  assert.equal((await admin.call('/quote-work')).total,0,'只允许在未发起报价的试用库执行');
  const version=(await admin.call('/forms/quote/draft')).published;
  const cases=['正常中标','正常丢标','成本退回','报价退回','客户议价重报','低价复批','大批量明细'];
  const ledger=[],checks=[];
  const stats={offer:0,won:0,lost:0};
  async function compare(stage,open=0){
    const list=[];
    for(const [board,key] of [['monthly','month'],['analysis','year']]){
      const b=await admin.call('/boards/'+board);
      for(const [type,value] of Object.entries({...stats,offer:stats.offer+open,...(key==='year'?{open}:{})})){
        assert.equal(Number(b.cards.find(c=>c.id===key+'-'+type).value),value,stage+' '+key+' '+type);
        list.push(value);
      }
      assert.equal(Number(b.comparison.value),stats.won);
      list.push(Number(b.comparison.value));
    }
    checks.push([stage,...list]);
  }
  let file;
  for(let i=1;i<=20;i++){
    const kind=i<=5?0:i<=8?1:i<=11?2:i<=14?3:i<=16?4:i<=18?5:6;
    const rows=kind===6?50:2, lost=kind===1, second=i%2===0;
    const salesId=second?'sales2':'sales',costId=second?'cost2':'cost',approverId=second?'approval2':'approval';
    const sales=users[salesId],cost=users[costId],approval=users[approverId];
    const publicProject='示例设备配套项目 '+String(i).padStart(2,'0');
    const project=i===9?'内部核价项目 09':'设备配套 '+String(i).padStart(2,'0');
    const values={project,customer:second?'client_b':'client_a',issuer:second?'issuer_b':'issuer_a',estimator:costId,approver:'approval'};
    if(i===1){
      file=await sales.call('/files','POST',{name:'模拟规格书.txt',data:Buffer.from('1E-9 isolated document').toString('base64')},201);
      values.files=[file];
    }
    const {id}=await start(sales,values,'submit',version);
    const get=async(actor,node)=>{
      const doc=await actor.get(id);assert.equal(doc.node,node,project);assert.equal(doc.canAct,true);return doc;
    };
    const move=async(actor,node,patch,extra={},action='submit')=>actor.act(await get(actor,node),patch,action,extra);
    const raw=(await get(cost,'cost')), number=raw.values.quoteNo;
    const table=raw.schema.fields.find(f=>f.id==='lines');
    const cols=table.columns.filter(c=>table.copyColumns.includes(c.id));
    const input=[['名称','柜型','规格型号（W×D×H）','数量','单价（元）','单位','备注']];
    for(let j=0;j<rows;j++) input.push(['设备单元 '+(j+1),'工控柜','Q-'+(j+1),'2',String(200+4*i+4*j),'台','内部专用核价']);
    let lines=pastedRows(table,cols,[],raw.sources,tsv(input));
    const unit=200+4*i;
    let costSum=rows*2*(unit+2*(rows-1));
    if(i===1){
      const invalid=structuredClone(lines);invalid[0].price='';
      await cost.act(raw,{lines:invalid,cabinetQty:'4'},'submit',{},422);
      await users.sales2.call('/records/'+id,'GET',null,403);
    }
    await cost.act(raw,{lines,cabinetQty:String(rows*2)});
    let offerLines;
    const submitOffer=async (mode='first')=>{
      const b=await get(sales,'business');
      assert.equal(Number(b.values.total),costSum);
      assert(!b.values.lines.some(r=>r.internalNo||r.lineNote));
      if(mode==='first')offerLines=priceEdit(b.values.lines,[],'markup','25').output.map((r,j)=>({...r,_row:'s'+j}));
      else offerLines=priceEdit(offerLines,new Set(offerLines.map(r=>r._row)),'delta','-3').output;
      await sales.act(b,{...conditions,publicProject,taxBasis:second?'net':'gross',offerLines,offerNote:'内部报价说明'});
    };
    let expected=costSum*1.25;
    await submitOffer();
    if(kind===2||kind===3){
      await move(review,'review',{opinion:kind===2?'costIssue':'offerIssue'},{comment:'内部审核意见'});
      if(kind===2){
        lines[0].price=String(unit+20);
        costSum+=40;expected=costSum*1.25;
        await move(cost,'cost',{lines,cabinetQty:'4'});
        await submitOffer();
      } else{expected-=6*rows;await submitOffer('reduce');}
    }
    async function approve(){
      const r=await get(review,'review');
      assert.equal(Number(r.values.offer),expected);
      assert.equal(Number(r.values.calcGain),expected-costSum);
      await review.act(r,{opinion:'ok'},'submit',{comment:'内部审核意见'});
      await move(approval,'approve',{approvalOpinion:'ok'},{comment:'内部批准意见'});
      const t=await get(sales,'track');
      assert.equal(Number(t.quotation.total),expected);
      const edition=t.quotation.edition,happened=businessTime().slice(0,16);
      const path='/records/'+id+'/quote-log';
      const sent=await sales.call(path,'POST',{kind:'send',recipient:'模拟采购岗',channel:'隔离登记',format:'PDF',
        edition,rev:t.rev,requestId:randomUUID(),happened},201);
      await sales.call(path,'POST',{kind:'feedback',outcome:kind===4 && edition===1?'议价':lost?'拒绝':'认可',
        note:'隔离模拟反馈',sendId:sent.id,edition,rev:t.rev,requestId:randomUUID(),happened},201);
      return t;
    }
    let t=await approve();
    if(kind===4){
      await sales.act(t,{},'back',{target:'business'});
      expected-=rows*6;
      await submitOffer('reduce');
      t=await approve();
      await sales.call('/records/'+id+'/quotation/1/preview','GET',null,409);
    }
    const ed=t.quotation.edition;
    const url='/records/'+id+'/quotation/'+ed+'/';
    const preview=await(await sales.request(url+'preview')).text();
    const pages=preview.match(/<svg /g)?.length;
    assert(pages>=1);if(rows===50)assert(pages>=3);
    assert.match(preview,second?/项目报价单/:/设备报价单/);
    const pdf=await sales.request(url+'pdf');assert.equal(pdf.status,200);
    writeFileSync(join(out,number+'.pdf'),Buffer.from(await pdf.arrayBuffer()));
    const xlsx=Buffer.from(await(await sales.request(url+'xlsx')).arrayBuffer());
    writeFileSync(join(out,number+'.xlsx'),xlsx);
    const book=new ExcelJS.Workbook();await book.xlsx.load(xlsx);
    const contents=book.worksheets[0].getSheetValues();
    const text=JSON.stringify(contents);
    assert.ok(text.includes(publicProject) && preview.includes(publicProject));
    assert.doesNotMatch(text+preview,/中标|丢标|退回|利润|成本|内部核价|内部报价说明|内部审核意见|内部批准意见|内部专用核价|竞争方/);
    const product=contents.filter(r=>String(r?.[2]).startsWith('设备单元 '));
    assert.equal(product.length,rows);
    for(const [j,r] of product.entries()){
      const price=(unit+4*j+(kind===2&&j===0?20:0))*1.25-([3,4].includes(kind)?3:0);
      assert.equal(Number(r[6]),price);assert.equal(Number(r[7]),2*price);
    }
    const summary=contents.find(r=>String(r?.[1]).startsWith('报价合计'));
    assert.equal(Number(summary[5]),expected);
    const deal=lost?0:kind===5?Math.floor(expected*0.9):expected;
    const competitor=lost?expected-60:'';
    const close=lost?{result:'lost',deal:'0',lossReason:'报价偏高',competitorPrice:String(competitor)}:{result:'won',deal:String(deal)};
    if(kind===5){
      await sales.act(t,close,'submit',{},422);
      await sales.act(t,close,'submit',{dealReason:'模拟批量议价'});
      let p=await get(approval,'quoteDealReview');
      await compare(number+'复批中',expected);
      if(i===17){
        await approval.act(p,{},'returnDeal',{comment:'请补充原因'});
        await move(sales,'track',close,{dealReason:'模拟确认数量及价格'});
        p=await get(approval,'quoteDealReview');
      }
      await approval.act(p,{},'acceptDeal');
    } else {
      if(lost) await sales.act(t,{...close,deal:String(competitor)},'submit',{},422);
      await sales.act(t,close);
    }
    const finished=await sales.get(id);
    assert.equal(finished.phase,'done');
    stats.offer+=expected;stats.won+=deal;if(lost)stats.lost+=expected;
    await compare(number);
    ledger.push([number,cases[kind],salesId,costId,approverId,rows,costSum,expected,expected-costSum,second?'不含税':'含税',
      'V'+ed,pages,lost?'丢标':'中标',deal,competitor,finished.rev,'通过']);
    console.log(number,cases[kind],expected,deal,finished.rev);
  }
  const output=(filename,rows)=>writeFileSync(join(out,filename),'\uFEFF'+rows.map(r=>r.join(',')).join('\r\n')+'\r\n');
  output('1E9模拟报价20单.csv',[['报价编号','场景','销售','核算','批准','行数','成本','批准价','计价毛利','税别','批准版','PDF页数','结果','我方成交','竞争方成交','流程版本号','逐单核对'],...ledger]);
  output('1E9看板逐单核对.csv',[['检查时点','月报价','原月中标','月失标','月仅中标','年报价','原年中标','年失标','未结案','年仅中标'],...checks]);
  for(const actor of Object.values(users))assert.equal((await actor.call('/quote-work?tab=todo')).total,0);
  console.log('OK',stats);
}

if(process.argv[2]==='--empty-pilot'){
  const base='data/1e9-trial',out='data/qa-1e9/files';
  const url='http://127.0.0.1:14889', status=await(await fetch(url+'/healthz')).json();
  assert(status.stage==='1E-9' && status.pilot && status.ready);
  if(existsSync(out))throw Error('已存在验收目录，禁止覆盖');
  mkdirSync(out,{recursive:true});
  const users={};
  for(const line of readFileSync(join(base,'local','试用账号.txt'),'utf8').trim().split(/\r?\n/).slice(1)){
    const [,id,password]=line.split('\t'); users[id]=await login(url,id,password);
  }
  await runSamples(users,out);
}
