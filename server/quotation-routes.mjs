import { fail, getRecord, recordContext, version } from './store.mjs';
import { currentQuotation } from './quotation.mjs';
import { documentName } from './quotation-format.mjs';

const formats = {
  preview: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function registerQuotations(app, db) {
  app.get('/api/records/:id/quotation/:edition/:format', async (req, res) => {
    const { id, edition, format } = req.params;
    if (!Object.hasOwn(formats, format)) fail(404, '不支持的报价单格式');
    const row = getRecord(db, id);
    const schema = version(db, row.form, row.ver);
    const ctx = recordContext(row, schema, req.user, { db });
    const q = currentQuotation(db, row, schema, req.user, ctx);
    if (!q) fail(403, '当前没有可用的对客报价单，请确认审批状态和导出权限');
    if (String(q.edition) !== edition) fail(409, '该报价单已失效，请重新打开记录查看最新版');
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
    if (req.method === 'HEAD') return res.status(200).end();
    const content = format === 'xlsx'
      ? await (await import('./quotation-excel.mjs')).renderWorkbook(q)
      : await (await import('./quotation-paper.mjs')).renderPaper(q, format === 'pdf');
    // A return or a fresh approval may have committed while the renderer was running.
    if (!db.prepare('SELECT 1 FROM quote_documents WHERE record=? AND edition=? AND revoked_rev IS NULL').get(id, q.edition))
      fail(409, '报价已退回或更新，请重新打开记录');
    res.set('Content-Type', formats[format]);
    if (format === 'preview') {
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
    } else {
      const file = documentName(q) + '.' + format;
      res.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(file));
    }
    res.send(content);
  });
}
