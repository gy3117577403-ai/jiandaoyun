import {A2,INTERNAL,assemblyForms,assemblyStarters} from '../shared/assembly.js';
import {kitForms,KIT_PLAN,KIT_SHIP,kitStarters} from '../shared/kit.js';
import {SHIP,planners,shipPrices} from '../shared/shipping.js';
import {STOCK,stockRoles,moneyFields} from '../shared/stock.js';
import {workshopRoles} from '../shared/workshop.js';
import {PRODUCTION,starterRoles} from '../shared/production.js';
import { actionLabels, scopeLabels, fieldModes, systemFields, quoteActions, flowControls, splitManagement } from '../shared/rights.js';
import { roles, people, allFields, access, activeNode } from '../shared/model.js';
import { hasRole, assignmentUsers } from '../shared/participants.js';
import { fail, transaction, version, formRow, entryNode, mayStart, getRecord, recordContext, present } from './store.mjs';
import { principal, isAdmin } from './accounts.mjs';
import { operation } from './quote-audit.mjs';

const group = (id, name, scope, actions, settings = {}) => ({
  id,
  name,
  scope,
  actions,
  roles: [],
  members: [],
  departments: [],
  everyone: false,
  fieldMode: 'all',
  fields: [],
  ...settings,
});
const quoteServiceFields = [
  'sysCreator',
  'sysSubmitted',
  'sysUpdated',
  'sysPhase',
  'sysTask',
  'briefTitle',
  'costTitle',
  'commercialTitle',
  'auditTitle',
  'approvalTitle',
  'trackingTitle',
  'quoteNo',
  'customer',
  'owner',
  'project',
  'projectType',
  'estimator',
  'approver',
  'briefNote',
  'due',
  'files',
  'total',
  'costFile',
  'costNote',
  'offer',
  'profit',
  'quotedRate',
  'offerFile',
  'offerNote',
  'opinion',
  'approvalOpinion',
  'followups',
  'followAt',
  'followNote',
  'result',
  'deal',
  'dealRate',
  'lossReason',
];
const technicalFields = [
  'sysUpdated',
  'sysPhase',
  'sysTask',
  'costDivider',
  'quoteNo',
  'customer',
  'issuer',
  'project',
  'projectType',
  'estimator',
  'approver',
  'briefNote',
  'due',
  'files',
  'files2',
  'files3',
  'files4',
  'total',
  'cabinetQty',
  'costFile',
  'costNote',
  'costActor',
  'costAt',
];
export function defaultGroups(form, s) {
  if(assemblyForms.includes(form)){
    const participants=form===A2?['sales','service','a1Review','a1Finance','manager','kitEngineer','kitManager','a1DesignLead','a1Pmc','kitBuyer']:
      form===INTERNAL?['kitEngineer','a1DesignLead','tech','a1Procurement','a1Powder','kitLead']:
      ['a1Plan','a1SheetClerk','kitCourier','a1ShipKit','a1Review','kitLead','kitClerk','sales','service'];
    const view=['kitLead','kitClerk','kitManager','a1Plan','a1SheetClerk','a1DesignLead','a1ShipKit','a1Review'];
    const fields=['sysCreator','sysTask','sysPhase','sysUpdated','contractNo','number','buyer','customer','orderItems',
      'itemName','productCode','cabinet','spec','quantity','netQty','qty','codes','cabinetCodes','internalNo','technicalOwner',
      'designedAt','internalAt','deliveryAt','due','receivedAt','sentAt','drawingDue','designedBy','component','color','packing','job','internalCode','purchaseNo','itemCode','qtyUnit','urgency'];
    return [
      group('start','发起登记','own',['start'],{roles:assemblyStarters[form],fieldMode:'node'}),
      group('handle','成套办理','related',['read','handle','file','summary'],{roles:participants,fieldMode:'node'}),
      group('view','订单进度','all',['read','summary'],{roles:view,fieldMode:'list',
        fields:fields.filter(k=>k.startsWith('sys')||s.fields.some(f=>f.id===k||f.columns?.some(c=>c.id===k)))})
    ];
  }
  if(kitForms.includes(form)){
    const participants=form===KIT_PLAN?['kitClerk','a1ShipKit','kitLead','kitQuality','kitInspect','kitWire']:
      form===KIT_SHIP?['kitClerk','a1Review','kitLead','a1ShipPlanner','a1ShipDriver','a1ShipLoad','a1ShipFinance','a1ShipWarehouse']:['kitStock'];
    const view=form===KIT_SHIP?['kitClerk','a1Review','a1ShipFinance']:['kitClerk','kitLead','a1ShipWarehouse',...(form===KIT_PLAN?[]:['kitStock'])];
    return [
      group('start','成套发起','own',['start'],{roles:kitStarters[form],fieldMode:'node'}),
      group('handle','成套办理','related',['read','handle'],{roles:participants,fieldMode:'node'}),
      group('view','成套业务查看','all',['read','summary'],{roles:view}),
      ...(form===KIT_SHIP?[group('receipts','财务回单附件','all',['file'],{
        roles:['a1ShipFinance','kitClerk','a1Review'],fieldMode:'list',fields:['scan']})]:[])
    ];
  }
  if(form===SHIP){
    const sales=['sales','a1Review'];
    const staff=[...planners,'a1ShipWarehouse','a1ShopLead'];
    const view=s.fields.flatMap(f=>[f.id,...(f.columns||[]).map(c=>c.id)])
      .filter(k=>![...shipPrices,'reason','scan','decision','lineKey','archived'].includes(k));
    const participants=[...sales,...staff,'a1ShipKit','a1ShipPlanner','a1ShipLoad','a1ShipDriver','a1ShipFinance'];
    return [
      group('start','销售发起','own',['start'],{roles:sales,fieldMode:'node'}),
      group('handle','发货办理','related',['read','handle'],{roles:participants,fieldMode:'node'}),
      group('priceView','发货全单查看','all',['read','summary'],{roles:[...sales,'a1ShipFinance']}),
      group('archive','财务回单附件','all',['file'],{roles:['a1ShipFinance',...sales],fieldMode:'list',fields:['scan']}),
      group('view','生产与仓库查看','all',['read','summary'],{roles:staff,fieldMode:'list',
        fields:[...view,'sysTask','sysPhase','sysCreator','sysSubmitted','sysUpdated']})
    ];
  }
  if(form===STOCK){
    const view=s.fields.flatMap(f=>[f.id,...(f.columns||[]).map(c=>c.id)]).filter(k=>!moneyFields.includes(k));
    return [
      group('start','入库发起','own',['start'],{roles:['a1SheetClerk'],fieldMode:'node'}),
      group('handling','入库办理','related',['read','handle'],{roles:['a1SheetClerk','a1SheetStock'],fieldMode:'node'}),
      group('view','入库单查看','all',['read','summary'],{roles:stockRoles,fieldMode:'list',
        fields:[...view,'sysTask','sysPhase','sysCreator','sysSubmitted','sysUpdated']}),
      group('salesCopy','入库抄送','related',['read'],{roles:['sales','a1Review'],fieldMode:'node'})
    ];
  }
  if(form===PRODUCTION){
    return [
      group('start','发起生产计划','own',['start'],{roles:starterRoles,fieldMode:'node'}),
      group('handling',s.production?.workshop?'我的生产计划及车间任务':'我的生产计划及首道任务','related',['read','handle','file'],
        {roles:[...starterRoles,'a1SheetCut','a1SheetInstall',...(s.production?.workshop?workshopRoles:[])],fieldMode:'node'}),
    ];
  }
  if(form==='sheet-design'){
    const designers=['tech','a1DesignLead'];
    return [
      group('start','钣金设计填报','own',['start'],{roles:designers,fieldMode:'node'}),
      group('own','我的设计确认','own',['read','file','handle'],{roles:designers,fieldMode:'node'}),
      group('view','设计完成查看','all',['read','file'],{roles:['a1DesignLead','a1LayoutLead'],fieldMode:'node'}),
    ];
  }
  const involved = group(
    'participants',
    '流程参与及本人记录',
    'related',
    ['handle', 'read', 'summary', 'export', 'file', 'reference'],
    {
      roles: Object.keys(roles).filter((role) => !['admin', 'observer'].includes(role) && !role.startsWith('kit') && (form === 'a1-contract' ? !role.startsWith('a1Ship')&&![...starterRoles,'a1SheetCut','a1SheetInstall','a1SheetBend','a1SheetWeld','a1SheetInspect','a1SheetStock'].includes(role) : !role.startsWith('a1'))),
      fieldMode: 'node',
    },
  );
  if (form === 'quote') {
    const ids = new Set(allFields(s).map(f => f.id));
    const visible = new Set([...ids,...systemFields.map(f => f.id)]);
    involved.roles = involved.roles.filter(r => r !== 'tech');
    const manage = Object.keys(flowControls);
    const ownControls = ['read','reassign','terminate','reactivate','file'];
    return [
      group('init', '发起流程', 'own', ['start'], { roles: ['sales', 'service', 'review'], fieldMode: 'node' }),
      group('manage', '管理全部流程', 'all', ['read', ...manage, 'file', 'reference','batchPrint'], {
        members: ['service'], editFields: [],
      }),
      group('read', '查看全部流程', 'all', ['read', 'file', 'reference','batchPrint'], {
        members: ['observer'], editFields: [],
      }),
      group('close', '销售服务组-结束和激活流程', 'own', ownControls, {
        roles: ['sales','service'], editFields: [],
        fieldMode: 'list',
        fields: quoteServiceFields,
      }),
      group('full', '所有权限', 'related', [...ownControls, 'export', 'reference', 'editRecord','deleteRecord','batchPrint','recordExport'], {
        roles: ['review'],
        editFields: quoteServiceFields.filter(id => !id.startsWith('sys') && !id.endsWith('Title')),
        fieldMode: 'list',
        fields: quoteServiceFields,
      }),
      group('tech', '技术部', 'related', ['read', 'file', 'recordExport','editRecord'], {
        members: ['tech'], editFields: [],
        fieldMode: 'list',
        fields: technicalFields,
      }),
      group('serviceAdmin', '销售服务组_管理员', 'related', ownControls, {
        editFields: [],
        fieldMode: 'list',
        fields: quoteServiceFields,
      }),
      involved,
      group('portfolio', '看板全局汇总（试用）', 'all', ['summary', 'export'], {
        roles: ['review', 'manager', 'approval', 'service'],
      }),
    ].map((g) =>
      g.fieldMode === 'list'
        ? {
            ...g,
            editFields: g.editFields.filter(id => ids.has(id)),
            fields: g.fields.filter(id => visible.has(id)),
          }
        : g,
    );
  }
  // Raw shared directories are maintained by administrators. A bound selector
  // may read only its declared mapping columns, independently of list access.
  if (s.catalog && ['customers','issuers','salesRegistry'].includes(form)) {
    const keys = form === 'customers' ? ['company','short','rep','customerCode'] :
      form === 'issuers' ? ['company','contractCode','issuerShort','issuerCode'] : ['personName','delegate'];
    const roles = form === 'salesRegistry' ? ['sales','review','approval','service'] :
      ['sales','service','review','cost','approval','manager'];
    return [
      group('summary','基础资料简表','all',['read'],{ roles,fieldMode:'list',
        fields:keys.filter(id => s.fields.some(f => f.id === id)) }),
      group('mapped','表单指定字段引用','all',['reference'],{ roles }),
    ];
  }
  const start = s.flow.enabled && s.flow.nodes.find((n) => n.kind === 'start')?.assign;
  const starter =
    form === 'a1-contract'
      ? { roles: ['sales', 'service', 'review', ...(s.flow.parallel ? ['a1LegacyStarter', 'a1Review'] : [])] }
      : start?.mode === 'role'
        ? { roles: [start.value] }
        : { everyone: true };
  const groups = [group('start', '发起登记', 'own', ['start'], starter), involved];
  if (s.catalog)
    groups.push(
      group('catalog', '已登记资料', 'all', ['read', 'reference', 'file'], { everyone: true }),
    );
  if (s.flow.management?.operators?.length)
    groups.push(
      group('manage', '流程管理', 'all', ['read', 'manage', 'file'], {
        roles: s.flow.management.operators,
      }),
    );
  if (s.flow.management?.readers?.length)
    groups.push(
      group('view', '流程查看', 'all', ['read', 'file'], { roles: s.flow.management.readers }),
    );
  return groups;
}
const adminGroup = group('system', '系统管理员', 'all', Object.keys({...actionLabels,...quoteActions}));
export const policyGroups = (u, form, s) => u.policies?.[form] ?? defaultGroups(form, s);
export function includesMember(g, u) {
  return (
    g.everyone ||
    g.roles.some((r) => hasRole(u, r)) ||
    g.members.includes(u.id) ||
    (!!u.department && g.departments.includes(u.department))
  );
}
export function rowAccess(row, u) {
  const history = JSON.parse(row.history),
    directory = u.directory || people;
  const assigned = assignmentUsers(row.assigned, directory).includes(u.id);
  const related =
    assigned ||
    row.owner === u.id ||
    history.some((h) => h.actor === u.id || h.copies?.some((c) => c.users.includes(u.id)));
  return {
    own: row.owner === u.id,
    related,
    assigned,
    department:
      !!u.department && directory.find((p) => p.id === row.owner)?.department === u.department,
    all: true,
  };
}
export function grants(u, form, s, action, relation) {
  if (u.active === false) return [];
  if (hasRole(u, 'admin')) return [adminGroup];
  return policyGroups(u, form, s).filter(
    (g) => includesMember(g, u) && (g.actions.includes(action) ||
      (Object.hasOwn(flowControls, action) && g.actions.includes('manage'))) && (!relation || relation[g.scope]),
  );
}
export function permitsField(groups, id, nodeAllows = false) {
  return groups.some(
    (g) => g.fieldMode === 'all' || (g.fieldMode === 'node' ? nodeAllows : g.fields.includes(id)),
  );
}
export function permitsEdit(groups, id) {
  return groups.some(g => permitsField([g], id, true) && (g.editFields == null || g.editFields.includes(id)));
}
export function registerPolicies(app, db, admin, clock = () => new Date()) {
  app.get('/api/forms/quote/rights/preview', admin, (req, res) => {
    if (!req.user.directory.some(p => p.id === req.query.member && p.active))
      fail(422, '请选择启用的成员');
    const user = principal(db, req.query.member);
    const row = req.query.record ? getRecord(db, req.query.record) : null;
    if (row && row.form !== 'quote') fail(422, '只支持报价记录');
    const latest = formRow(db, 'quote').published;
    const s = version(db,'quote',row?.ver || latest);
    const canStart = mayStart(version(db,'quote',latest),user,'quote');
    const ctx = row && recordContext(row,s,user,{ db });
    const relation = row && rowAccess(row,user);
    const view = ctx && present(db,row,user);
    const node = row ? ctx?.node : canStart && entryNode(s,user,'quote');
    const groups = isAdmin(user) ? [adminGroup] : policyGroups(user,'quote',s)
      .filter(g => includesMember(g,user) && (!relation || relation[g.scope]));
    const fields = [];
    function collect(f, parent) {
      const mode = access(s,node,f,parent);
      if (mode === 'hide' || (ctx && f.type === 'file' && !permitsField(ctx.fileGrants,f.id,true))) return;
      fields.push({ id:f.id, label: (parent ? parent.label + ' · ' : '') + f.label,
        editable: mode === 'edit' && !f.system && !f.derive && !['serial','heading'].includes(f.type)
          && (f.type !== 'formula' || !!f.allowOverride) });
      for (const c of f.columns || []) collect(c,f);
    }
    if (node) for (const f of s.fields) collect(f);
    if (ctx) fields.push(...systemFields.filter(f => ctx.metadata(f.id)));
    const actions=view ? Object.keys(flowControls).filter(k => view['can' + k[0].toUpperCase() + k.slice(1)]) : [];
    if (view && grants(user,'quote',s,'recordExport',relation).length) actions.push('recordExport');
    if (view?.canHandover && ctx.metadata('sysCreator') && grants(user,'quote',s,'batchHandover',relation).length)
      actions.push('batchHandover');
    res.json({ canStart, readable: !!node, handle: row ? !!ctx?.canAct : canStart, fields,
      groups: groups.map(g => g.name),
      stage: row ? (activeNode(s, row.node)?.label || '已归档') : '新建备案',
      actions });
  });
  const read = (id) => {
    const f = formRow(db, id);
    const s = f.published ? version(db, id, f.published) : JSON.parse(f.draft);
    const saved = db.prepare('SELECT * FROM form_rights WHERE form=?').get(id);
    return {
      form: id,
      title: s.title,
      rev: saved?.rev || 0,
      groups: saved ? (id === 'quote' ? splitManagement(JSON.parse(saved.body)) : JSON.parse(saved.body)) : defaultGroups(id, s),
      fields: [...allFields(s), ...systemFields].map(({ id, label, type }) => ({ id, label, type })),
    };
  };
  app.get('/api/forms/:id/rights', admin, (req, res) => res.json(read(req.params.id)));
  app.put('/api/forms/:id/rights', admin, (req, res) =>
    transaction(db, () => {
      const prev = read(req.params.id),
        groups = req.body.groups;
      if (prev.rev !== req.body.rev) fail(409, '权限已更新，请重新载入');
      if (!Array.isArray(groups) || groups.length > 64) fail(422, '权限分组格式无效');
      const seen = new Set(),
        known = new Set(prev.fields.map((f) => f.id));
      // A reusable source can have different versioned fields. Existing grants for an older version stay valid.
      for (const r of db.prepare('SELECT schema FROM versions WHERE form=?').all(prev.form))
        for (const f of allFields(JSON.parse(r.schema))) known.add(f.id);
      const clean = groups.map((g) => {
        const strings = (values, valid) =>
          Array.isArray(values) && values.every((v) => typeof v === 'string' && valid(v));
        if (
          !g ||
          typeof g.id !== 'string' ||
          !/^[\w-]{1,100}$/.test(g.id) ||
          seen.has(g.id) ||
          typeof g.name !== 'string' ||
          !g.name.trim() ||
          g.name.length > 90 ||
          !Object.hasOwn(scopeLabels, g.scope) ||
          !Object.hasOwn(fieldModes, g.fieldMode) ||
          typeof g.everyone !== 'boolean' ||
          !strings(g.actions, (x) => Object.hasOwn(actionLabels, x) || (prev.form === 'quote' && Object.hasOwn(quoteActions,x))) ||
          !strings(g.roles, (x) => Object.hasOwn(roles, x)) ||
          !strings(g.members, (x) => req.user.directory.some((p) => p.id === x)) ||
          !strings(g.departments, (x) => !!x.trim() && x.length <= 80) ||
          !strings(g.fields, (x) => known.has(x)) ||
          (prev.form === 'quote' && g.editFields != null && !strings(g.editFields, x =>
            known.has(x) && !systemFields.some(f => f.id === x) && (g.fieldMode !== 'list' || g.fields.includes(x))))
        )
          fail(422, '请检查权限组名称、成员、范围和字段');
        seen.add(g.id);
        return group(g.id, g.name.trim(), g.scope, [...new Set(g.actions)], {
          everyone: g.everyone,
          roles: g.roles,
          members: g.members,
          departments: g.departments,
          fieldMode: g.fieldMode,
          fields: g.fields,
          ...(prev.form === 'quote' && g.editFields != null && { editFields: [...new Set(g.editFields)] }),
        });
      });
      db.prepare(
        'INSERT INTO form_rights VALUES(?,?,?) ON CONFLICT(form) DO UPDATE SET rev=excluded.rev,body=excluded.body',
      ).run(prev.form, prev.rev + 1, JSON.stringify(clean));
      if (prev.form === 'quote') {
        const changes = clean.filter(g => JSON.stringify(g) !== JSON.stringify(prev.groups.find(p => p.id === g.id)))
          .map(g => g.name);
        const removed = prev.groups.filter(p => !clean.some(g => g.id === p.id)).map(p => p.name);
        operation(db,req.user,clock().toISOString(),'rights',{rev:prev.rev+1,changes,removed});
      }
      res.json(read(prev.form));
    }),
  );
}
