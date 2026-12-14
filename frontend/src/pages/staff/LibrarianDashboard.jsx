import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatRupees } from '../../lib/format.js';
import { Icon } from '../../components/icons.jsx';
import { ActivityList, DataState, StatCard, StatusBadge } from '../../components/staff.jsx';

export default function LibrarianDashboard() {
  const { data, error, loading, reload } = useApi((signal) => api.librarianDashboard(signal), []);
  const inv = data?.inventory.byStatus;
  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Librarian dashboard</h1>
        <p>Shelves, returns and circulation at a glance.</p>
      </div>
      <DataState loading={loading} error={error} onRetry={reload}>
        {data && (
          <>
            <div className="stat-grid">
              <StatCard icon={Icon.Box} label="Total copies" value={data.inventory.totalCopies} note={`${inv.AVAILABLE} available`} to="/staff/inventory" />
              <StatCard icon={Icon.Books} label="Issued copies" value={inv.ISSUED} note={`${data.activeLoans} active loans`} to="/staff/circulation" />
              <StatCard icon={Icon.Check} label="Awaiting inspection" value={data.awaitingInspection} note={data.awaitingInspection ? 'Returned copies to inspect' : 'Queue is clear'} tone={data.awaitingInspection ? 'warn' : undefined} to="/staff/inspections" />
              <StatCard icon={Icon.Clock} label="Overdue issues" value={data.overdue.overdueLoans} note={data.overdue.overdueLoans ? `${data.overdue.membersWithOverdue} members · ${formatRupees(data.overdue.accruingFine)} accruing` : 'Nothing overdue'} tone={data.overdue.overdueLoans ? 'bad' : undefined} to="/staff/circulation?overdue=1" />
              <StatCard icon={Icon.Bookmark} label="Pending reservations" value={data.reservations.waiting + data.reservations.readyForCollection} note={`${data.reservations.readyForCollection} ready for collection`} to="/staff/reservations" />
              <StatCard icon={Icon.Shield} label="Damaged and lost" value={inv.DAMAGED + inv.LOST} note={`${inv.DAMAGED} damaged · ${inv.LOST} lost · ${inv.WITHDRAWN} withdrawn`} tone={inv.DAMAGED + inv.LOST ? 'warn' : undefined} />
            </div>
            <div className="dash-cols">
              <section className="panel">
                <h2 className="section-title">Recent library activity</h2>
                <ActivityList items={data.recentActivity} timezone={data.timezone} />
              </section>
              <section className="panel">
                <h2 className="section-title">Copies by status</h2>
                <ul className="mini-list">
                  {Object.entries(inv).map(([status, n]) => (
                    <li key={status}><StatusBadge status={status} /><strong>{n}</strong></li>
                  ))}
                </ul>
              </section>
            </div>
          </>
        )}
      </DataState>
    </div>
  );
}
