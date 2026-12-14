import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { formatDateTime } from '../../lib/format.js';
import { DataState, EVENT_LABEL, EventBadge, Pager, SearchBox, stateChange } from '../../components/staff.jsx';

export default function ActivityPage() {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(q, 300);
  useEffect(() => setPage(1), [search, type]);
  const { data, error, loading, reload } = useApi((s) => api.staffEvents({ q: search, type, page }, s), [search, type, page]);
  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Activity</h1>
        <p>The immutable transaction history for the whole library. Entries can never be edited or deleted.</p>
      </div>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search title, copy ID or member" />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by event type">
          <option value="">All events</option>
          {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <DataState loading={loading} error={error} onRetry={reload} empty={data && data.events.length === 0} emptyText="No events match.">
        {data && (
          <>
            <div className="table-wrap"><table className="data-table">
              <thead><tr><th>When</th><th>Event</th><th>Book</th><th>Copy</th><th>Member</th><th>Change</th><th>By / reason</th></tr></thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={e.id}>
                    <td className="cell-sub">{formatDateTime(e.occurredAt)}</td><td><EventBadge type={e.type} /></td>
                    <td>{e.bookTitle ?? '—'}</td><td className="mono">{e.copyCode ?? '—'}</td>
                    <td>{e.memberName ?? '—'}</td><td className="cell-sub">{stateChange(e)}</td>
                    <td className="cell-sub">{[e.actorName, e.reason].filter(Boolean).join(' · ')}</td>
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
