import React, { useState } from 'react';
import {tsv,pastedRows} from '../shared/table-paste.js';
import { Dialog, Issues } from './ui.jsx';

export default function TableCopy({ table, rows, columns, sources, onAppend }) {
  const [open, setOpen] = useState(''), [buffer, setBuffer] = useState('');
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  if (!columns.length) return null;
  const begin = (mode) => {
    const selected = [columns.map((column) => column.label)];
    if (mode === 'copy') for (const row of rows) selected.push(columns.map((column) =>
      row._labels?.[column.id] ?? column.options?.find((o) => o.id === row[column.id])?.label ?? row[column.id]));
    setBuffer(mode === 'copy' ? tsv(selected) : '');
    setError('');
    setMessage('');
    setOpen(mode);
  };
  async function copy() {
    try { await navigator.clipboard.writeText(buffer); setMessage('已复制到剪贴板'); }
    catch { setMessage('可选中文本后按 Ctrl+C 复制'); }
  }
  function append() {
    setError('');
    try {
      const added=pastedRows(table,columns,rows,sources,buffer);
      onAppend(added);
      setOpen('');
    } catch (e) { setError(e.message); }
  }
  return <>
    {rows.length > 0 && <button className="text-btn" type="button" onClick={() => begin('copy')}>复制字段</button>}
    {onAppend && <button className="text-btn" type="button" onClick={() => begin('paste')}>粘贴明细</button>}
    {open && <Dialog title={open === 'copy' ? '复制字段' : '粘贴明细'} wide onClose={() => setOpen('')}
      footer={<button type="button" className="btn primary" onClick={open === 'copy' ? copy : append}>
        {open === 'copy' ? '复制到剪贴板' : '追加到明细'}
      </button>}>
      {open === 'paste' && <p className="field-help">从 Excel 粘贴。首行为字段名时可调整顺序、只粘贴部分列，未提供的列使用默认值。无表头时按以下顺序粘贴。</p>}
      {open === 'paste' && <p className="field-help">{columns.map((x) => x.label).join(' · ')}</p>}
      <Issues items={error ? [error] : []} />
      <textarea className="copy-table-text" aria-label="明细文本" rows="10" readOnly={open === 'copy'} value={buffer} onChange={(e) => setBuffer(e.target.value)} />
      {message && <p role="status" className="field-help">{message}</p>}
    </Dialog>}
  </>;
}
