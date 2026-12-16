import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, FileDown, FileSpreadsheet, FileCheck2, Printer } from 'lucide-react';
import { Dialog, Issues } from './ui.jsx';
import {expiry} from '../shared/quote-pilot.js';
import {businessTime} from '../shared/participants.js';
import './quotation.css';

export default function CustomerQuotation({ record, quote }) {
  const paper = useRef(null);
  const [preview, setPreview] = useState(''), [ready, setReady] = useState(false);
  const [printHint, setPrintHint] = useState(false);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const base = '/api/records/' + encodeURIComponent(record) + '/quotation/' + quote.edition + '/';
  const close = () => { setPreview(''); setReady(false); setError(''); setPrintHint(false); };

  function loadPages(event) {
    const pages = event.currentTarget.contentDocument?.querySelectorAll('body > svg');
    if (!pages?.length || !paper.current) return;
    // Only the isolated, server-rendered pages enter the print tree, including on Ctrl+P.
    paper.current.replaceChildren(...Array.from(pages, (page) => page.cloneNode(true)));
    setReady(true);
  }
  useEffect(() => {
    if (!preview) return;
    const shortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (ready) request('print');
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [preview, ready, busy]);

  async function request(mode) {
    if (busy) return;
    setBusy(mode);
    setError('');
    try {
      const print = mode === 'print';
      const res = await fetch(base + (print ? 'preview' : mode), {
        method: print ? 'HEAD' : 'GET', cache: 'no-store',
      });
      if (!res.ok) {
        if (res.status === 401) window.dispatchEvent(new Event('studio-session-ended'));
        if ([401, 403, 404, 409].includes(res.status)) close();
        throw Error((await res.json().catch(() => ({}))).message || '报价单已失效或不可访问，请刷新记录');
      }
      if (print) {
        if (!paper.current || !ready) return;
        setPrintHint(true);
        window.print();
      } else if (mode === 'preview') {
        setReady(false);
        setPreview(await res.text());
      } else {
        const link = document.createElement('a');
        const url = URL.createObjectURL(await res.blob());
        const name = res.headers.get('content-disposition')?.split("filename*=UTF-8''")[1];
        link.download = name ? decodeURIComponent(name) : '报价单.' + mode;
        link.href = url;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (e) {
      setError(e.message || '获取报价单失败，请重试');
    } finally {
      setBusy('');
    }
  }
  const downloads = <>
    <button type="button" className="btn" disabled={!!busy} onClick={() => request('pdf')}>
      <FileDown size={15} />{busy === 'pdf' ? '正在生成…' : '导出 PDF'}
    </button>
    <button type="button" className="btn" disabled={!!busy} onClick={() => request('xlsx')}>
      <FileSpreadsheet size={15} />{busy === 'xlsx' ? '正在生成…' : '导出 Excel'}
    </button>
  </>;
  return <>
    <section className="customer-quote" aria-label="对客报价单">
      <FileCheck2 size={22} />
      <div className="customer-quote-id">
        <strong>对客报价单</strong>
        <span>第 {quote.edition} 版</span>
        <small>{quote.number}　{quote.date}</small>
        {quote.until && <small>{quote.basis} · 有效至 {quote.until} <b className="pilot-urgent">{expiry(quote.until,businessTime().slice(0,10))}</b></small>}
      </div>
      <strong className="customer-quote-total">¥ {quote.total.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}</strong>
      <div className="actions">
        <button type="button" className="btn primary" disabled={!!busy} onClick={() => request('preview')}>
          <Eye size={15} />{busy === 'preview' ? '正在载入…' : '预览与打印'}
        </button>
        {downloads}
      </div>
    </section>
    {!preview && error && <Issues items={[error]} />}
    {preview && createPortal(<>
      {/* Mount the exclusion with the preview. Older print engines may not support :has(). */}
      <style media="print">{`
        @page { size: A4; margin: 0; }
        body > :not(.customer-quote-print) { display: none !important; }
        html, body {
          height: auto !important;
          min-height: 0;
          overflow: visible !important;
          margin: 0 !important;
          background: white;
        }
      `}</style>
      <div ref={paper} className="customer-quote-print" aria-hidden="true" />
    </>, document.body)}
    {preview && <Dialog title="对客报价单预览" wide onClose={close} footer={<>
      <span className="customer-quote-size" role="status">
        {printHint ? '如未弹出打印窗口，可导出 PDF 后打印。' : 'A4 纵向　·　第 ' + quote.edition + ' 版'}
      </span>
      {downloads}
      <button type="button" className="btn primary" disabled={!ready || !!busy} onClick={() => request('print')}>
        <Printer size={15} />打印报价单
      </button>
    </>}>
      {error && <Issues items={[error]} />}
      <iframe className="customer-quote-paper" title="对客报价单" sandbox="allow-same-origin"
        srcDoc={preview} onLoad={loadPages} />
    </Dialog>}
  </>;
}
