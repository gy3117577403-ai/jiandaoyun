import React, { useEffect, useRef } from 'react';
import {
  Type,
  AlignLeft,
  Hash,
  ListOrdered,
  Minus,
  Coins,
  ChevronDown,
  CircleDot,
  CalendarDays,
  UserRound,
  Paperclip,
  Link2,
  Table2,
  Calculator,
  X,
  Check,
  Info,
  AlertCircle,
  FileText,
  Folders,
  ContactRound,
} from 'lucide-react';
import { fieldTypes } from '../shared/model.js';
export const glyph = {
  text: Type,
  memo: AlignLeft,
  number: Hash,
  money: Coins,
  select: ChevronDown,
  radio: CircleDot,
  date: CalendarDays,
  member: UserRound,
  file: Paperclip,
  lookup: Link2,
  table: Table2,
  formula: Calculator,
  serial: ListOrdered,
  heading: Minus,
};
export function FieldGlyph({ type, size = 16 }) {
  const I = glyph[type] || Type;
  return <I size={size} strokeWidth={1.75} />;
}
export function FormGlyph({ form, size = 21 }) {
  const I = form?.catalog
    ? ContactRound
    : form?.workflow || form?.flow?.enabled
      ? FileText
      : Folders;
  return <I size={size} strokeWidth={1.75} />;
}
export function IconBtn({ label, children, ...rest }) {
  return (
    <button type="button" className="icon-btn" title={label} aria-label={label} {...rest}>
      {children}
    </button>
  );
}
export function Control({ label, children, hint }) {
  return (
    <label className="prop-control">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Switch({ label, checked, onChange }) {
  return (
    <label className="switch-line">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={!!checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <i />
    </label>
  );
}
export function Dialog({ title, children, onClose, wide = false, footer }) {
  const box = useRef(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const panel = box.current;
    const focusable =
      'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';
    panel?.focus();
    const key = (e) => {
      if (e.key === 'Escape') close.current?.();
      if (e.key === 'Tab') {
        const nodes = [...panel.querySelectorAll(focusable)].filter((n) => n.offsetParent !== null);
        if (!nodes.length) return;
        if (
          e.shiftKey &&
          (document.activeElement === nodes[0] || document.activeElement === panel)
        ) {
          nodes.at(-1).focus();
          e.preventDefault();
        } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
          nodes[0].focus();
          e.preventDefault();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus?.();
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={box}
        tabIndex="-1"
        className={'dialog ' + (wide ? 'dialog-wide' : '')}
      >
        <header className="dialog-head">
          <h2>{title}</h2>
          <IconBtn label="关闭" onClick={onClose}>
            <X size={19} />
          </IconBtn>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-footer">{footer}</footer>}
      </section>
    </div>
  );
}
export function Issues({ items = [] }) {
  return items.length ? (
    <div role="alert" className="issues">
      <AlertCircle size={17} />
      <div>
        {items.map((s, i) => (
          <div key={i}>{s}</div>
        ))}
      </div>
    </div>
  ) : null;
}
export function Notice({ notice }) {
  if (!notice) return null;
  const I = notice.error ? AlertCircle : Check;
  return (
    <div className={'toast ' + (notice.error ? 'error' : '')} role="status">
      <I size={17} />
      {notice.text}
    </div>
  );
}
export function Tip({ children }) {
  return (
    <div className="tip">
      <Info size={14} />
      <span>{children}</span>
    </div>
  );
}
export async function api(path, method = 'GET', data) {
  const res = await fetch('/api' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  });
  const r = await res.json().catch(() => ({ message: '服务返回了无效结果' }));
  if (!res.ok) {
    const err = Error(r.message || '请求失败');
    err.issues = r.issues || [];
    err.status = res.status;
    err.orderRolledBack = r.orderRolledBack===true;
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('studio-session-ended'));
    throw err;
  }
  return r;
}
export const fmtDate = (v) =>
  v
    ? new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(v))
    : '—';
export const typeLabel = (t) => fieldTypes[t] || t;
