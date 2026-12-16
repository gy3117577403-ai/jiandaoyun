import { allFields, access } from '../shared/model.js';
import {
  newKey,
  formRow,
  version,
  recordContext,
  getRecord,
  entryNode,
  mayStart,
  allowedFile,
  fail,
  transaction,
} from './store.mjs';
export function registerFiles(app, db) {
  app.post('/api/files/content', async (req, res) => {
    const { form, field, record, ver, task } = req.query;
    const row = record ? getRecord(db, String(record)) : null,
      f = formRow(db, row?.form || String(form)),
      v = row?.ver || f.published;
    if (v !== Number(ver)) fail(409, '表单版本已变更');
    const s = version(db, f.id, v),
      ctx = row
        ? recordContext(row, s, req.user, { db, taskId: task })
        : { canAct: mayStart(s, req.user, f.id), node: entryNode(s,req.user,f.id) };
    const target = allFields(s).find((x) => x.id === field && x.type === 'file'),
      parent = s.fields.find((x) => x.columns?.some((c) => c.id === field));
    if (!ctx?.canAct || !target || access(s, ctx.node, target, parent) !== 'edit')
      fail(403, '此处无权上传附件');
    let name;
    try {
      name = decodeURIComponent(req.get('X-File-Name') || '');
    } catch {
      fail(422, '文件名无效');
    }
    if (!name.trim() || name.length > 230 || /[\r\n\0]/.test(name)) fail(422, '文件名无效');
    const limit = (target.maxMB || 5) * 1048576,
      id = newKey('file');
    if (Number(req.get('content-length')) > limit)
      fail(413, '附件超过 ' + (target.maxMB || 5) + ' MB');
    const insert = db.prepare('INSERT INTO file_parts VALUES(?,?,?)');
    let chunks = [],
      buffered = 0,
      size = 0,
      index = 0;
    const flush = () => {
      if (!buffered) return;
      insert.run(id, index++, Buffer.concat(chunks, buffered));
      chunks = [];
      buffered = 0;
    };
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) fail(413, '附件超过 ' + (target.maxMB || 5) + ' MB');
        chunks.push(chunk);
        buffered += chunk.length;
        if (buffered >= 1024 * 1024) flush();
      }
      flush();
      transaction(db, () => {
        db.prepare('INSERT INTO files VALUES(?,?,?,?,NULL)').run(
          id,
          req.user.id,
          name,
          'application/octet-stream',
        );
        db.prepare('INSERT INTO file_sizes VALUES(?,?)').run(id, size);
      });
    } catch (e) {
      db.prepare('DELETE FROM file_parts WHERE file=?').run(id);
      throw e;
    }
    res.status(201).json({ id, name, size });
  });
  app.get('/api/files/:id', async (req, res, next) => {
    const file = db
      .prepare(
        'SELECT f.id,f.name,b.size FROM files f JOIN file_sizes b ON f.id=b.file WHERE f.id=?',
      )
      .get(req.params.id);
    if (!file) return next();
    if (!allowedFile(db, file.id, req.user)) fail(403, '无权下载此附件');
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
    });
    const part = db.prepare('SELECT bytes FROM file_parts WHERE file=? AND part=?');
    for (let i = 0; !res.destroyed; i++) {
      const row = part.get(file.id, i);
      if (!row) break;
      if (!res.write(Buffer.from(row.bytes)))
        await new Promise((resolve) => {
          const done = () => {
            res.off('close', done);
            res.off('drain', done);
            resolve();
          };
          res.once('close', done);
          res.once('drain', done);
        });
    }
    res.end();
  });
}
