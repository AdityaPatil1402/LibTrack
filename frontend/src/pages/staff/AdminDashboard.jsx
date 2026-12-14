import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatDateTime, formatRupees, titleCase } from '../../lib/format.js';
import { Icon } from '../../components/icons.jsx';
import { ActivityList, DataState, StatCard } from '../../components/staff.jsx';
import { AuditSummary } from '../admin/AuditPage.jsx';

export default function AdminDashboard() {
  const { data, error, loading, reload } = useApi((signal) => api.adminDashboard(signal), []);
  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Administrator dashboard</h1>
        <p>People, catalogue, circulation and system activity.</p>
      </div>
      <DataState loading={loading} error={error} onRetry={reload}>
        {data && (
          <>
            <div className="stat-grid">
              <StatCard icon={Icon.Users} label="Total users" value={data.users.total} note={`${data.users.inactive} deactivated`} to="/admin/users" />
              <StatCard icon={Icon.User} label="Students" value={data.users.students.total} note={`${data.users.students.active} active`} to="/admin/users" />
              <StatCard icon={Icon.Shield} label="Librarians" value={data.users.librarians.total} note={`${data.users.admins.total} administrators`} to="/admin/users" />
              <StatCard icon={Icon.Box} label="Inventory" value={data.inventory.totalCopies} note={`${data.catalogue.total} titles · ${data.catalogue.archived} archived`} to="/staff/inventory" />
              <StatCard icon={Icon.Swap} label="Active loans" value={data.circulation.activeLoans} note={`${data.circulation.issuedLast7Days} issued · ${data.circulation.returnedLast7Days} returned (7 days)`} to="/staff/circulation" />
              <StatCard icon={Icon.Clock} label="Overdue" value={data.overdue.overdueLoans} note={data.overdue.overdueLoans ? `${data.overdue.membersWithOverdue} members · ${formatRupees(data.overdue.accruingFine)} accruing` : 'Nothing overdue'} tone={data.overdue.overdueLoans ? 'bad' : undefined} to="/admin/reports" />
            </div>
            <div className="dash-cols">
              <section className="panel">
                <h2 className="section-title">System activity</h2>
                <AuditSummary entries={data.recentAudit} timezone={data.timezone} />
              </section>
              <section className="panel">
                <h2 className="section-title">Security, last 24 hours</h2>
                <ul className="mini-list">
                  <li><span>Failed sign-ins</span><strong>{data.security.failedLogins24h}</strong></li>
                  <li><span>Blocked requests (403)</span><strong>{data.security.accessDenied24h}</strong></li>
                </ul>
                <h2 className="section-title" style={{ marginTop: 22 }}>Inventory by status</h2>
                <ul className="mini-list">
                  {Object.entries(data.inventory.byStatus).map(([k, n]) => <li key={k}><span>{titleCase(k)}</span><strong>{n}</strong></li>)}
                </ul>
              </section>
            </div>
            <section className="panel">
              <h2 className="section-title">Recent library activity</h2>
              <ActivityList items={data.recentActivity} timezone={data.timezone} />
            </section>
          </>
        )}
      </DataState>
    </div>
  );
}
