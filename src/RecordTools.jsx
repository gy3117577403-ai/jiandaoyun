import { people } from './directory.js';
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  CornerUpLeft,
  Forward,
  PauseCircle,
  RotateCcw,
  UserRoundCheck,
} from 'lucide-react';
import { access, calculate, empty } from '../shared/model.js';
import { assignmentUsers } from '../shared/participants.js';
import { quoteCandidate, quoteSchema } from '../shared/quote-directory.js';
import { holdSettlement } from '../shared/quote-amounts.js';
import { Dialog, Control } from './ui.jsx';

import {procurementPrint} from '../shared/materials.js';
import {MaterialPaper} from './MaterialPaper.jsx';

const commands = {
  back: ['手动回退', CornerUpLeft],
  transfer: ['转交', Forward],
  reassign: ['调整办理人', UserRoundCheck],
  withdraw: ['撤回到备案', CornerUpLeft],
  terminate: ['结束流程', PauseCircle],
  reactivate: ['激活流程', RotateCcw],
  handover: ['指定交接人', UserRoundCheck],
};
const prompts = {
  transfer: '将本节点转交给另一位办理人，按当前权限保存页面中的修改。',
  withdraw: '撤回后，发起人可修改并重新提交。',
  terminate: '当前待办和后续提醒将关闭，单据保留在工作台。',
  reactivate: '恢复结束时的节点，并重新分配待办。',
  reassign: '调整当前待办的办理人，原单据版本及办理历史继续保留。',
  handover: '交接人可以办理原配置中分配给交接人的后续节点。',
};
export function RecordTools({ doc, action, busy, comment, setComment, values }) {
  const [mode, setMode] = useState(''),
    [note, setNote] = useState(''),
    [target, setTarget] = useState('');
  const a = doc.canAct ? doc.permissionNode?.actions || {} : {};
  const routing = doc.routing;
  const kitBack=doc.form==='kit-production'&&mode==='back';
  const workshop=!!doc.schema.production?.workshop, workshopBack=workshop&&mode==='back';
  const materialBack=doc.schema.materialRule?.branchReturn&&['purchase','powder'].includes(doc.node)&&mode==='back';
  const tracking = doc.form === 'quote' && doc.node === 'track' && quoteSchema(doc.schema) && !doc.schema.flow.parallel;
  const member = id => people.find(p => p.id === id)?.name || id;
  const members = ids => ids?.map(member).join('、') || '无';
  const clearRelay = '__remove_relay__';
  const relay = routing?.relay;
  const activating = mode === 'reactivate' && !!routing;
  const mayChoose = activating && !!routing.eligible;
  const selection = ['back', 'transfer', 'reassign', 'handover'].includes(mode);
  const targetRequired = selection || (activating && routing.issues?.length > 0);
  const hasIssue = activating && !!routing.issues?.length;
  const pick = value => ({id:value, label:member(value)+' · '+value});
  const withdrawLabel = doc.schema.flow.parallel
    ? '撤回到' + doc.schema.flow.nodes.find((n) => n.kind === 'start')?.label
    : commands.withdraw[0];
  const title = workshopBack ? '退回返工' : mode === 'withdraw' ? withdrawLabel : commands[mode]?.[0];
  const options =
    mode === 'back'
      ? (doc.backTargets || []).map((id) => ({
          id,
          label: doc.schema.flow.nodes.find((n) => n.id === id)?.label || id,
        }))
      : routing && mode === 'handover'
        ? (relay?.options || []).map(o => o.id ? pick(o.id) : {id:clearRelay,label:'取消交接，恢复原分配'})
      : routing && (mayChoose || ['transfer','reassign'].includes(mode))
        ? (routing.eligible || []).map(pick)
      : ['transfer', 'reassign', 'handover'].includes(mode)
        ? people
            .filter(
              (p) =>
                p.active &&
                (doc.form !== 'quote' || quoteCandidate(doc.schema,
                  doc.schema.flow.nodes.find(n => n.id === (mode === 'handover' ? 'business' : doc.node)), p, doc.owner)) &&
                (mode === 'handover' || !assignmentUsers(doc.assigned, people).includes(p.id)),
            )
            .map((p) => ({ id: p.id, label: p.name + ' · ' + p.id }))
        : [];
  const visible = {
    back: !!doc.backTargets?.length,
    transfer: doc.phase === 'active' && a.transfer,
    withdraw: doc.canWithdraw,
    terminate: doc.id && doc.canTerminate,
    reactivate: doc.canReactivate,
    handover: doc.canHandover,
    reassign: doc.canReassign,
  };
  const nextUsers = mode === 'handover' ?
    relay?.options.find(o => o.id === (target === clearRelay ? '' : target))?.next :
    target ? [target] : activating ? routing.resume : [];
  const broken =
    doc.canAct && doc.schema.flow.edges.find((e) => e.disabled && e.issue && e.from === doc.node);
  return (
    <>
      {tracking && doc.canAct && (values.result || !empty(values.deal)) && (
        <p className="qt-alert" role="status">
          {holdSettlement(doc.schema.flow)
            ? '成交金额和结案结果只在结案后计入看板，暂存和待复批期间仍按未结案统计。'
            : '暂存的结案信息会影响原看板。「仅中标成交」只统计已提交结案的中标单。'}
          {values.result === 'lost' && !!Number(values.deal) && doc.schema.flow.amountRules?.lostDeal !== 'zero' &&
            '丢标填非零成交价会影响原中标总额，「仅中标成交」不计入此单。请核对金额。'}
        </p>
      )}
      {broken && (
        <div role="status" className="source-issue">
          <strong>此节点有一条失效连线</strong>
          <p>
            {broken.issue}{' '}
            {doc.node === 'approve' && values.approvalOpinion === 'no'
              ? '当前选择“不同意”，提交会停留在报价批准。可先暂存，或手动回退到获准节点。'
              : '未匹配有效分支时保留当前待办。'}
          </p>
        </div>
      )}
      {a.comment && (
        <Control label="操作意见">
          <textarea
            aria-label="操作意见"
            maxLength="4000"
            rows="2"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Control>
      )}
      <div className="record-commands" id="record-commands">
        {a.print && (
          <button
            className="btn mini"
            disabled={busy}
            onClick={() => action('submit', { print: true })}
          >
            <Printer size={14} />
            {doc.form === 'quote' ? '提交并打印内部审批表' : a.printLabel || '提交并打印'}
          </button>
        )}
        {Object.entries(commands)
          .filter(([k]) => visible[k])
          .map(([k, [title, I]]) => (
            <button
              key={k}
              className="btn mini"
              disabled={busy}
              onClick={() => {
                setMode(k);
                setTarget('');
                setNote('');
              }}
            >
              <I size={14} />
            {k === 'back' && workshop ? '退回返工' : k === 'withdraw' ? withdrawLabel : title}
            </button>
          ))}
      </div>
      {mode && (
        <Dialog
          title={title}
          onClose={() => setMode('')}
          footer={
            <>
              <button className="btn" onClick={() => setMode('')}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={
                  busy || (targetRequired && !target) || ((materialBack||workshopBack||kitBack)&&!note.trim())
                }
                onClick={() => {
                  setMode('');
                  action(mode, {
                    ...(target && {target:mode === 'handover' && target === clearRelay ? '' : target}),
                    ...(routing && note.trim() && {routeNote:note.trim()}),
                    ...(materialBack&&{materialReason:note.trim()}),
                    ...(workshopBack&&{workshopReason:note.trim()}),
                    ...(kitBack&&{kitReason:note.trim()}),
                  });
                }}
              >
                  确认{title}
              </button>
            </>
          }
        >
          {kitBack?<><p>仅退回本批的上一步。清除退回工序及后续确认，重新提交后须依次复核。</p>
            <Control label="退回原因"><textarea aria-label="成套退回原因" rows={3} maxLength={300} value={note} onChange={e=>setNote(e.target.value)}/></Control>
          </>:doc.form==='kit-shipping'&&mode==='back'?<p>{doc.values?.postedAt?'仅补正信息，不撤销首次出库或二次扣库。':doc.node==='approve'?'回到原申请人，经核实后重提。已选柜码将释放。':'退回上一步，保留发货柜码占用。'}</p>:doc.form==='sheet-shipping'&&mode==='back'?<p>{doc.shipping?.posted?'退回上一步补正，保留原实发流水，不重复扣库。':
            doc.node==='approve'?'回到申请或修改环节，释放本单订单占用。':'退回上一步重新核对，释放已锁实物，保留订单占用。'} 未提交的修改将放弃。</p>:doc.form==='sheet-stock'&&mode==='back'?<p>退回原申请人并释放整单预占。未提交的实收修改将放弃，重提时重新核对余量。</p>:workshopBack?<><p>{doc.node==='inspect'?'退回装配后须重新提交成品检验。':'只撤回本批选中工序的完成记录，保留其他支路。退回焊接件折弯时，焊接也需要重做。返工后须重新送检。'}</p>
            <Control label="返工原因"><textarea aria-label="返工原因" rows={3} maxLength={500} placeholder="请说明不合格项和返工要求" value={note} onChange={e=>setNote(e.target.value)}/></Control>
          </>:materialBack?<><p>只退回当前分支给技术员。当前分支的确认选项将清空，其他分支保持原结果。</p>
            <Control label="退回原因"><textarea aria-label="物料退回原因" rows={3} maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></Control>
          </>:prompts[mode] && <p>{prompts[mode]}</p>}
          {mode === 'back' && tracking && (
            <p className="qt-alert">回退后当前对客报价单失效，跟进记录保留。结案结果、成交价格和丢标原因仅留在流程动态中，重新批准后需重新填写结案信息。</p>
          )}
          {routing && <div className="qt-preview">
            <strong>{doc.schema.flow.nodes.find(n => n.id === doc.node)?.label || '当前任务'}</strong>
            {activating ? <p>原办理人　{members(routing.resume)}</p> : <p>当前办理人　{members(routing.current)}</p>}
            {mode === 'handover' && <><p>原交接人　{relay?.prior ? member(relay.prior) : '未指定'}</p>
              <p>适用节点　{relay?.nodes.join('、')}</p>
              <p>{relay?.here ? '同步更新当前待办，任一人办理即可。' : '当前任务不变，进入上述节点时重新计算候选人。'}</p></>}
            {['transfer','reassign'].includes(mode) && <p>只影响本次待办，保留节点截止时间。回退重进后按流程重新分配。</p>}
            {mode === 'back' && !tracking && <p>按页面当前可编辑内容保存，重新进入审批时需重选审批意见。</p>}
            {hasIssue && <p className="qt-alert">{routing.issues.join('、')}。{mayChoose ? '请重新指定办理人。' : '请联系具备改派权限的管理员。'}</p>}
          </div>}
          {(selection || mayChoose) && (
            <Control label={mode === 'back' ? '回退目标' : '选择成员'}>
              <select
                aria-label={mode === 'back' ? '回退目标' : '选择成员'}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">{mayChoose && !hasIssue ? '恢复原办理人' : '请选择'}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Control>
          )}
          {routing && <>
            {selection && !options.length && <p className="qt-alert">暂无可用选项，请核对启用状态、岗位和节点授权。</p>}
            {nextUsers?.length > 0 && mode !== 'back' && <p className="qt-next">操作后办理人　{members(nextUsers)}</p>}
            <Control label="流程调整说明（选填）">
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={300}
                placeholder="说明原因，供有流程动态权限的成员查阅" />
            </Control>
          </>}
        </Dialog>
      )}
    </>
  );
}
function printValue(f, data, sources) {
  const v = data[f.id];
  if (v == null || v === '') return '—';
  if (f.type === 'member') return people.find((p) => p.id === v)?.name || '—';
  if (f.type === 'lookup')
    return (
      data._labels?.[f.id] ||
      sources[f.source]?.rows?.find((r) => r.id === v)?.values[f.display] ||
      '—'
    );
  if (f.options) return f.options.find((o) => o.id === v)?.label || '—';
  if (f.type === 'file') return v.map((a) => a.name).join('、') || '—';
  return String(v);
}
export function PrintDocument({ snapshot }) {
  if (!snapshot) return null;
  const { doc, values, sources, comment } = snapshot,
    { schema: s, permissionNode: n } = doc;
  const paper=procurementPrint(doc,values,people);
  if(paper)return createPortal(<article className="print-sheet"><MaterialPaper paper={paper}/></article>,document.body);
  const data = calculate(s.fields, values, { schema: s, node: n }).values;
  const visible = s.fields.filter((f) => access(s, n, f) !== 'hide' && f.type !== 'heading');
  return createPortal(
    <article className="print-sheet">
      <h1>{s.title}{doc.form === 'quote' && ' · 内部审批表'}</h1>
      <p>
        {n.label} · {data.contractNo || data.quoteNo || ''}
      </p>
      {s.tabs.map((t) => {
        const fs = visible.filter((f) => f.tab === t.id);
        return (
          fs.length > 0 && (
            <section key={t.id}>
              <h2>{t.title}</h2>
              {fs.map((f) => (
                <div key={f.id}>
                  <b>{f.label}</b>
                  <span>
                    {f.type === 'table'
                      ? (data[f.id] || []).map((r, i) => (
                          <span key={r._row || i}>
                            {f.columns
                              .filter((c) => access(s, n, c, f) !== 'hide')
                              .map((c) => c.label + ' ' + printValue(c, r, sources))
                              .join(' · ')}
                            <br />
                          </span>
                        ))
                      : printValue(f, data, sources)}
                  </span>
                </div>
              ))}
            </section>
          )
        );
      })}
      {comment && <p>操作意见　{comment}</p>}
    </article>,
    document.body,
  );
}
