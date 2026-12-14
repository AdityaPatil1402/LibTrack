import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { formatDate, formatDateTime, formatRupees, formatDay } from '../../lib/format.js';
import { ROLE_LABEL } from '../../lib/roles.js';
import { ActionDialog, DataState, EventBadge, Pager, SearchBox, useFlash } from '../../components/staff.jsx';
import { AuditSummary } from './AuditPage.jsx';

const ROLE_BADGE = { ADMIN: 'badge-bad', LIBRARIAN: 'badge-info', STUDENT: 'badge-muted' };

export default function UsersPage() {
  const { user: me } = useAuth();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [active, setActive] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);
  const [flash, setFlash] = useFlash();
  const search = useDebouncedValue(q, 300);
  useEffect(() => setPage(1), [search, role, active]);
  const { data, error, loading, reload } = useApi((s) => api.adminUsers({ q: search, role, active, page }, s), [search, role, active, page]);
  return (
    <div className="stack-lg">
      <div className="page-head"><h1>Users</h1><p>Search accounts, manage librarian access and activate or deactivate accounts. Every change is audited.</p></div>
      {flash}
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search name, username or email" />
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Filter by role"><option value="">All roles</option><option value="STUDENT">Students</option><option value="LIBRARIAN">Librarians</option><option value="ADMIN">Administrators</option></select>
        <select value={active} onChange={(e) => setActive(e.target.value)} aria-label="Filter by status"><option value="">Any status</option><option value="true">Active</option><option value="false">Deactivated</option></select>
      </div>
      <DataState loading={loading} error={error} onRetry={reload} empty={data && data.users.length === 0} emptyText="No users match.">
        {data && (
          <>
            <div className="table-wrap"><table className="data-table">
              <thead><tr><th>User</th><th>Role</th><th>Status</th><th className="num">Loans</th><th>Last sign-in</th><th /></tr></thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.id}>
                    <td><button type="button" className="row-link" onClick={() => setOpenId(u.id)}>{u.fullName}{u.id === me.id && ' (you)'}</button><div className="cell-sub">@{u.username} · {u.email}</div></td>
                    <td><span className={`badge ${ROLE_BADGE[u.role]}`}>{ROLE_LABEL[u.role]}</span></td>
                    <td><span className={`badge ${u.isActive ? 'badge-good' : 'badge-muted'}`}>{u.isActive ? 'Active' : 'Deactivated'}</span></td>
                    <td className="num">{u.activeLoans}</td>
                    <td className="cell-sub">{u.lastLoginAt ? formatDay(u.lastLoginAt) : 'Never'}</td>
                    <td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setOpenId(u.id)}>Manage</button></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <Pager data={data} onPage={setPage} />
          </>
        )}
      </DataState>
      {openId && <UserSheet id={openId} isSelf={openId === me.id} onClose={() => setOpenId(null)} onChanged={(m) => { setFlash(m); reload(); }} />}
    </div>
  );
}

function UserSheet({ id, isSelf, onClose, onChanged }) {
  const { data, error, loading, reload } = useApi((s) => api.adminUser(id, s), [id]);
  const [dialog, setDialog] = useState(null);
  const u = data?.user;
  const done = (r) => { setDialog(null); onChanged(r.message); reload(); };
  const canRole = u && !isSelf && u.role !== 'ADMIN';
  const nextRole = u?.role === 'LIBRARIAN' ? 'STUDENT' : 'LIBRARIAN';
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sheet" role="dialog" aria-modal="true" aria-label="User details">
        <button type="button" className="btn btn-ghost modal-close" onClick={onClose} aria-label="Close">✕</button>
        <DataState loading={loading} error={error} onRetry={reload}>
          {u && (
            <>
              <h2>{u.fullName}</h2>
              <p className="muted">@{u.username} · {ROLE_LABEL[u.role]} · {u.isActive ? 'Active' : 'Deactivated'}</p>
              <dl className="kv">
                <div><dt>Email</dt><dd>{u.email}</dd></div><div><dt>Phone</dt><dd>{u.phone || '—'}</dd></div>
                <div><dt>Joined</dt><dd>{formatDateTime(u.createdAt)}</dd></div><div><dt>Last sign-in</dt><dd>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Never'}</dd></div>
                <div><dt>Active loans</dt><dd>{u.activeLoans} ({data.stats.overdueLoans} overdue)</dd></div><div><dt>Fines owed</dt><dd>{formatRupees(data.stats.finesOwed)}</dd></div>
                <div><dt>Live sessions</dt><dd>{data.stats.activeSessions}</dd></div>
              </dl>
              {isSelf ? <p className="muted small">You cannot change your own role or status.</p> : (
                <div className="dialog-actions" style={{ justifyContent: 'flex-start' }}>
                  {canRole && <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setDialog('role')}>{nextRole === 'LIBRARIAN' ? 'Make librarian' : 'Revoke librarian access'}</button>}
                  <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog('status')}>{u.isActive ? 'Deactivate account' : 'Reactivate account'}</button>
                  {u.role === 'ADMIN' && <span className="muted small">Administrator roles cannot be changed here.</span>}
                </div>
              )}
              <div className="sheet-section"><h3>Borrowing activity</h3>
                {data.recentEvents.length === 0 ? <p className="muted">None.</p> : (
                  <ul className="mini-list">{data.recentEvents.map((e) => <li key={e.id}><span><EventBadge type={e.type} /> {e.bookTitle}</span><span className="muted small">{formatDay(e.occurredAt)}</span></li>)}</ul>
                )}
              </div>
              <div className="sheet-section"><h3>Account and security activity</h3><AuditSummary entries={data.recentAudit} /></div>
            </>
          )}
        </DataState>
        {dialog === 'role' && (
          <ActionDialog title={nextRole === 'LIBRARIAN' ? 'Make this user a librarian?' : 'Revoke librarian access?'} intro="They are signed out everywhere and get the new role's screens at next sign-in. Staff accounts cannot borrow books." confirmLabel="Confirm" onCancel={() => setDialog(null)}
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => done(await api.setUserRole(id, { role: nextRole, reason: v.reason }))} />
        )}
        {dialog === 'status' && (
          <ActionDialog title={u.isActive ? 'Deactivate this account?' : 'Reactivate this account?'} intro={u.isActive ? 'They are signed out everywhere and cannot sign in. Existing loans stay on record.' : 'They will be able to sign in again.'} confirmLabel={u.isActive ? 'Deactivate' : 'Reactivate'} onCancel={() => setDialog(null)}
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => done(await api.setUserStatus(id, { isActive: !u.isActive, reason: v.reason }))} />
        )}
      </div>
    </div>
  );
}
