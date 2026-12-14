import { useEffect, useState } from 'react';
import { api, describeError } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatDateTime } from '../../lib/format.js';
import { Banner, Button } from '../../components/ui.jsx';
import { DataState } from '../../components/staff.jsx';

export default function SettingsPage() {
  const { data, error, loading, reload } = useApi((s) => api.settings(s), []);
  const [values, setValues] = useState({});
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState({ kind: '', text: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setValues(Object.fromEntries(data.editable.map((s) => [s.key, String(s.value)]))); }, [data]);

  const changed = data ? data.editable.filter((s) => Number(values[s.key]) !== Number(s.value)) : [];
  async function save(e) {
    e.preventDefault();
    setErrors({}); setMsg({ kind: '', text: '' });
    if (!changed.length) return setMsg({ kind: 'error', text: 'No values have changed.' });
    setBusy(true);
    try {
      const r = await api.saveSettings({ changes: Object.fromEntries(changed.map((s) => [s.key, Number(values[s.key])])), reason });
      setMsg({ kind: 'success', text: r.message }); setReason(''); reload();
    } catch (err) {
      const d = describeError(err);
      setErrors(d.fieldErrors); setMsg({ kind: 'error', text: d.formError });
    } finally { setBusy(false); }
  }
  return (
    <div className="stack-lg">
      <div className="page-head"><h1>Settings</h1><p>Only the library rules below can be changed. Each change is audited with its reason.</p></div>
      <DataState loading={loading} error={error} onRetry={reload}>
        {data && (
          <form className="panel" onSubmit={save} noValidate>
            {data.editable.map((s) => (
              <div className="setting-row" key={s.key}>
                <div><h3>{s.label}</h3><p>{s.purpose}</p>{s.updatedAt && <p>Last changed {formatDateTime(s.updatedAt)}</p>}</div>
                <div className={`field${errors[s.key] ? ' has-error' : ''}`}>
                  <label htmlFor={s.key}>{s.unit}</label>
                  <input id={s.key} type="number" min={s.min} max={s.max} step={s.decimals ? '0.5' : '1'} value={values[s.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))} />
                  {errors[s.key] && <p className="field-msg error">{errors[s.key]}</p>}
                </div>
              </div>
            ))}
            <div className="field" style={{ marginTop: 18 }}>
              <label htmlFor="reason">Reason for change</label>
              <textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
              {errors.reason && <p className="field-msg error">{errors.reason}</p>}
            </div>
            {msg.text && <Banner kind={msg.kind}>{msg.text}</Banner>}
            <div className="dialog-actions"><Button type="submit" busy={busy} disabled={!changed.length}>Save changes</Button></div>
            <h2 className="section-title" style={{ marginTop: 26 }}>Fixed rules</h2>
            <ul className="mini-list">
              {data.readOnly.map((r) => <li key={r.key}><span>{r.key === 'library_timezone' ? 'Library timezone (all due dates and fines use it)' : 'Renewals per loan (fixed by the borrowing rules)'}</span><strong>{String(r.value)}</strong></li>)}
            </ul>
          </form>
        )}
      </DataState>
    </div>
  );
}
