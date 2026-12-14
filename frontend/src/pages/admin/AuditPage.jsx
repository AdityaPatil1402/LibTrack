import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { formatDateTime, titleCase } from '../../lib/format.js';
import { DataState, Pager, SearchBox } from '../../components/staff.jsx';

const CAT_BADGE = { SECURITY: 'badge-bad', USER_ADMIN: 'badge-info', CATALOGUE: 'badge-good', SYSTEM: 'badge-warn' };
const badgeFor = (a) => (/FAILED|DENIED|BLOCKED|DEACTIVATED/.test(a.action) ? 'badge-bad' : a.action === 'LOGIN_SUCCESS' ? 'badge-good' : CAT_BADGE[a.category]);
const detailText = (d) => (d ? Object.entries(d).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ') : '');

/** Compact list used on the dashboard and user sheet. */
export function AuditSummary({ entries, timezone }) {
  if (!entries?.length) return <p className="muted">Nothing recorded yet.</p>;
  return (
    <ul className="timeline">
      {entries.map((a) => (
        <li key={a.id}><div className="when">{formatDateTime(a.occurredAt, timezone)}</div>
          <div className="what"><span className={`badge ${badgeFor(a)}`}>{titleCase(a.action)}</span>{a.actorName && <span className="muted small">by {a.actorName}</span>}</div>
          <div className="why json-lite">{detailText(a.details)}</div></li>
      ))}
    </ul>
  );
}

export default function AuditPage() {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(q, 300);
  useEffect(() => setPage(1), [search, category]);
  const { data, error, loading, reload } = useApi((s) => api.auditLog({ q: search, category, page, pageSize: 25 }, s), [search, category, page]);
  return (
    <div className="stack-lg">
      <div className="page-head"><h1>Audit log</h1><p>Account changes, catalogue edits, settings and security events. Append-only: entries cannot be edited or deleted.</p></div>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search actor, action or details" />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option><option value="SECURITY">Security events</option><option value="USER_ADMIN">User administration</option><option value="CATALOGUE">Catalogue</option><option value="SYSTEM">System settings</option>
        </select>
      </div>
      <DataState loading={loading} error={error} onRetry={reload} empty={data && data.entries.length === 0} emptyText="No entries match.">
        {data && (
          <>
            <div className="table-wrap"><table className="data-table">
              <thead><tr><th>When</th><th>Category</th><th>Action</th><th>Actor</th><th>Details</th><th>IP</th></tr></thead>
              <tbody>
                {data.entries.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-sub">{formatDateTime(a.occurredAt)}</td>
                    <td><span className={`badge ${CAT_BADGE[a.category]}`}>{titleCase(a.category)}</span></td>
                    <td>{titleCase(a.action)}</td>
                    <td>{a.actorName ? <>{a.actorName}<div className="cell-sub">@{a.actorUsername}</div></> : <span className="muted">—</span>}</td>
                    <td className="json-lite">{detailText(a.details)}</td><td className="mono cell-sub">{a.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <Pager data={data} onPage={setPage} />
          </>
        )}
      </DataState>
    </div>
  );
}
