import {hasInternal} from './internal-sheet.mjs';
import {checkAssemblyPublication} from './a2-forms.mjs';
import { checkSchema } from '../shared/validation.js';
import { allFields } from '../shared/model.js';
import { sourcesFor, version, fail } from './store.mjs';

export function validatePublication(db, id, schema, members) {
  const sources = sourcesFor(db);
  const issues = checkSchema(schema, sources, members, id);
  issues.push(...checkAssemblyPublication(schema,id));
  if(['a2-assembly','a2-internal','c3-transfer','sheet-production','sheet-stock'].includes(id)){
    const config=schema.assembly||schema.receipt||schema.production;
    if(hasInternal(db)!==(config?.internal===true)||config?.internal&&!schema.production?.workshop&&id==='sheet-production')
      issues.push('请保留本站内部钣金逐柜生产、包装、入库与转序配置');
  }
  if (sources[id]) {
    const updated = { ...sources, [id]: { schema, rows: [] } };
    for (const v of db.prepare('SELECT form,ver,schema FROM versions').all()) {
      const other = JSON.parse(v.schema);
      if (
        !allFields(other).some(
          (f) => (f.type === 'lookup' && f.source === id) || f.derive?.catalog === id,
        )
      )
        continue;
      const errors = checkSchema(other, updated, members, v.form).filter((p) =>
        ['带出字段', '显示字段', '关联资料表', '关联展示字段', '联动资料', '回写目标字段', '回写需要选择'].some((label) =>
          p.includes(label),
        ),
      );
      if (errors.length)
        issues.push(other.title + ' v' + v.ver + ' 仍引用此表：' + errors.join('、'));
    }
  }
  if (issues.length) fail(422, '发布检查未通过', issues);
}
// Caller holds the transaction. Identical definitions reuse the immutable published version.
export function publishDefinition(db, id, schema, members, stamp) {
  validatePublication(db, id, schema, members);
  const f = db.prepare('SELECT published FROM forms WHERE id=?').get(id);
  if (!f) fail(404, '表单不存在');
  if (f.published && JSON.stringify(version(db, id, f.published)) === JSON.stringify(schema))
    return f.published;
  const next = f.published + 1;
  db.prepare('INSERT INTO versions VALUES(?,?,?,?)').run(id, next, JSON.stringify(schema), stamp);
  return next;
}
