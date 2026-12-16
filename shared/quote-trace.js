import { isQuote, reviewId } from './quote-control.js';

export const routingActions = ['back','withdraw','reassign','handover','transfer','terminate','reactivate'];
const reassignment = new Set(['转交','指定交接人','调整办理人']);
export const sameVisit = event => event.from === event.to && reassignment.has(event.action);
export const arrival = (history,node) => history.findLast(h => h.entered && h.to === node && !sameVisit(h));
export const isReturn = h => !!h && (['手动回退','撤回','退回成交'].includes(h.action) ||
  (['review','approve'].includes(h.from) && ['start','cost','business'].includes(h.to)));
export const traceEnabled = schema => isQuote(schema) && schema.flow.enabled && !schema.flow.parallel &&
  schema.flow.dynamics !== false;

// Build visits from the recorded route, never infer completion from the node's display order.
export function traceModel(doc) {
  const flow = doc.schema.flow;
  const nodes = [];
  const walk = id => {
    const n = flow.nodes.find(n => n.id === id);
    if (!n || ['cc','end'].includes(n.kind) || nodes.includes(n)) return;
    nodes.push(n);
    for (const edge of flow.edges) if (edge.from === id && !edge.disabled) walk(edge.to);
  };
  walk(flow.nodes.find(n => n.kind === 'start')?.id);
  for (const n of flow.nodes) walk(n.id);
  nodes.push(...flow.nodes.filter(n => n.kind === 'end'));
  const copies = flow.nodes.filter(n => n.kind === 'cc');
  const history = doc.history || [];
  const review = flow.dealReview?.enabled || history.some(h => h.from === reviewId || h.to === reviewId) || doc.node === reviewId;
  if (review && !nodes.some(n => n.id === reviewId)) {
    const index = nodes.findIndex(n => n.kind === 'end');
    nodes.splice(index < 0 ? nodes.length : index,0,{id:reviewId,kind:'stage',label:'成交价复批'});
  }
  const visits = new Map(), paths = [], deliveries = new Map();
  const visit = (node, at, entry) => {
    if (!visits.has(node)) visits.set(node,[]);
    const list = visits.get(node);
    const step = { node, at, entry, count:list.length+1, events:[] };
    list.push(step);
    return step;
  };
  let current;
  const events = history.map((event,index) => {
    if (!current || current.node !== event.from)
      current = visit(event.from, event.action === '保存' ? event.at : null);
    const moved = !!event.entered && !sameVisit(event);
    const item = { ...event, index, visit:current.count, moved, returned:isReturn(event),
      elapsed:current.at && (event.action === '结束流程' || (moved && event.action !== '激活流程'))
        ? Math.max(0,Date.parse(event.at)-Date.parse(current.at)) : null };
    current.events.push(item);
    for (const id of event.route?.copyNodes || []) {
      if (!deliveries.has(id)) deliveries.set(id,[]);
      deliveries.get(id).push(item);
    }
    if (moved || event.action === '结束流程') {
      // Reactivation starts one new visit. The stopped interval is not another task.
      if (event.action !== '激活流程') current.exit = item;
      if (moved && event.from !== event.to) paths.push(item);
      if (moved) current = visit(event.to,event.at,item);
    }
    return item;
  });
  if (!visits.has(doc.node) && doc.node) visit(doc.node,null);
  return {nodes,copies,visits,paths,events,deliveries};
}
