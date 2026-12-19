import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { formatDate, formatDateTime, titleCase, formatDay } from '../../lib/format.js';
import { ActionDialog, DataState, EventBadge, Pager, SearchBox, StatusBadge, Tabs, stateChange, useFlash } from '../../components/staff.jsx';

const STATUSES = ['AVAILABLE', 'ISSUED', 'ON_HOLD', 'DAMAGED', 'LOST'];

export default function InventoryPage() {
  const { user } = useAuth();
  const canWrite = user.role === 'LIBRARIAN';
  const [params] = useSearchParams();
  const [tab, setTab] = useState('titles');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState('');
  const [bookId, setBookId] = useState(null);
  const [page, setPage] = useState(1);
  const [flash, setFlashMessage] = useFlash();
  const [copyId, setCopyId] = useState(null);
  const [addFor, setAddFor] = useState(null);
  const search = useDebouncedValue(q, 300);

  useEffect(() => { setQ(params.get('q') ?? ''); setPage(1); }, [params]);
  useEffect(() => setPage(1), [search, status, tab, bookId]);

  const titles = useApi((s) => (tab === 'titles' ? api.inventoryTitles({ q: search, page }, s) : Promise.resolve(null)), [tab, search, page]);
  const copies = useApi((s) => (tab === 'copies' ? api.inventoryCopies({ q: search, status, bookId, page }, s) : Promise.resolve(null)), [tab, search, status, bookId, page]);
  const summary = useApi(signal => api.inventorySummary(signal), []);
  const reload = () => { titles.reload(); copies.reload(); summary.reload(); };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Inventory</h1>
        {summary.data && <p>{summary.data.totalCopies} copies in total · {summary.data.byStatus.AVAILABLE} available · {summary.data.byStatus.ISSUED} issued</p>}
        <p>{canWrite ? 'Titles and physical copies. Add copies, edit notes and manage status.' : 'Titles and physical copies (read-only for administrators).'}</p>
      </div>
      {flash}
      <Tabs value={tab} onChange={(t) => { setTab(t); if (t === 'titles') setBookId(null); }} tabs={[{ value: 'titles', label: 'Titles' }, { value: 'copies', label: bookId ? 'Copies (one title)' : 'All copies' }]} />
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder={tab === 'titles' ? 'Search title, author, ISBN, Book ID' : 'Search copy ID or title'} />
        {tab === 'copies' && (
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
        )}
        {bookId && <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setBookId(null)}>Show all titles</button>}
      </div>

      {tab === 'titles' && (
        <DataState loading={titles.loading} error={titles.error} onRetry={titles.reload} empty={titles.data && titles.data.titles.length === 0} emptyText="No titles match your search.">
          {titles.data && (
            <>
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Title</th><th>Book ID</th><th className="num">Total</th><th className="num">Available</th><th className="num">Issued</th><th className="num">On hold</th><th className="num">Out of service</th><th /></tr></thead>
                <tbody>
                  {titles.data.titles.map((t) => (
                    <tr key={t.id}>
                      <td><div className="cell-title">{t.title} {t.isArchived && <span className="badge badge-muted">Archived</span>}</div><div className="cell-sub">{t.author} · {t.genre}</div></td>
                      <td className="mono">{t.id}</td>
                      <td className="num">{t.counts.total}</td><td className="num">{t.counts.available}</td><td className="num">{t.counts.issued}</td>
                      <td className="num">{t.counts.onHold}</td><td className="num">{t.counts.outOfService}</td>
                      <td className="actions">
                        <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => { setBookId(t.id); setQ(''); setTab('copies'); }}>View copies</button>
                        {canWrite && !t.isArchived && <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setAddFor(t)}>Add copy</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager data={titles.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}

      {tab === 'copies' && (
        <DataState loading={copies.loading} error={copies.error} onRetry={copies.reload} empty={copies.data && copies.data.copies.length === 0} emptyText="No copies match these filters.">
          {copies.data && (
            <>
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Copy ID</th><th>Title</th><th>Status</th><th>Location</th><th>On loan to</th><th /></tr></thead>
                <tbody>
                  {copies.data.copies.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{c.copyCode}</td>
                      <td><div className="cell-title">{c.book.title}</div><div className="cell-sub">{c.book.author}</div></td>
                      <td><StatusBadge status={c.status} /></td>
                      <td className="cell-sub">{c.location}</td>
                      <td className="cell-sub">{c.activeIssue ? `${c.activeIssue.memberName} · due ${formatDate(c.activeIssue.dueDate)}` : '—'}</td>
                      <td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setCopyId(c.id)}>Details</button></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager data={copies.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}

      {addFor && (
        <ActionDialog
          title={`Add a copy of “${addFor.title}”`} intro="The copy ID is generated automatically by PostgreSQL."
          confirmLabel="Add copy" onCancel={() => setAddFor(null)}
          fields={[
            { name: 'status', label: 'Starting status', type: 'select', options: [{ value: 'AVAILABLE', label: 'Available (ready to borrow)' }] },
            { name:'location', label:'Location (Shelf 01)' },
          ]}
          onSubmit={async (v) => {
            const res = await api.addCopy({ bookId: addFor.id, status: v.status, location:v.location || undefined });
            setAddFor(null); setFlashMessage(res.message); reload();
          }}
        />
      )}
      {copyId && <CopySheet copyId={copyId} canWrite={canWrite} onClose={() => setCopyId(null)} onChanged={(m) => { setFlashMessage(m); reload(); }} />}
    </div>
  );
}

const MANUAL = { AVAILABLE:['DAMAGED','LOST'], DAMAGED:['AVAILABLE','LOST'], LOST:['AVAILABLE','DAMAGED'] };

function CopySheet({ copyId, canWrite, onClose, onChanged }) {
  const { data, error, loading, reload } = useApi((s) => api.inventoryCopy(copyId, s), [copyId]);
  const [dialog, setDialog] = useState(null);
  const c = data?.copy;
  const targets = c ? MANUAL[c.status] ?? [] : [];
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sheet" role="dialog" aria-modal="true" aria-label="Copy details">
        <button type="button" className="btn btn-ghost modal-close" onClick={onClose} aria-label="Close">✕</button>
        <DataState loading={loading} error={error} onRetry={reload}>
          {c && (
            <>
              <h2><span className="mono">{c.copyCode}</span> <StatusBadge status={c.status} /></h2>
              <p className="muted">{c.book.title} · {c.book.author}</p>
              <dl className="kv">
                <div><dt>Location</dt><dd>{c.location}</dd></div>
                {c.activeIssue && <div><dt>On loan to</dt><dd>{c.activeIssue.memberName} (@{c.activeIssue.memberUsername}), due {formatDate(c.activeIssue.dueDate)}</dd></div>}
              </dl>
              {canWrite && (
                <div className="dialog-actions" style={{ justifyContent: 'flex-start' }}>
                  <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog('notes')}>Edit notes</button>
                  {targets.length > 0 && <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setDialog('status')}>Change status</button>}
                  {c.status === 'DAMAGED' && <span className="muted small">Use the Inspections page to record the inspection result.</span>}
                  {c.status === 'ISSUED' && <span className="muted small">On loan: status changes through return or “Mark lost” in Circulation.</span>}
                </div>
              )}
              <div className="sheet-section">
                <h3>History (most recent first)</h3>
                {data.history.length === 0 ? <p className="muted">No events.</p> : (
                  <ul className="timeline">
                    {data.history.map((e) => (
                      <li key={e.id}>
                        <div className="when">{formatDateTime(e.occurredAt)}</div>
                        <div className="what"><EventBadge type={e.type} /><span>{stateChange(e)}</span></div>
                        <div className="why">{[e.memberName && `Member: ${e.memberName}`, e.actorName && `By ${e.actorName}`, e.reason].filter(Boolean).join(' · ')}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </DataState>
        {dialog === 'notes' && c && (
          <ActionDialog title="Edit copy details" confirmLabel="Save" onCancel={() => setDialog(null)} initial={{ location:c.location ?? "" }}
            fields={[{ name:'location', label:'Location (Shelf 01)', required:true }]} 
            onSubmit={async (v) => { const body = { location:v.location }; const r = await api.updateCopy(copyId, body); setDialog(null); onChanged(r.message); reload(); }} />
        )}
        {dialog === 'status' && c && (
          <ActionDialog title="Change copy status" intro="Recorded permanently in the transaction history." confirmLabel="Change status" onCancel={() => setDialog(null)}
            fields={[{ name: 'status', label: 'New status', type: 'select', options: targets.map((s) => ({ value: s, label: titleCase(s) })) }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
            onSubmit={async (v) => { const r = await api.changeCopyStatus(copyId, v); setDialog(null); onChanged(r.message); reload(); }} />
        )}
      </div>
    </div>
  );
}
