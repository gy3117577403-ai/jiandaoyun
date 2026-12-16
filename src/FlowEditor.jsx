import React, { useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Handle,
  Position,
  Background,
  Controls,
  MarkerType,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Plus,
  Workflow,
  Mail,
  GitBranch,
  UserRound,
  Play,
  Flag,
  Trash2,
  Expand,
  ChevronRight,
  Settings2,
  ArrowRight,
  PanelRightOpen,
} from 'lucide-react';
import { roles, allFields, uid, choice, access, conditionFields } from '../shared/model.js';
import { people } from './directory.js';
import { isQuote } from '../shared/quote-control.js';
import { QuoteRule } from './QuoteRule.jsx';
import { Control, Switch, IconBtn, Tip, Dialog } from './ui.jsx';
import { participantLabel, Participants, NodeSettings, FlowSettings } from './NodeSettings.jsx';
import EdgeConditions from './EdgeConditions.jsx';
const kinds = { start: '发起节点', stage: '办理节点', cc: '抄送节点', end: '结束节点' };
function permissionDefault(schema, node, field) {
  const parent = schema.fields.find((f) => f.columns?.some((c) => c.id === field.id));
  const permissions = { ...node.permissions };
  delete permissions[field.id];
  const value = access(schema, { ...node, permissions }, field, parent);
  return '默认 · ' + { edit: '可写', read: '只读', hide: '隐藏' }[value];
}
const sides = [Position.Top, Position.Right, Position.Bottom, Position.Left];
function ports(type, primary) {
  return sides.map((side) => (
    <Handle
      key={type + side}
      id={type + '-' + side}
      type={type}
      position={side}
      isConnectable={side === primary}
      className={side === primary ? '' : 'aux-port'}
    />
  ));
}
const directAssembly=e=>e.to==='assembly'&&['start','planReview'].includes(e.from);
function edgePorts(nodes, e, vertical,workshop) {
  const a = nodes.find((n) => n.id === e.from),
    b = nodes.find((n) => n.id === e.to);
  if (!a || !b) return {};
  const dx = b.x - a.x,
    dy = b.y - a.y;
  let start, end;
  if(workshop&&directAssembly(e)){
    start=end=e.from==='start'?'left':'right';
  } else if (vertical && dy > 110) {
    start = 'bottom';
    end = 'top';
  } else if (Math.abs(dx) < 80 && dy < -55) {
    start = 'right';
    end = 'right';
  } else if (Math.abs(dy) > 55 && Math.abs(dx) < 1.45 * Math.abs(dy)) {
    start = dy > 0 ? 'bottom' : 'top';
    end = dy > 0 ? 'top' : 'bottom';
  } else {
    start = dx >= 0 ? 'right' : 'left';
    end = dx >= 0 ? 'left' : 'right';
  }
  return { sourceHandle: 'source-' + start, targetHandle: 'target-' + end };
}
function FlowCard({ data }) {
  const I =
    data.kind === 'start'
      ? Play
      : data.kind === 'end'
        ? Flag
        : data.kind === 'cc'
          ? Mail
          : UserRound;
  return (
    <div className={'flow-card ' + data.kind + (data.active ? ' chosen' : '')}>
      {data.kind !== 'start' && ports('target', Position.Left)}
      <div className="flow-kind">
        <span>
          <I size={14} />
        </span>
        {kinds[data.kind]}
      </div>
      <strong>{data.label}</strong>
      {data.kind !== 'end' && <small>{data.assignText}</small>}
      {!['end', 'cc'].includes(data.kind) && ports('source', Position.Right)}
    </div>
  );
}
const nodeTypes = { stageCard: FlowCard };
function describe(n, s) {
  if ((s.production || s.assembly) && n.kind === 'start') return '按发布权限发起';
  const a = n.assign || {};
  if (a.mode === 'anyOf') return a.targets.map((t) => participantLabel(t, s)).join(' / ');
  return a.mode === 'field'
    ? '由「' + (s.fields.find((f) => f.id === a.value)?.label || '未选成员字段') + '」指定'
    : a.mode === 'role'
      ? roles[a.value] || '未选角色'
      : a.mode === 'any'
        ? '所有试用成员'
        : '流程发起人';
}
function conditionLabel(e, s) {
  if (e.disabled) return '条件失效 · 已停用';
  if (!e.when) return '';
  const c = e.when;
  if (s.production && c.mode==='all' && c.conditions?.length===2 && c.conditions.every(x=>!x.conditions))
    return c.conditions.map(when=>conditionLabel({when},s)).join(' · ');
  if (c.conditions) return (c.mode === 'any' ? '任一' : '全部') + '条件 · ' + c.conditions.length + ' 项';
  const f = conditionFields(s).find((f) => f.id === c.field);
  if (!f) return '字段待配置';
  if (c.op === 'in')
    return (Array.isArray(c.value) ? c.value : [])
      .map((v) => f.options?.find((o) => o.id === v)?.label || v)
      .join(' / ');
  if (c.op === 'empty' || c.op === 'filled') return f.label + (c.op === 'empty' ? '为空' : '有值');
  const value = f.id === 'sysCreator' ? (people.find((p) => p.id === c.value)?.name || '成员待配置') : choice(f)
    ? f.options.find((o) => o.id === c.value)?.label || '选项待配置'
    : c.value;
  if (choice(f) && c.op === 'eq') return value;
  const operator = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤' }[c.op] || '';
  return [f.label, operator, value].join(' ');
}
function FlowBody({ schema: s, onChange, sources }) {
  const flow = s.flow;
  const change = (p) => onChange({ ...s, flow: { ...flow, ...p } });
  const [selected, setSelected] = useState(
      flow.nodes.find((n) => n.kind === 'stage')?.id || flow.nodes[0]?.id,
    ),
    [part, setPart] = useState('base'),
    [wire, setWire] = useState(null),
    [openSide, setOpenSide] = useState(false);
  const graph = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const node = flow.nodes.find((n) => n.id === selected),
    edge = flow.edges.find((e) => e.id === selected);
  useEffect(
    () =>
      setNodes(
        flow.nodes.map((n) => ({
          id: n.id,
          type: 'stageCard',
          position: { x: n.x, y: n.y },
          data: { ...n, active: n.id === selected, assignText: describe(n, s) },
        })),
      ),
    [flow.nodes, selected, s.fields],
  );
  const edges = useMemo(
    () =>
      flow.edges.map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        ...edgePorts(flow.nodes, e, !!s.production, s.production?.workshop),
        type: s.production&&!(s.production.workshop&&directAssembly(e))?'default':'smoothstep',
        label: conditionLabel(e, s),
        labelBgPadding: [5, 4],
        labelBgBorderRadius: 4,
        labelStyle: { fontSize: 10, fill: '#53516b' },
        labelBgStyle: { fill: '#faf9ff' },
        style: {
          stroke: e.disabled
            ? '#b66b21'
            : e.id === selected
              ? '#6359d9'
              : e.when
                ? s.production&&e.from==='planReview'?'#369889':'#9f99dc'
                : '#a6afbe',
          strokeDasharray: e.disabled ? '6 4' : undefined,
          strokeWidth: e.id === selected ? 2.5 : 1.5,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: e.id === selected ? '#6359d9' : '#a6afbe',
        },
        interactionWidth: 25,
      })),
    [flow.nodes, flow.edges, s.fields, selected, s.production],
  );
  const patchNode = (p) =>
    change({ nodes: flow.nodes.map((n) => (n.id === selected ? { ...n, ...p } : n)) });
  const patchEdge = (p) =>
    change({ edges: flow.edges.map((e) => (e.id === selected ? { ...e, ...p } : e)) });
  const setSel = (id) => {
    setSelected(id);
    setPart('base');
    setOpenSide(true);
  };
  function connect(from, to) {
    if (
      !from ||
      !to ||
      from === to ||
      ['cc', 'end'].includes(flow.nodes.find((n) => n.id === from)?.kind) ||
      flow.nodes.find((n) => n.id === to)?.kind === 'start'
    )
      return;
    const e = { id: uid('edge'), from, to };
    if (
      !flow.parallel && flow.nodes.find((n) => n.id === to)?.kind !== 'cc' &&
      flow.edges.some(
        (x) =>
          x.from === from &&
          !x.when &&
          !x.disabled &&
          flow.nodes.find((n) => n.id === x.to)?.kind !== 'cc',
      )
    )
      e.when = { field: '', op: 'eq', value: '' };
    change({ edges: [...flow.edges, e] });
    setSel(e.id);
    setWire(null);
  }
  function addNode(kind) {
    const p = graph.screenToFlowPosition({
      x: window.innerWidth * 0.44,
      y: window.innerHeight * 0.55,
    });
    const n = {
      id: uid('node'),
      kind,
      label: kind === 'cc' ? '新抄送节点' : '新办理节点',
      reselectOnReturn: false,
      x: Math.round(p.x),
      y: Math.round(p.y),
      assign:
        kind === 'cc'
          ? { mode: 'anyOf', targets: [{ mode: 'creator' }] }
          : { mode: 'role', value: 'review' },
      permissions: {},
    };
    change({ nodes: [...flow.nodes, n] });
    setSel(n.id);
  }
  return (
    <div className={'flow-layout ' + (openSide ? 'side-open' : '')}>
      <main className="flow-main">
        <div className="flow-toolbar">
          <span>
            <Workflow size={16} />
            <strong>流程画布</strong>
            <small>{flow.nodes.length} 个节点</small>
          </span>
          <div>
            {isQuote(s) && <QuoteRule schema={s} change={change} />}
            <button className="btn mini" onClick={() => addNode('cc')} disabled={!flow.enabled}>
              <Mail size={14} />
              抄送节点
            </button>
            <button className="btn mini" onClick={() => addNode('stage')} disabled={!flow.enabled}>
              <Plus size={14} />
              办理节点
            </button>
            <button
              className="btn mini"
              onClick={() =>
                setWire({
                  from: flow.nodes.find((n) => n.kind !== 'end')?.id,
                  to: flow.nodes.find((n) => n.kind === 'end')?.id,
                })
              }
              disabled={!flow.enabled}
            >
              <GitBranch size={14} />
              添加连线
            </button>
            <IconBtn label="适应画布" onClick={() => graph.fitView({ padding: 0.18 })}>
              <Expand size={16} />
            </IconBtn>
            <button
              className="small-panel-toggle"
              onClick={() => setOpenSide(!openSide)}
              aria-label="流程属性"
            >
              <PanelRightOpen size={15} />
            </button>
          </div>
        </div>
        {flow.enabled ? (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={(_, n) =>
              change({
                nodes: flow.nodes.map((x) =>
                  x.id === n.id ? { ...x, x: n.position.x, y: n.position.y } : x,
                ),
              })
            }
            onConnect={(c) => connect(c.source, c.target)}
            onNodeClick={(_, n) => setSel(n.id)}
            onEdgeClick={(_, e) => setSel(e.id)}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1.15 }}
            minZoom={0.2}
            maxZoom={2}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1.2} color="#d8d9e4" />
            <Controls showInteractive={false} />
          </ReactFlow>
        ) : (
          <div className="flow-disabled">
            <span className="hero-icon">
              <Workflow />
            </span>
            <h2>普通表单</h2>
            <p>当前表单提交后直接登记。启用流程可设置办理人和审批条件。</p>
            <button className="btn primary" onClick={() => change({ enabled: true })}>
              启用流程
            </button>
          </div>
        )}
      </main>
      <aside className="inspector flow-inspector">
        <div className="panel-title">
          <h2>流程属性</h2>
          <Settings2 size={16} />
        </div>
        <div className="inspector-body">
          <Switch
            label="启用审批流程"
            checked={flow.enabled}
            onChange={(v) => change({ enabled: v })}
          />
          {flow.enabled && <FlowSettings schema={s} change={change} />}
          {flow.enabled && node && (
            <>
              <div className="prop-heading">{kinds[node.kind]}</div>
              <div className="segmented">
                <button className={part === 'base' ? 'active' : ''} onClick={() => setPart('base')}>
                  节点设置
                </button>
                <button
                  className={part === 'perms' ? 'active' : ''}
                  onClick={() => setPart('perms')}
                >
                  字段权限
                </button>
              </div>
              {part === 'base' ? (
                <>
                  <Control label="节点名称">
                    <input
                      value={node.label}
                      onChange={(e) => patchNode({ label: e.target.value })}
                    />
                  </Control>
                  {node.kind === 'cc' && (
                    <Participants
                      label="抄送对象"
                      items={node.assign.targets}
                      schema={s}
                      onChange={(targets) => patchNode({ assign: { mode: 'anyOf', targets } })}
                    />
                  )}
                  {!['cc', 'end'].includes(node.kind) && (
                    <>
                      <Control label={node.kind === 'start' ? '发起范围' : '办理人来源'}>
                        <select
                          disabled={!!s.production && node.kind==='start'}
                          value={node.assign.mode}
                          onChange={(e) =>
                            patchNode({
                              assign: {
                                mode: e.target.value,
                                value: e.target.value === 'role' ? 'review' : '',
                                ...(e.target.value === 'anyOf'
                                  ? { targets: [{ mode: 'creator' }] }
                                  : {}),
                              },
                            })
                          }
                        >
                          {(node.kind === 'start'
                            ? [
                                ['any', s.production?'在「发布权限」中设置发起岗位':'所有成员'],
                                ['role', '指定角色'],
                              ]
                            : [
                                ['role', '指定角色'],
                                ['field', '表单成员字段'],
                                ['creator', '流程发起人'],
                                ['anyOf', '候选成员中任一人办理'],
                              ]
                          ).map(([k, v]) => (
                            <option value={k} key={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </Control>
                      {node.assign.mode === 'anyOf' && (
                        <Participants
                          label="候选办理人"
                          items={node.assign.targets}
                          schema={s}
                          onChange={(targets) => patchNode({ assign: { mode: 'anyOf', targets } })}
                        />
                      )}
                      {node.assign.mode === 'role' && (
                        <Control label="办理角色">
                          <select
                            value={node.assign.value}
                            onChange={(e) =>
                              patchNode({ assign: { mode: 'role', value: e.target.value } })
                            }
                          >
                            {Object.entries(roles).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </Control>
                      )}
                      {node.assign.mode === 'field' && (
                        <Control label="成员字段">
                          <select
                            value={node.assign.value}
                            onChange={(e) =>
                              patchNode({ assign: { mode: 'field', value: e.target.value } })
                            }
                          >
                            <option value="">选择字段</option>
                            {s.fields
                              .filter((f) => f.type === 'member')
                              .map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.label}
                                </option>
                              ))}
                          </select>
                        </Control>
                      )}
                    </>
                  )}
                  <NodeSettings node={node} schema={s} patch={patchNode} />
                  <div className="prop-heading">流转出口</div>
                  {!flow.parallel && node.kind === 'stage' &&
                    flow.edges.some(
                      (e) =>
                        e.from === node.id &&
                        e.when &&
                        choice(s.fields.find((f) => f.id === e.when.field)),
                    ) && (
                      <Switch
                        label="返回此节点时重新选择分支选项"
                        checked={node.reselectOnReturn ?? true}
                        onChange={(value) => patchNode({ reselectOnReturn: value })}
                      />
                    )}
                  {flow.edges
                    .filter((e) => e.from === node.id)
                    .map((e) => (
                      <button className="edge-link" key={e.id} onClick={() => setSel(e.id)}>
                        <ArrowRight size={14} />
                        <span>
                          {flow.nodes.find((n) => n.id === e.to)?.label || '目标缺失'}
                          <small>{conditionLabel(e, s) || (flow.parallel ? '无条件进入' : '默认流转')}</small>
                        </span>
                        <ChevronRight size={14} />
                      </button>
                    ))}
                  {['stage', 'cc'].includes(node.kind) && (
                    <button
                      className="text-btn danger"
                      onClick={() => {
                        if (!window.confirm('移除这个节点及其连线？')) return;
                        change({
                          nodes: flow.nodes.filter((n) => n.id !== node.id),
                          edges: flow.edges.filter((e) => e.from !== node.id && e.to !== node.id),
                        });
                        setSelected(flow.nodes.find((n) => n.kind === 'start')?.id);
                      }}
                    >
                      <Trash2 size={13} />
                      删除节点
                    </button>
                  )}
                </>
              ) : (
                <>
                  <Control label="未配置字段的权限">
                    <select
                      value={node.defaultPermission || ''}
                      onChange={(e) => patchNode({ defaultPermission: e.target.value })}
                    >
                      <option value="">按字段类型</option>
                      <option value="hide">隐藏</option>
                      <option value="read">只读</option>
                      <option value="edit">可写</option>
                    </select>
                  </Control>
                  <p className="field-help">
                    明细列继承子表权限。子表只读或隐藏时，该权限适用于整行。
                  </p>
                  {allFields(s).map((f) => (
                    <label className="permission-row" key={f.id}>
                      <span>
                        {s.fields.includes(f) ? '' : '↳ '}
                        {f.label}
                      </span>
                      <select
                        aria-label={f.label + '权限'}
                        value={node.permissions?.[f.id] || ''}
                        onChange={(e) => {
                          const p = { ...node.permissions };
                          if (e.target.value) p[f.id] = e.target.value;
                          else delete p[f.id];
                          patchNode({ permissions: p });
                        }}
                      >
                        <option value="">{permissionDefault(s, node, f)}</option>
                        <option value="edit">可写</option>
                        <option value="read">只读</option>
                        <option value="hide">隐藏</option>
                      </select>
                    </label>
                  ))}
                </>
              )}
            </>
          )}
          {flow.enabled && edge && (
            <>
              <div className="prop-heading">流转连线</div>
              {edge.issue && (
                <div role="status" className="source-issue">
                  {edge.issue}
                </div>
              )}
              {edge.disabled && <p className="field-help">此连线保留在流程图中，办理时跳过。</p>}
              {['from', 'to'].map((k, i) => (
                <Control key={k} label={i ? '目标节点' : '起点节点'}>
                  <select value={edge[k]} onChange={(e) => patchEdge({ [k]: e.target.value })}>
                    {flow.nodes
                      .filter((n) => (i ? n.kind !== 'start' : n.kind !== 'end'))
                      .map((n) => (
                        <option value={n.id} key={n.id}>
                          {n.label}
                        </option>
                      ))}
                  </select>
                </Control>
              ))}
              {edge.note && <p className="field-help">{edge.note}</p>}
              <EdgeConditions schema={s} edge={edge} change={(when) => patchEdge({ when })} />
              <button
                className="text-btn danger"
                onClick={() => {
                  change({ edges: flow.edges.filter((e) => e.id !== edge.id) });
                  setSelected(edge.from);
                }}
              >
                <Trash2 size={14} />
                删除连线
              </button>
            </>
          )}
          {flow.enabled && !node && !edge && <Tip>选择一个节点或连线编辑属性。</Tip>}
        </div>
      </aside>
      {openSide && (
        <button
          className="panel-shade"
          aria-label="关闭流程属性"
          onClick={() => setOpenSide(false)}
        />
      )}
      {wire && (
        <Dialog
          title="添加流转连线"
          onClose={() => setWire(null)}
          footer={
            <>
              <button className="btn" onClick={() => setWire(null)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!wire.from || !wire.to || wire.from === wire.to}
                onClick={() => connect(wire.from, wire.to)}
              >
                添加连线
              </button>
            </>
          }
        >
          {['from', 'to'].map((k, i) => (
            <Control key={k} label={i ? '目标节点' : '起点节点'}>
              <select
                value={wire[k] || ''}
                onChange={(e) => setWire({ ...wire, [k]: e.target.value })}
              >
                {flow.nodes
                  .filter((n) => (i ? n.kind !== 'start' : n.kind !== 'end'))
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
              </select>
            </Control>
          ))}
        </Dialog>
      )}
    </div>
  );
}
export default function FlowEditor(props) {
  return (
    <ReactFlowProvider>
      <FlowBody {...props} />
    </ReactFlowProvider>
  );
}
