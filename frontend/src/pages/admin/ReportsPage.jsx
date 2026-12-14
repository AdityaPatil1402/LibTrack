import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatDate, formatRupees } from '../../lib/format.js';
import { Icon } from '../../components/icons.jsx';
import { DataState, StatCard } from '../../components/staff.jsx';

export default function ReportsPage() {
  const { data, error, loading, reload } = useApi((s) => api.reports(s), []);
  const max = data ? Math.max(1, ...data.daily.map((d) => d.issued + d.returned + d.renewed)) : 1;
  return (
    <div className="stack-lg">
      <div className="page-head"><h1>Reports</h1><p>Operational figures computed live from the database.</p></div>
      <DataState loading={loading} error={error} onRetry={reload}>
        {data && (
          <>
            <div className="stat-grid">
              <StatCard icon={Icon.Clock} label="Overdue loans" value={data.overdue.overdueLoans} note={`${data.overdue.membersWithOverdue} members · longest ${data.overdue.longestOverdueDays} days`} tone={data.overdue.overdueLoans ? 'bad' : undefined} />
              <StatCard icon={Icon.Rupee} label="Accruing fines" value={formatRupees(data.fines.accruingInr)} note="Not yet finalised" />
              <StatCard icon={Icon.Rupee} label="Finalised fines (net)" value={formatRupees(data.fines.netInr)} note={`${data.fines.finalisedFines} fines · adjustments ${formatRupees(data.fines.adjustmentsInr)}`} />
            </div>
            <section className="panel">
              <h2 className="section-title">Circulation, last 30 days</h2>
              {data.daily.length === 0 ? <p className="muted">No circulation in this period.</p> : (
                <>
                  <div className="spark" role="img" aria-label="Daily circulation">
                    {data.daily.map((d) => <span key={d.day} style={{ height: `${((d.issued + d.returned + d.renewed) / max) * 100}%` }} title={`${formatDate(d.day)}: ${d.issued} issued, ${d.returned} returned, ${d.renewed} renewed`} />)}
                  </div>
                  <p className="muted small">Issued {data.daily.reduce((n, d) => n + d.issued, 0)} · Returned {data.daily.reduce((n, d) => n + d.returned, 0)} · Renewed {data.daily.reduce((n, d) => n + d.renewed, 0)}. Hover a bar for the day.</p>
                </>
              )}
            </section>
            <div className="cards-2">
              <section className="panel"><h2 className="section-title">Most borrowed (90 days)</h2>
                {data.topTitles.length === 0 ? <p className="muted">No loans yet.</p> : <ol className="mini-list">{data.topTitles.map((t) => <li key={t.id}><span>{t.title} <span className="muted">· {t.author}</span></span><strong>{t.issues}</strong></li>)}</ol>}
              </section>
              <section className="panel"><h2 className="section-title">Inventory by genre</h2>
                <div className="bar-list">
                  {data.inventoryByGenre.map((g) => (
                    <div className="bar-row" key={g.genre}><span>{g.genre}</span>
                      <div className="bar-track"><div className="bar-fill" style={{ width: `${(g.issued / Math.max(1, g.total)) * 100}%` }} /><div className="bar-fill alt" style={{ width: `${(g.available / Math.max(1, g.total)) * 100}%` }} /></div>
                      <span className="num">{g.total}</span></div>
                  ))}
                </div>
                <p className="legend"><span>■ issued</span><span>■ available</span><span>rest: inspection, damaged, lost, withdrawn</span></p>
              </section>
            </div>
            <section className="panel"><h2 className="section-title">Overdue loans</h2>
              {data.overdue.loans.length === 0 ? <p className="muted">Nothing is overdue.</p> : (
                <div className="table-wrap"><table className="data-table"><thead><tr><th>Member</th><th>Book</th><th>Copy</th><th>Due</th><th className="num">Days overdue</th></tr></thead>
                  <tbody>{data.overdue.loans.map((l) => <tr key={l.issueId}><td>{l.member}<div className="cell-sub">@{l.username}</div></td><td>{l.bookTitle}</td><td className="mono">{l.copyCode}</td><td>{formatDate(l.dueDate)}</td><td className="num">{l.overdueDays}</td></tr>)}</tbody></table></div>
              )}
            </section>
          </>
        )}
      </DataState>
    </div>
  );
}
