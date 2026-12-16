import React, { useState } from 'react';
import { businessTime } from '../shared/participants.js';
import { contractNumberSources } from '../shared/registration.js';
import { api, Control, Dialog, Issues } from './ui.jsx';

const names = new Map(contractNumberSources);

export default function NumberBaselines({ group }) {
  const known = group === 'contracts';
  const initial = () => ({ period: businessTime().slice(0, 7), form: known ? 'a1-contract' : '', highest: '' });
  const [rows, setRows] = useState(null), [draft, setDraft] = useState(initial);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const endpoint = '/number-groups/' + encodeURIComponent(group) + '/baselines';
  const change = (key) => (e) => setDraft((v) => ({ ...v, [key]: e.target.value }));
  async function open() {
    setDraft(initial());
    setRows([]);
    setError('');
    setBusy(true);
    try { setRows(await api(endpoint)); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function save(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      setRows(await api(endpoint, 'PUT', { ...draft, highest: Number(draft.highest) }));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return (
    <>
      <button type="button" className="text-btn" disabled={!group} onClick={open}>月度编号基线</button>
      {rows && <Dialog title="月度编号基线" onClose={() => { if (!busy) setRows(null); }}>
        <p className="field-help">填入历史表在对应月份的最大已用序号。该组从各表基线和本站已取号记录中的最大值继续发号。</p>
        <Issues items={error ? [error] : []} />
        {rows.length > 0 && <ul className="number-baselines">
          {rows.map((row) => <li key={row.period + row.form}>{row.period} · {names.get(row.form) || row.form} · {row.highest}</li>)}
        </ul>}
        <form className="settings-box" onSubmit={save}>
          <Control label="登记月份"><input type="month" required value={draft.period} onChange={change('period')} /></Control>
          <Control label={known ? '历史订单表' : '来源表单标识'}>
            {known ? <select value={draft.form} onChange={change('form')}>
              {contractNumberSources.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select> : <input required value={draft.form} onChange={change('form')} />}
          </Control>
          <Control label="最大已用序号"><input type="number" min="0" step="1" max="99999999" required value={draft.highest} onChange={change('highest')} /></Control>
          <button className="btn primary" disabled={busy} type="submit">保存基线</button>
        </form>
      </Dialog>}
    </>
  );
}
