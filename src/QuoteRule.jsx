import React, { useState } from 'react';
import { GitPullRequest } from 'lucide-react';
import { defaultReview, reviewEligible, ruleError, describeReview, variance } from '../shared/quote-control.js';
import { defaultAmounts, amountConfigError } from '../shared/quote-amounts.js';
import { people } from './directory.js';
import { Dialog, Issues } from './ui.jsx';

const rangeOptions = [
  ['legacy','沿用原表范围'], ['nonnegative','允许 0，禁止负数'], ['positive','必须大于 0'],
];
const costActions = [['reason','必须说明原因'], ['block','禁止提交']];

function Settings({ schema, close, change }) {
  const [rule, setRule] = useState({ ...defaultReview, ...schema.flow.dealReview });
  const [amounts, setAmounts] = useState({ ...defaultAmounts, ...schema.flow.amountRules });
  const [sample, setSample] = useState('9500');
  const error = amountConfigError(schema, amounts) || ruleError(schema, rule, people);
  const demo = !error && Number(sample) >= 0 && variance(rule, '10000', sample);
  const select = (key, title, options) => (
    <label>{title}
      <select aria-label={title} value={amounts[key]}
        onChange={e => setAmounts({ ...amounts, [key]:e.target.value })}>
        {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
  const field = key => ({ value: rule[key], onChange: e => setRule({ ...rule, [key]:e.target.value }) });
  const toggle = (key, label) => (
    <label className="ql-inline"><input type="checkbox" checked={amounts[key]}
      onChange={e => setAmounts({ ...amounts, [key]:e.target.checked })}/>{label}</label>
  );
  return <Dialog title="报价金额规则" wide onClose={close} footer={<>
    <button className="btn" onClick={close}>取消</button>
    <button className="btn primary" disabled={!!error} onClick={() => {
      change({ amountRules: amounts, dealReview:rule }); close();
    }}>应用到草稿</button>
  </>}>
    <div className="ql-form qa-settings">
      <p>应用到草稿后，保存并发布才会影响新发起的报价。已发起的单据继续使用原版本。</p>
      <section>
        <h3>成本核算与商务报价</h3>
        <div className="qa-pair">
          {select('missingCost','成本单价留空',[['warn','提示并按 0 计算'], ...costActions])}
          {select('zeroCost','明确填 0 的成本',[['allow','允许零成本'], ...costActions])}
        </div>
        <p>需要说明时，在该行备注填写原因。没有明细、手填总成本为 0 时，在成本核算说明中填写。暂存时允许补填。</p>
        {toggle('costNonnegative','禁止负成本、负复核金额和负柜数，成本明细数量必须大于 0')}
        {select('offerRange','商务单价和报价总额',rangeOptions)}
        <p>开启范围校验后，明细数量必须大于 0。总额按原表取整后判断，手填总额同样校验。</p>
      </section>
      <section>
        <h3>项目跟踪与结案</h3>
        <div className="qa-pair">
          {select('wonRange','中标成交价',rangeOptions)}
          {select('lostDeal','丢标成交价',[
            ['warn','仅提示，沿用原表'], ['zero','必须填 0'], ['reason','仅允许非负，非零须说明'],
          ])}
        </div>
        {toggle('requireLossReason','丢标原因始终必填，包括成交价格为 0 时')}
        <p>丢标不触发低价复批。非零金额会影响原看板的中标总额。启用成交限制或复批时，结案前仅保留暂存值，看板在结案后计入。</p>
      </section>
      <section>
        <h3>成交价偏差复批</h3>
        <label className="ql-inline"><input type="checkbox" checked={rule.enabled}
          onChange={e => setRule({ ...rule, enabled:e.target.checked })}/>中标结案时检查成交价</label>
        {rule.enabled && <>
          <fieldset>
            <label>偏差方向<select aria-label="偏差方向" {...field('direction')}>
              <option value="below">仅降价</option><option value="either">涨价或降价</option>
            </select></label>
            <label>比较方式<select aria-label="比较方式" {...field('unit')}>
              <option value="percent">比例（%）</option><option value="amount">金额（元）</option>
            </select></label>
            <label>复批触发条件<select aria-label="复批触发条件" value={rule.inclusive ? 'gte' : 'gt'}
              onChange={e=>setRule({...rule,inclusive:e.target.value==='gte'})}>
              <option value="gt">超过限额</option><option value="gte">达到或超过限额</option>
            </select></label>
            <label>偏差限额（{rule.unit === 'percent' ? '%' : '元'}）<input aria-label="偏差限额" inputMode="decimal" {...field('limit')} /></label>
            <label>复批人<select aria-label="复批人" {...field('reviewer')}>
              <option value="original">该版报价的批准人</option>
              {people.filter(reviewEligible).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
            <label>试算成交价（元）<input inputMode="decimal" value={sample} onChange={e=>setSample(e.target.value)}/></label>
          </fieldset>
          <div className="ql-note" role="status">
            <strong>试算基准为 10,000 元　{demo ? (demo.needsReview ? '需要复批' : '无需复批') : '请核对试算值和限额'}</strong>
            <p>实际以本版批准总额为准，价格不变不复批。复批时须填写偏差原因。发起人、申请人均不能自批，退回后由跟踪人重新办理。</p>
          </div>
        </>}
      </section>
      <Issues items={error ? [error] : []} />
    </div>
  </Dialog>;
}

export function QuoteRule({ schema, change }) {
  const [open, setOpen] = useState(false);
  const rule = schema.flow.dealReview;
  return <>
    <button className="btn mini ql-config" onClick={() => setOpen(true)}
      title={rule?.enabled ? describeReview(rule) : '配置成本、报价、成交价和复批条件'}>
      <GitPullRequest size={14} />金额规则 · 复批{rule?.enabled ? '已开' : '关闭'}
    </button>
    {open && <Settings schema={schema} change={change} close={() => setOpen(false)} />}
  </>;
}
