import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { describeError } from '../api.js';
import { formatDateTime, titleCase } from '../lib/format.js';
import ConfirmDialog from './ConfirmDialog.jsx';
import { Banner } from './ui.jsx';

const COPY_BADGE = {
  AVAILABLE: 'badge-good', ISSUED: 'badge-info', ON_HOLD: 'badge-info', UNDER_INSPECTION: 'badge-warn',
  DAMAGED: 'badge-bad', LOST: 'badge-bad', WITHDRAWN: 'badge-muted',
};
export const StatusBadge = ({ status }) => <span className={`badge ${COPY_BADGE[status] ?? 'badge-muted'}`}>{titleCase(status)}</span>;

export const EVENT_LABEL = {
  BOOK_ISSUED: 'Book issued', BOOK_RETURNED: 'Book returned', BOOK_RENEWED: 'Book renewed', BOOK_LOST: 'Loan marked lost',
  COPY_ADDED: 'Copy added', COPY_DETAILS_UPDATED: 'Copy details edited', COPY_STATUS_CHANGED: 'Copy status changed', COPY_INSPECTED: 'Copy inspected',
  FINE_ASSESSED: 'Fine assessed', FINE_ADJUSTED: 'Fine adjusted', RESERVATION_CREATED: 'Reservation created', RESERVATION_READY: 'Reservation ready',
  RESERVATION_FULFILLED: 'Reservation fulfilled', RESERVATION_CANCELLED: 'Reservation cancelled', RESERVATION_EXPIRED: 'Reservation expired',
  RESERVATION_TERMINATED: 'Reservation terminated',
};
export const EventBadge = ({ type }) => <span className="badge badge-info">{EVENT_LABEL[type] ?? titleCase(type)}</span>;

/** Short, readable summary of an event's state change (for example "Under inspection → Available"). */
export function stateChange(e) {
  const from = e.previous?.copyStatus;
  const to = e.next?.copyStatus;
  if (from && to) return `${titleCase(from)} → ${titleCase(to)}`;
  if (to) return titleCase(to);
  if (e.next?.deltaInr !== undefined) return `Fine ₹${e.previous?.fineInr ?? '?'} → ₹${e.next.fineInr}`;
  return '';
}

export function Pager({ data, onPage }) {
  if (!data || data.totalPages <= 1) return null;
  return (
    <nav className="pager" aria-label="Pagination">
      <button type="button" className="btn btn-ghost btn-sm btn-auto" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button>
      <span className="muted small">Page {data.page} of {data.totalPages} · {data.total} total</span>
      <button type="button" className="btn btn-ghost btn-sm btn-auto" disabled={data.page >= data.totalPages} onClick={() => onPage(data.page + 1)}>Next</button>
    </nav>
  );
}

/** Shared loading / error / empty handling for list pages. */
export function DataState({ loading, error, onRetry, empty, emptyText, children }) {
  if (error) {
    return (
      <div className="empty-state" role="alert">
        <h2>Something went wrong</h2>
        <p className="muted">{error.message}</p>
        {onRetry && <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={onRetry}>Try again</button>}
      </div>
    );
  }
  if (loading && !children) return <div className="table-skeleton skeleton-block" aria-busy="true" />;
  if (empty) return <div className="empty-state"><h2>Nothing here</h2><p className="muted">{emptyText}</p></div>;
  return children;
}

/** A success banner that clears itself. */
export function useFlash() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(t);
  }, [message]);
  return [message ? <Banner kind="success">{message}</Banner> : null, setMessage];
}

export const SearchBox = ({ value, onChange, placeholder }) => (
  <input className="toolbar-search" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} maxLength={100} />
);

/**
 * One dialog for every staff/admin action: a few fields, a confirm button, server errors shown on the right field.
 * fields: [{ name, label, type: 'text'|'textarea'|'number'|'date'|'select', options?, hint?, required? }]
 */
export function ActionDialog({ title, intro, confirmLabel, fields = [], initial = {}, onSubmit, onCancel, children }) {
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'select' ? f.options?.[0]?.value ?? '' : f.type === 'checkbox-group' ? [] : '')])));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');

  async function submit() {
    const missing = {};
    for (const f of fields) {
      const value = values[f.name];
      const isMissing = Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim();
      if (f.required && isMissing) missing[f.name] = `${f.label} is required.`;
    }
    setErrors(missing);
    setFormError('');
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      await onSubmit(values);
    } catch (err) {
      const d = describeError(err);
      setErrors(d.fieldErrors);
      setFormError(d.formError);
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog title={title} confirmLabel={confirmLabel} onConfirm={submit} onCancel={onCancel} busy={busy} error={formError}>
      {intro && <p className="muted dialog-intro">{intro}</p>}
      {children}
      <div className="dialog-fields">
        {fields.map((f) => {
          const id = `f-${f.name}`;
          const common = { id, value: values[f.name], 'aria-invalid': !!errors[f.name], disabled: busy,
            onChange: (e) => setValues((v) => ({ ...v, [f.name]: f.type === 'checkbox' ? e.target.checked : e.target.value })) };
          return (
            <div key={f.name} className={`field${errors[f.name] ? ' has-error' : ''}`}>
              {f.type === 'checkbox-group' ? (
                <fieldset className="dialog-checkbox-group" disabled={busy}>
                  <legend id={id}>{f.label}</legend>
                  <div className="dialog-checkbox-options">
                    {f.options.map((option) => (
                      <label className="dialog-checkbox-option" key={option.value}>
                        <input
                          type="checkbox"
                          checked={(values[f.name] ?? []).includes(option.value)}
                          onChange={(event) => setValues((current) => ({
                            ...current,
                            [f.name]: event.target.checked
                              ? [...current[f.name], option.value]
                              : current[f.name].filter((value) => value !== option.value),
                          }))}
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <>
                  <label htmlFor={id}>{f.label}</label>
                  {f.type === 'textarea' ? <textarea rows={3} maxLength={f.maxLength ?? 500} {...common} />
                : f.type === 'select' ? <select {...common}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                : <input type={f.type ?? 'text'} step={f.step} maxLength={f.maxLength} {...common} />}
                </>
              )}
              {errors[f.name] ? <p className="field-msg error">{errors[f.name]}</p> : f.hint ? <p className="field-msg">{f.hint}</p> : null}
            </div>
          );
        })}
      </div>
    </ConfirmDialog>
  );
}

export const Tabs = ({ tabs, value, onChange }) => (
  <div className="tabs" role="tablist">
    {tabs.map((t) => (
      <button key={t.value} type="button" role="tab" aria-selected={value === t.value} className={`tab${value === t.value ? ' is-active' : ''}`} onClick={() => onChange(t.value)}>
        {t.label}
      </button>
    ))}
  </div>
);

export function StatCard({ icon: CardIcon, label, value, note, tone, to }) {
  const body = (
    <>
      {CardIcon ? <span className="stat-icon"><CardIcon /></span> : null}
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value}</p>
      <p className="stat-note">{note}</p>
    </>
  );
  return to
    ? <Link to={to} className={`stat-card stat-link${tone ? ` tone-${tone}` : ''}`}>{body}</Link>
    : <div className={`stat-card${tone ? ` tone-${tone}` : ''}`}>{body}</div>;
}

/** A recent-activity list shared by both staff dashboards. */
export function ActivityList({ items, timezone, empty = 'No activity yet.' }) {
  if (!items?.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="timeline">
      {items.map((e) => (
        <li key={e.id}>
          <div className="when">{formatDateTime(e.occurredAt, timezone)}</div>
          <div className="what">
            <EventBadge type={e.type} />
            <span className="cell-title">{e.bookTitle ?? ''}</span>
            {e.copyCode && <span className="mono muted">{e.copyCode}</span>}
          </div>
          <div className="why">
            {[e.memberName && `Member: ${e.memberName}`, e.actorName && `By ${e.actorName}`, e.reason].filter(Boolean).join(' · ')}
          </div>
        </li>
      ))}
    </ul>
  );
}
