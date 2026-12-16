import { makeFlow } from '../shared/model.js';
import { fullQuote, catalogDefinitions, referenceExamples } from './quote-definition.mjs';
import { checkSchema } from '../shared/validation.js';
export function installQuote(db, catalogs, stamp,blank=false) {
  if (db.prepare('SELECT 1 FROM studio_updates WHERE id=?').get('quote-full-v3')) return;
  const putForm = db.prepare('INSERT INTO forms VALUES(?,?,1,1,?)');
  const putVersion = db.prepare('INSERT INTO versions VALUES(?,?,?,?)');
  for (const [id, title, fields] of catalogDefinitions) {
    if (db.prepare('SELECT id FROM forms WHERE id=?').get(id)) continue;
    const s = {
      title,
      description: '报价管理关联资料',
      catalog: true,
      tabs: [{ id: 'base', title: '资料' }],
      fields,
      flow: makeFlow(),
    };
    const json = JSON.stringify(s);
    putForm.run(id, json, stamp);
    putVersion.run(id, 1, json, stamp);
  }
  for (const [id, form, values] of blank?[]:referenceExamples)
    db.prepare('INSERT OR IGNORE INTO records VALUES(?,?,1,?,NULL,NULL,?,?,?,?,?)').run(
      id,
      form,
      'admin',
      'stored',
      JSON.stringify(values),
      '[]',
      1,
      stamp,
    );
  const issues = checkSchema(fullQuote, catalogs(db));
  if (issues.length) throw Error(issues.join('、'));
  const f = db.prepare("SELECT * FROM forms WHERE id='quote'").get(),
    old = db
      .prepare('SELECT schema FROM versions WHERE form=? AND ver=?')
      .get('quote', f.published);
  const next = f.published + 1,
    json = JSON.stringify(fullQuote),
    untouched = f.draft === old.schema;
  putVersion.run('quote', next, json, stamp);
  db.prepare("UPDATE forms SET published=?,draft=?,rev=rev+1,updated=? WHERE id='quote'").run(
    next,
    untouched ? json : f.draft,
    stamp,
  );
  db.prepare('INSERT INTO studio_updates VALUES(?,?)').run('quote-full-v3', stamp);
}
