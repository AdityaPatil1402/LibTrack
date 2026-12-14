import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { formatDate, formatDateTime, formatRupees, formatDay } from '../../lib/format.js';
import { ActionDialog, DataState, EventBadge, Pager, SearchBox, Tabs, stateChange, useFlash } from '../../components/staff.jsx';

const STATUS_BADGE = { ACTIVE: 'badge-info', RETURNED: 'badge-good', LOST: 'badge-bad' };

export default function CirculationPage() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState('loans');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [overdue, setOverdue] = useState(params.get('overdue') === '1');
  const [page, setPage] = useState(1);
  const [issueId, setIssueId] = useState(null);
  const [flash, setFlash] = useFlash();
  const search = useDebouncedValue(q, 300);
  useEffect(() => setPage(1), [search, status, overdue, tab]);

  const loans = useApi((s) => (tab === 'loans' ? api.staffIssues({ q: search, status, overdue, page }, s) : Promise.resolve(null)), [tab, search, status, overdue, page]);
  const fines = useApi((s) => (tab === 'fines' ? api.staffFines({ q: search, page }, s) : Promise.resolve(null)), [tab, search, page]);
  const reload = () => { loans.reload(); fines.reload(); };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Circulation</h1>
        <p>Every member's loans and fines. Staff cannot change borrowing rules or edit history; corrections are new, recorded entries.</p>
      </div>
      {flash}
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'loans', label: 'Loans' }, { value: 'fines', label: 'Fines' }]} />
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search member, title or copy ID" />
        {tab === 'loans' && (
          <>
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All loans</option><option value="ACTIVE">Active</option><option value="RETURNED">Returned</option><option value="LOST">Lost</option>
            </select>
            <label className="muted small"><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Overdue only</label>
          </>
        )}
      </div>

      {tab === 'loans' && (
        <DataState loading={loans.loading} error={loans.error} onRetry={loans.reload} empty={loans.data && loans.data.issues.length === 0} emptyText="No loans match these filters.">
          {loans.data && (
            <>
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Member</th><th>Book</th><th>Copy</th><th>Due</th><th>Status</th><th className="num">Fine</th><th /></tr></thead>
                <tbody>
                  {loans.data.issues.map((i) => (
                    <tr key={i.id} className={i.isOverdue ? 'is-overdue-row' : ''}>
                      <td><div className="cell-title">{i.member.fullName}</div><div className="cell-sub">@{i.member.username}</div></td>
                      <td><div className="cell-title">{i.book.title}</div><div className="cell-sub">{i.book.author}</div></td>
                      <td className="mono">{i.copyCode}</td>
                      <td>{formatDate(i.dueDate)}{i.renewed && <div className="cell-sub">Renewed</div>}</td>
                      <td>{i.isOverdue ? <span className="badge badge-bad">Overdue {i.overdueDays}d</span> : <span className={`badge ${STATUS_BADGE[i.status]}`}>{i.status[0] + i.status.slice(1).toLowerCase()}</span>}</td>
                      <td className="num">{i.status === 'ACTIVE' ? (i.accruedFine ? formatRupees(i.accruedFine) : '—') : i.fine ? formatRupees(i.fine.net) : '—'}</td>
                      <td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setIssueId(i.id)}>Details</button></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager data={loans.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}

      {tab === 'fines' && (
        <DataState loading={fines.loading} error={fines.error} onRetry={fines.reload} empty={fines.data && fines.data.fines.length === 0} emptyText="No finalised fines yet. A fine is finalised when an overdue book is returned or marked lost.">
          {fines.data && (
            <>
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Member</th><th>Book</th><th className="num">Days</th><th className="num">Assessed</th><th className="num">Net owed</th><th>Finalised</th><th /></tr></thead>
                <tbody>
                  {fines.data.fines.map((f) => (
                    <tr key={f.id}>
                      <td><div className="cell-title">{f.member.fullName}</div><div className="cell-sub">@{f.member.username}</div></td>
                      <td>{f.bookTitle}</td><td className="num">{f.overdueDays}</td><td className="num">{formatRupees(f.amount)}</td>
                      <td className="num">{formatRupees(f.net)}{f.adjustments > 0 && <div className="cell-sub">{f.adjustments} adjustment(s)</div>}</td>
                      <td className="cell-sub">{formatDay(f.finalizedAt)}</td>
                      <td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setIssueId(f.issueId)}>Open loan</button></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager data={fines.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}
      {issueId && <LoanSheet issueId={issueId} onClose={() => setIssueId(null)} onChanged={(m) => { setFlash(m); reload(); }} />}
    </div>
  );
}

function LoanSheet({ issueId, onClose, onChanged }) {
  const { data, error, loading, reload } = useApi((s) => api.staffIssue(issueId, s), [issueId]);
  const [dialog, setDialog] = useState(null);
  const i = data?.issue;
  const done = (r) => { setDialog(null); onChanged(r.message); reload(); };
  const reversed = new Set((data?.adjustments ?? []).filter((a) => a.correctsId).map((a) => a.correctsId));
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sheet" role="dialog" aria-modal="true" aria-label="Loan details">
        <button type="button" className="btn btn-ghost modal-close" onClick={onClose} aria-label="Close">✕</button>
        <DataState loading={loading} error={error} onRetry={reload}>
          {i && (
            <>
              <h2>{i.book.title}</h2>
              <p className="muted">Copy <span className="mono">{i.copyCode}</span> · {i.member.fullName} (@{i.member.username})</p>
              <dl className="kv">
                <div><dt>Status</dt><dd>{i.status}{i.isOverdue ? ` · overdue ${i.overdueDays} day(s)` : ''}</dd></div>
                <div><dt>Issued</dt><dd>{formatDay(i.issuedAt)}</dd></div>
                <div><dt>Due</dt><dd>{formatDate(i.dueDate)}{i.renewed ? ' (renewed)' : ''}</dd></div>
                {i.returnedAt && <div><dt>Returned</dt><dd>{formatDay(i.returnedAt)}</dd></div>}
                {i.lostAt && <div><dt>Marked lost</dt><dd>{formatDay(i.lostAt)}</dd></div>}
                <div><dt>{i.fine ? 'Fine owed' : 'Fine accruing'}</dt><dd>{i.fine ? `${formatRupees(i.fine.net)} (assessed ${formatRupees(i.fine.amount)})` : formatRupees(i.accruedFine)}</dd></div>
              </dl>
              <div className="dialog-actions" style={{ justifyContent: 'flex-start' }}>
                {i.status === 'ACTIVE' && <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setDialog('lost')}>Mark loan lost</button>}
                {i.fine && <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog('adjust')}>Adjust fine</button>}
              </div>
              {data.adjustments.length > 0 && (
                <div className="sheet-section"><h3>Fine adjustments</h3>
                  <ul className="mini-list">
                    {data.adjustments.map((a) => (
                      <li key={a.id}><span>{formatRupees(a.amount)} · {a.reason}<div className="cell-sub">{a.byName} · {formatDateTime(a.createdAt, data.timezone)}{a.correctsId ? ' · correction' : ''}</div></span>
                        {!a.correctsId && !reversed.has(a.id) && <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog({ reverse: a })}>Reverse</button>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="sheet-section"><h3>Loan history</h3>
                <ul className="timeline">
                  {data.events.map((e) => (
                    <li key={e.id}><div className="when">{formatDateTime(e.occurredAt, data.timezone)}</div>
                      <div className="what"><EventBadge type={e.type} /><span>{stateChange(e)}</span></div>
                      <div className="why">{[e.actorName && `By ${e.actorName}`, e.reason].filter(Boolean).join(' · ')}</div></li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </DataState>
        {dialog === 'lost' && (
          <ActionDialog title="Mark this loan lost?" intro="The copy becomes LOST and the fine is finalised through today (₹ per overdue day, none if not overdue). This cannot be undone." confirmLabel="Mark lost" onCancel={() => setDialog(null)}
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => done(await api.markLoanLost(issueId, v))} />
        )}
        {dialog === 'adjust' && (
          <ActionDialog title="Adjust fine" intro="Use a negative amount to reduce the fine, positive to increase it. The original fine is never edited." confirmLabel="Record adjustment" onCancel={() => setDialog(null)}
            fields={[{ name: 'amountDelta', label: 'Amount (₹, negative reduces)', type: 'number', step: '0.01', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
            onSubmit={async (v) => done(await api.adjustFine(i.fine.id, { amountDelta: Number(v.amountDelta), reason: v.reason }))} />
        )}
        {dialog?.reverse && (
          <ActionDialog title="Reverse adjustment" intro={`Records a new correction entry cancelling ${formatRupees(dialog.reverse.amount)}.`} confirmLabel="Reverse" onCancel={() => setDialog(null)}
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => done(await api.reverseAdjustment(i.fine.id, dialog.reverse.id, v))} />
        )}
      </div>
    </div>
  );
}
