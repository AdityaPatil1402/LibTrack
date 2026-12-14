import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatDate, titleCase, formatDay } from '../../lib/format.js';
import { DataState } from '../../components/staff.jsx';

export default function QueuesPage() {
  const { data, error, loading, reload } = useApi((s) => api.reservationQueues(s), []);
  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Reservation queues</h1>
        <p>Read-only view of waiting lists, first come first served.</p>
      </div>
      <DataState loading={loading} error={error} onRetry={reload} empty={data && data.queues.length === 0} emptyText="No open reservations. Members can reserve once the reservation workflow is released.">
        {data && (
          <div className="stack-lg">
            {data.queues.map((qu) => (
              <section className="queue-card" key={qu.book.id}>
                <h2 className="section-title">{qu.book.title} <span className="muted small">· {qu.book.author}</span></h2>
                <ol className="mini-list">
                  {qu.entries.map((e) => (
                    <li key={e.id}><span>#{e.position} {e.member.fullName} <span className="muted">@{e.member.username}</span></span><span className="muted small">{titleCase(e.status)} · {formatDay(e.createdAt)}</span></li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </DataState>
    </div>
  );
}
