// Multi-role integration: STUDENT / LIBRARIAN / ADMIN on the real app and the real PostgreSQL database.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Client, cleanupTestUsers, createTestBook, giveIssue, pool, query, signedInClient, startServer } from './helpers.js';

let srv;
const open = { loginPerAccountLimit: 1000, loginPerIpLimit: 1000, signupLimit: 1000, passwordChangeLimit: 1000 };

before(async () => {
  await cleanupTestUsers();
  srv = await startServer({ rateLimits: open });
});
after(async () => {
  await srv.close();
  await cleanupTestUsers();
  await pool.end();
});

/** A signed-in account promoted to `role` straight in the database (the only way to create staff in tests). */
async function as(role) {
  const r = await signedInClient(srv.base);
  if (role !== 'STUDENT') await query(`UPDATE users SET role_id = (SELECT id FROM roles WHERE name = $1) WHERE id = $2`, [role, r.user.id]);
  return r;
}
const rate = async () => Number((await query(`SELECT value FROM system_config WHERE key = 'fine_per_day_inr'`)).rows[0].value);

describe('roles and demo accounts', () => {
  test('three roles exist and the old USER role is gone', async () => {
    const { rows } = await query('SELECT name FROM roles ORDER BY name');
    assert.deepEqual(rows.map((r) => r.name), ['ADMIN', 'LIBRARIAN', 'STUDENT']);
  });

  test('each demo account can log in and reports its role', async () => {
    for (const [identifier, password, role] of [['demo_admin', 'Admin@12345', 'ADMIN'], ['demo_librarian', 'Librarian@12345', 'LIBRARIAN'], ['demo_student', 'Student@12345', 'STUDENT']]) {
      const c = new Client(srv.base);
      const res = await c.post('/api/auth/login', { identifier, password });
      assert.equal(res.status, 200, identifier);
      assert.equal(res.json.user.role, role);
      assert.equal((await c.get('/api/auth/me')).json.user.role, role);
    }
  });

  test('signup always creates a STUDENT, even if a role is sent', async () => {
    const c = new Client(srv.base);
    const data = { fullName: 'Sneaky Person', username: `zz_test_sneak${Date.now().toString(36)}`, password: 'Secret123', confirmPassword: 'Secret123', email: `zz_test_sneak${Date.now()}@example.com`, phone: '+919876543210', role: 'ADMIN', roleId: 1 };
    assert.equal((await c.post('/api/auth/signup', data)).status, 201);
    const login = await c.post('/api/auth/login', { identifier: data.username, password: data.password });
    assert.equal(login.json.user.role, 'STUDENT');
  });

  test('a profile update cannot change the role', async () => {
    const s = await as('STUDENT');
    await s.client.patch('/api/profile', { fullName: 'Still Student', role: 'ADMIN' });
    assert.equal((await s.client.get('/api/auth/me')).json.user.role, 'STUDENT');
  });
});

describe('API-level authorization', () => {
  test('anonymous requests get 401 on every staff and admin area', async () => {
    const c = new Client(srv.base);
    for (const p of ['/api/staff/inventory/copies', '/api/staff/circulation/issues', '/api/staff/librarian/dashboard', '/api/admin/users', '/api/admin/audit', '/api/admin/settings']) {
      assert.equal((await c.get(p)).status, 401, p);
    }
  });

  test('a student gets 403 on all staff and admin APIs', async () => {
    const { client } = await as('STUDENT');
    for (const p of ['/api/staff/inventory/copies', '/api/staff/inventory/inspections', '/api/staff/circulation/issues', '/api/staff/circulation/fines',
      '/api/staff/librarian/dashboard', '/api/staff/admin/dashboard', '/api/admin/users', '/api/admin/catalogue/books', '/api/admin/settings', '/api/admin/audit', '/api/admin/reports']) {
      assert.equal((await client.get(p)).status, 403, p);
    }
    assert.equal((await client.post('/api/staff/inventory/copies', { bookId: 1 })).status, 403);
    assert.equal((await client.post('/api/admin/users/1/role', { role: 'ADMIN', reason: 'let me in' })).status, 403);
  });

  test('a librarian cannot reach user management, catalogue writes, settings, audit or reports', async () => {
    const { client } = await as('LIBRARIAN');
    for (const p of ['/api/admin/users', '/api/admin/catalogue/books', '/api/admin/settings', '/api/admin/audit', '/api/admin/reports', '/api/staff/admin/dashboard']) {
      assert.equal((await client.get(p)).status, 403, p);
    }
    assert.equal((await client.post('/api/admin/catalogue/books', {})).status, 403);
    assert.equal((await client.get('/api/staff/inventory/copies')).status, 200);
    assert.equal((await client.get('/api/staff/librarian/dashboard')).status, 200);
  });

  test('an admin cannot change shelves (inventory writes) or open the librarian dashboard', async () => {
    const { client } = await as('ADMIN');
    assert.equal((await client.post('/api/staff/inventory/copies', { bookId: 1 })).status, 403);
    assert.equal((await client.post('/api/staff/inventory/inspections/1', { outcome: 'AVAILABLE', reason: 'nope' })).status, 403);
    assert.equal((await client.get('/api/staff/librarian/dashboard')).status, 403);
    assert.equal((await client.get('/api/staff/inventory/copies')).status, 200);
    assert.equal((await client.get('/api/admin/users')).status, 200);
  });

  test('staff cannot use the student borrowing workflow', async () => {
    const book = await createTestBook({ copies: 'AA' });
    for (const role of ['LIBRARIAN', 'ADMIN']) {
      const { client } = await as(role);
      assert.equal((await client.post('/api/issues', { bookId: book.id })).status, 403, role);
      assert.equal((await client.get('/api/issues/mine')).status, 403, role);
      assert.equal((await client.get('/api/dashboard/summary')).status, 403, role);
      assert.equal((await client.get('/api/catalogue/books')).status, 200, role); // read-only browsing is allowed
    }
    // ...and the database refuses a loan for a non-student even if application code were bypassed.
    const lib = await as('LIBRARIAN');
    await assert.rejects(() => giveIssue(lib.user.id, book, book.copies[0]), /only STUDENT accounts/);
  });

  test('forbidden attempts are recorded in the audit log', async () => {
    const s = await as('STUDENT');
    await s.client.get('/api/admin/users');
    await new Promise((r) => setTimeout(r, 200));
    const { rows } = await query(`SELECT details FROM audit_logs WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1`, [s.user.id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].details.path, '/api/admin/users');
  });
});

describe('admin: user management', () => {
  test('lists, searches and shows a profile with activity; staff-only fields stay out of student responses', async () => {
    const admin = await as('ADMIN');
    const s = await as('STUDENT');
    const list = await admin.client.get(`/api/admin/users?q=${s.data.username}`);
    assert.equal(list.status, 200);
    assert.equal(list.json.users.length, 1);
    assert.equal(list.json.users[0].role, 'STUDENT');
    assert.ok(!JSON.stringify(list.json).includes('password'));
    const detail = await admin.client.get(`/api/admin/users/${s.user.id}`);
    assert.equal(detail.json.user.email, s.data.email);
    assert.equal(detail.json.stats.activeSessions, 1);
    assert.ok(detail.json.recentAudit.some((a) => a.action === 'LOGIN_SUCCESS'));
  });

  test('role changes: STUDENT <-> LIBRARIAN only, sessions revoked, audited', async () => {
    const admin = await as('ADMIN');
    const s = await as('STUDENT');
    const up = await admin.client.post(`/api/admin/users/${s.user.id}/role`, { role: 'LIBRARIAN', reason: 'zz_test promote' });
    assert.equal(up.status, 200);
    // the student's old session is gone
    assert.equal((await s.client.get('/api/auth/me')).status, 401);
    const again = new Client(srv.base);
    const login = await again.post('/api/auth/login', { identifier: s.data.username, password: s.data.password });
    assert.equal(login.json.user.role, 'LIBRARIAN');
    assert.equal((await again.get('/api/staff/inventory/copies')).status, 200);
    assert.equal((await again.get('/api/issues/mine')).status, 403);

    const down = await admin.client.post(`/api/admin/users/${s.user.id}/role`, { role: 'STUDENT', reason: 'zz_test demote' });
    assert.equal(down.status, 200);
    assert.equal((await again.get('/api/staff/inventory/copies')).status, 401);

    const { rows } = await query(`SELECT details FROM audit_logs WHERE action = 'ROLE_CHANGED' AND target_id = $1 ORDER BY id`, [String(s.user.id)]);
    assert.deepEqual(rows.map((r) => [r.details.from, r.details.to]), [['STUDENT', 'LIBRARIAN'], ['LIBRARIAN', 'STUDENT']]);
  });

  test('privilege escalation attempts are rejected', async () => {
    const admin = await as('ADMIN');
    const other = await as('ADMIN');
    const s = await as('STUDENT');
    const lib = await as('LIBRARIAN');
    assert.equal((await admin.client.post(`/api/admin/users/${s.user.id}/role`, { role: 'ADMIN', reason: 'zz_test escalate' })).status, 400);
    assert.equal((await admin.client.post(`/api/admin/users/${admin.user.id}/role`, { role: 'STUDENT', reason: 'zz_test self' })).status, 403);
    assert.equal((await admin.client.post(`/api/admin/users/${admin.user.id}/status`, { isActive: false, reason: 'zz_test self' })).status, 403);
    assert.equal((await admin.client.post(`/api/admin/users/${other.user.id}/role`, { role: 'STUDENT', reason: 'zz_test demote admin' })).status, 403);
    assert.equal((await lib.client.post(`/api/admin/users/${s.user.id}/role`, { role: 'LIBRARIAN', reason: 'zz_test lib' })).status, 403);
    assert.equal((await s.client.post(`/api/admin/users/${lib.user.id}/role`, { role: 'STUDENT', reason: 'zz_test stu' })).status, 403);
    const { rows } = await query(`SELECT r.name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [s.user.id]);
    assert.equal(rows[0].name, 'STUDENT');
  });

  test('a student with an active loan cannot be made a librarian', async () => {
    const admin = await as('ADMIN');
    const s = await as('STUDENT');
    const book = await createTestBook({ copies: 'AA' });
    await giveIssue(s.user.id, book, book.copies[0]);
    const res = await admin.client.post(`/api/admin/users/${s.user.id}/role`, { role: 'LIBRARIAN', reason: 'zz_test blocked' });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'HAS_ACTIVE_CIRCULATION');
  });

  test('deactivation blocks login, ends live sessions and can be reversed', async () => {
    const admin = await as('ADMIN');
    const s = await as('STUDENT');
    assert.equal((await admin.client.post(`/api/admin/users/${s.user.id}/status`, { isActive: false, reason: '' })).status, 400);
    assert.equal((await admin.client.post(`/api/admin/users/${s.user.id}/status`, { isActive: false, reason: 'zz_test left' })).status, 200);
    assert.equal((await s.client.get('/api/auth/me')).status, 401);
    const fresh = new Client(srv.base);
    const login = await fresh.post('/api/auth/login', { identifier: s.data.username, password: s.data.password });
    assert.equal(login.status, 403);
    assert.equal(login.json.code, 'ACCOUNT_DEACTIVATED');
    assert.equal((await admin.client.post(`/api/admin/users/${s.user.id}/status`, { isActive: false, reason: 'zz_test again' })).status, 409);
    assert.equal((await admin.client.post(`/api/admin/users/${s.user.id}/status`, { isActive: true, reason: 'zz_test back' })).status, 200);
    assert.equal((await fresh.post('/api/auth/login', { identifier: s.data.username, password: s.data.password })).status, 200);
  });

  test('the last active administrator cannot be deactivated', async () => {
    const a = await as('ADMIN');
    const b = await as('ADMIN');
    const others = (await query(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'ADMIN' AND u.is_active AND u.id NOT IN ($1, $2)`, [a.user.id, b.user.id])).rows.map((r) => r.id);
    try {
      if (others.length) await query(`UPDATE users SET is_active = FALSE WHERE id = ANY($1)`, [others]);
      assert.equal((await a.client.post(`/api/admin/users/${b.user.id}/status`, { isActive: false, reason: 'zz_test one' })).status, 200);
      // a is now the only active admin: another (stand-in) admin trying to deactivate a must be refused
      const { setUserActive } = await import('../src/services/adminUserService.js');
      await assert.rejects(() => setUserActive(a.user.id, false, 'zz_test last', { id: 999999999 }, null), (e) => e.code === 'LAST_ADMIN');
    } finally {
      if (others.length) await query(`UPDATE users SET is_active = TRUE WHERE id = ANY($1)`, [others]);
    }
  });
});

describe('audit log', () => {
  test('failed and successful logins are recorded; audit rows cannot be edited or deleted', async () => {
    const s = await as('STUDENT');
    const c = new Client(srv.base);
    await c.post('/api/auth/login', { identifier: s.data.username, password: 'WrongPass1' });
    await c.post('/api/auth/login', { identifier: `${s.data.username}_nobody`, password: 'WrongPass1' });
    const { rows } = await query(`SELECT action FROM audit_logs WHERE actor_user_id = $1 OR details->>'identifier' = $2 ORDER BY id`, [s.user.id, `${s.data.username}_nobody`]);
    assert.deepEqual(rows.map((r) => r.action).sort(), ['LOGIN_FAILED', 'LOGIN_FAILED', 'LOGIN_SUCCESS']);
    await assert.rejects(() => query(`UPDATE audit_logs SET action = 'X' WHERE id = (SELECT max(id) FROM audit_logs)`), /immutable/);
    await assert.rejects(() => query(`DELETE FROM audit_logs WHERE id = (SELECT max(id) FROM audit_logs)`), /immutable/);
    await assert.rejects(() => query(`TRUNCATE audit_logs`), /immutable/);
  });

  test('admins can filter the log; students and librarians cannot read it', async () => {
    const admin = await as('ADMIN');
    const res = await admin.client.get('/api/admin/audit?category=SECURITY&pageSize=5');
    assert.equal(res.status, 200);
    assert.ok(res.json.entries.every((e) => e.category === 'SECURITY'));
    assert.equal((await admin.client.get('/api/admin/audit?category=BOGUS')).status, 400);
  });
});

describe('librarian: inventory and inspection', () => {
  test('adds copies with unique generated IDs, even concurrently', async () => {
    const lib = await as('LIBRARIAN');
    const book = await createTestBook({ copies: 'AA' });
    const results = await Promise.all([1, 2, 3, 4].map(() => lib.client.post('/api/staff/inventory/copies', { bookId: book.id, conditionNotes: 'zz new' })));
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.text)));
    const codes = results.map((r) => r.json.copyCode);
    assert.equal(new Set(codes).size, 4);
    const prefix = book.copies[0].copy_code.slice(0, -3);
    assert.deepEqual([...codes].sort(), [3, 4, 5, 6].map((n) => `${prefix}00${n}`));
    const { rows } = await query(`SELECT count(*)::int AS n FROM transaction_events WHERE book_id = $1 AND event_type = 'COPY_ADDED'`, [book.id]);
    assert.equal(rows[0].n, 4);
  });

  test('validates input and refuses archived titles', async () => {
    const lib = await as('LIBRARIAN');
    const archived = await createTestBook({ copies: 'A', archived: true });
    assert.equal((await lib.client.post('/api/staff/inventory/copies', { bookId: 'x' })).status, 400);
    assert.equal((await lib.client.post('/api/staff/inventory/copies', { bookId: 999999999 })).status, 404);
    assert.equal((await lib.client.post('/api/staff/inventory/copies', { bookId: archived.id })).status, 409);
    assert.equal((await lib.client.post('/api/staff/inventory/copies', { bookId: archived.id, status: 'ISSUED' })).status, 400);
  });

  test('status transitions follow the rules and each change writes an immutable event', async () => {
    const lib = await as('LIBRARIAN');
    const book = await createTestBook({ copies: 'AAIL' });
    const [a, , issued] = book.copies;
    const set = (id, status, reason = 'zz_test reason') => lib.client.post(`/api/staff/inventory/copies/${id}/status`, { status, reason });
    assert.equal((await set(a.id, 'AVAILABLE')).status, 400); // AVAILABLE is not a manual target
    assert.equal((await set(a.id, 'DAMAGED', '')).status, 400); // reason required
    assert.equal((await set(a.id, 'DAMAGED')).status, 200);
    assert.equal((await set(a.id, 'WITHDRAWN')).status, 200);
    assert.equal((await set(a.id, 'LOST')).status, 409); // WITHDRAWN -> LOST not allowed
    assert.equal((await set(a.id, 'UNDER_INSPECTION')).status, 200); // reinstated, must be inspected
    assert.equal((await set(issued.id, 'DAMAGED')).status, 409); // on loan: untouchable
    const { rows } = await query(`SELECT event_type, previous_state, new_state, reason, actor_user_id FROM transaction_events WHERE copy_id = $1 ORDER BY id`, [a.id]);
    assert.deepEqual(rows.map((r) => r.new_state.copyStatus), ['DAMAGED', 'WITHDRAWN', 'UNDER_INSPECTION']);
    assert.ok(rows.every((r) => r.event_type === 'COPY_STATUS_CHANGED' && r.actor_user_id === lib.user.id));
    await assert.rejects(() => query(`UPDATE transaction_events SET reason = 'x' WHERE copy_id = $1`, [a.id]), /immutable/);
  });

  test('a student return puts the copy in the queue; only an inspection makes it AVAILABLE again', async () => {
    const lib = await as('LIBRARIAN');
    const s = await as('STUDENT');
    const book = await createTestBook({ copies: 'A' });
    const issued = await s.client.post('/api/issues', { bookId: book.id });
    assert.equal(issued.status, 201);
    const issueId = issued.json.issue.id;
    assert.equal((await s.client.post(`/api/issues/${issueId}/return`)).status, 200);

    let queue = (await lib.client.get('/api/staff/inventory/inspections')).json.items;
    const item = queue.find((i) => i.copyId === book.copies[0].id);
    assert.ok(item, 'returned copy is queued');
    assert.equal(item.lastLoan.memberUsername, s.data.username);
    // not issuable while waiting
    assert.equal((await s.client.post('/api/issues', { bookId: book.id })).status, 409);
    // cannot be flipped to AVAILABLE through the generic status route
    assert.equal((await lib.client.post(`/api/staff/inventory/copies/${item.copyId}/status`, { status: 'AVAILABLE', reason: 'zz_test sneaky' })).status, 400);

    assert.equal((await lib.client.post(`/api/staff/inventory/inspections/${item.copyId}`, { outcome: 'AVAILABLE', reason: '' })).status, 400);
    assert.equal((await lib.client.post(`/api/staff/inventory/inspections/${item.copyId}`, { outcome: 'ISSUED', reason: 'zz_test bad' })).status, 400);
    const ok = await lib.client.post(`/api/staff/inventory/inspections/${item.copyId}`, { outcome: 'AVAILABLE', reason: 'zz_test checked, good condition', conditionNotes: 'Good' });
    assert.equal(ok.status, 200);
    queue = (await lib.client.get('/api/staff/inventory/inspections')).json.items;
    assert.ok(!queue.some((i) => i.copyId === item.copyId));
    const { rows: ev } = await query(`SELECT user_id, issue_id, actor_user_id, previous_state, new_state FROM transaction_events WHERE copy_id = $1 AND event_type = 'COPY_INSPECTED'`, [item.copyId]);
    assert.equal(ev.length, 1);
    assert.equal(ev[0].issue_id, issueId);
    assert.equal(ev[0].user_id, s.user.id);
    assert.equal(ev[0].actor_user_id, lib.user.id);
    // and now it can be borrowed again: cross-role consistency
    assert.equal((await s.client.post('/api/issues', { bookId: book.id })).status, 201);
    // inspecting twice is refused
    assert.equal((await lib.client.post(`/api/staff/inventory/inspections/${item.copyId}`, { outcome: 'DAMAGED', reason: 'zz_test again' })).status, 409);
  });

  test('inspection outcomes DAMAGED and LOST leave the copy unavailable; concurrent inspections have one winner', async () => {
    const lib = await as('LIBRARIAN');
    const book = await createTestBook({ copies: 'UUU' });
    const [c1, c2, c3] = book.copies;
    assert.equal((await lib.client.post(`/api/staff/inventory/inspections/${c1.id}`, { outcome: 'DAMAGED', reason: 'zz_test torn cover' })).status, 200);
    assert.equal((await lib.client.post(`/api/staff/inventory/inspections/${c2.id}`, { outcome: 'LOST', reason: 'zz_test missing pages, unrecoverable' })).status, 200);
    const { rows } = await query(`SELECT status FROM book_copies WHERE id = ANY($1) ORDER BY id`, [[c1.id, c2.id]]);
    assert.deepEqual(rows.map((r) => r.status), ['DAMAGED', 'LOST']);
    const race = await Promise.all(['AVAILABLE', 'DAMAGED'].map((outcome) => lib.client.post(`/api/staff/inventory/inspections/${c3.id}`, { outcome, reason: 'zz_test race' })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    const { rows: n } = await query(`SELECT count(*)::int AS n FROM transaction_events WHERE copy_id = $1 AND event_type = 'COPY_INSPECTED'`, [c3.id]);
    assert.equal(n[0].n, 1);
  });

  test('copy detail shows history; details can be edited with an event; dashboard matches the database', async () => {
    const lib = await as('LIBRARIAN');
    const book = await createTestBook({ copies: 'A' });
    const id = book.copies[0].id;
    assert.equal((await lib.client.patch(`/api/staff/inventory/copies/${id}`, { conditionNotes: 'Spine reinforced' })).status, 200);
    assert.equal((await lib.client.patch(`/api/staff/inventory/copies/${id}`, { acquiredOn: 'not-a-date' })).status, 400);
    const detail = (await lib.client.get(`/api/staff/inventory/copies/${id}`)).json;
    assert.equal(detail.copy.conditionNotes, 'Spine reinforced');
    assert.equal(detail.history[0].type, 'COPY_DETAILS_UPDATED');

    const dash = (await lib.client.get('/api/staff/librarian/dashboard')).json;
    const { rows } = await query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'UNDER_INSPECTION')::int AS insp, count(*) FILTER (WHERE status = 'AVAILABLE')::int AS avail FROM book_copies`);
    assert.equal(dash.inventory.totalCopies, rows[0].total);
    assert.equal(dash.awaitingInspection, rows[0].insp);
    assert.equal(dash.inventory.byStatus.AVAILABLE, rows[0].avail);
    assert.ok(dash.recentActivity.length > 0);
  });
});

describe('circulation: issues, lost loans and fines', () => {
  test('staff can search issues and the overdue list; students cannot', async () => {
    const lib = await as('LIBRARIAN');
    const s = await as('STUDENT');
    const book = await createTestBook({ copies: 'AA' });
    await giveIssue(s.user.id, book, book.copies[0], { dueInDays: -5 });
    const res = await lib.client.get(`/api/staff/circulation/issues?q=${s.data.username}&overdue=true`);
    assert.equal(res.status, 200);
    assert.equal(res.json.issues.length, 1);
    assert.equal(res.json.issues[0].overdueDays, 5);
    assert.equal(res.json.issues[0].accruedFine, 5 * (await rate()));
    assert.equal(res.json.issues[0].member.username, s.data.username);
    assert.ok(!('email' in res.json.issues[0].member) && !('phone' in res.json.issues[0].member));
    assert.equal((await s.client.get('/api/staff/circulation/issues')).status, 403);
    assert.equal((await lib.client.get('/api/staff/circulation/issues?status=BOGUS')).status, 400);
  });

  test('marking a loan lost finalises the fine on that date, sets the copy LOST and logs it', async () => {
    const lib = await as('LIBRARIAN');
    const s = await as('STUDENT');
    const book = await createTestBook({ copies: 'AA' });
    const issueId = await giveIssue(s.user.id, book, book.copies[0], { dueInDays: -3 });
    assert.equal((await s.client.post(`/api/staff/circulation/issues/${issueId}/mark-lost`, { reason: 'zz_test x' })).status, 403);
    assert.equal((await lib.client.post(`/api/staff/circulation/issues/${issueId}/mark-lost`, { reason: '' })).status, 400);
    const res = await lib.client.post(`/api/staff/circulation/issues/${issueId}/mark-lost`, { reason: 'zz_test member reported lost' });
    assert.equal(res.status, 200);
    assert.equal(res.json.fine.amount, 3 * (await rate()));
    assert.equal((await lib.client.post(`/api/staff/circulation/issues/${issueId}/mark-lost`, { reason: 'zz_test twice' })).status, 409);
    const { rows } = await query(`SELECT i.status AS issue_status, c.status AS copy_status FROM issues i JOIN book_copies c ON c.id = i.copy_id WHERE i.id = $1`, [issueId]);
    assert.deepEqual(rows[0], { issue_status: 'LOST', copy_status: 'LOST' });
    const detail = (await lib.client.get(`/api/staff/circulation/issues/${issueId}`)).json;
    const lost = detail.events.find((e) => e.type === 'BOOK_LOST');
    assert.equal(lost.reason, 'zz_test member reported lost');
    assert.equal(lost.actorName, 'Test Reader');
    assert.equal(detail.issue.fine.amount, 3 * (await rate()));
    // the student's own dashboard shows the finalised fine
    assert.equal((await s.client.get('/api/dashboard/summary')).json.fines.outstanding, 3 * (await rate()));
  });

  test('fine adjustments are append-only, bounded, reversible by a new correction and reach the student', async () => {
    const lib = await as('LIBRARIAN');
    const admin = await as('ADMIN');
    const s = await as('STUDENT');
    const book = await createTestBook({ copies: 'AA' });
    const issueId = await giveIssue(s.user.id, book, book.copies[0], { dueInDays: -10 });
    await lib.client.post(`/api/staff/circulation/issues/${issueId}/mark-lost`, { reason: 'zz_test lost for fine' });
    const fineAmount = 10 * (await rate());
    const { rows: f } = await query('SELECT id FROM fines WHERE issue_id = $1', [issueId]);
    const fineId = f[0].id;
    const adj = (c, body) => c.client.post(`/api/staff/circulation/fines/${fineId}/adjustments`, body);

    assert.equal((await adj(s, { amountDelta: -5, reason: 'zz_test hack' })).status, 403);
    assert.equal((await adj(lib, { amountDelta: 0, reason: 'zz_test zero' })).status, 400);
    assert.equal((await adj(lib, { amountDelta: -5, reason: 'x' })).status, 400);
    assert.equal((await adj(lib, { amountDelta: -(fineAmount + 1), reason: 'zz_test too much' })).status, 409);
    const first = await adj(lib, { amountDelta: -4, reason: 'zz_test partial waiver' });
    assert.equal(first.status, 201);
    assert.equal(first.json.fineAfter, fineAmount - 4);
    assert.equal((await adj(admin, { amountDelta: 1, reason: 'zz_test admin correction' })).status, 201); // admins may adjust too

    const rev = await lib.client.post(`/api/staff/circulation/fines/${fineId}/adjustments/${first.json.adjustmentId}/reverse`, { reason: 'zz_test waiver was wrong' });
    assert.equal(rev.status, 201);
    assert.equal(rev.json.fineAfter, fineAmount + 1 - 0);
    assert.equal((await lib.client.post(`/api/staff/circulation/fines/${fineId}/adjustments/${first.json.adjustmentId}/reverse`, { reason: 'zz_test twice' })).status, 409);
    assert.equal((await lib.client.post(`/api/staff/circulation/fines/${fineId}/adjustments/${rev.json.adjustmentId}/reverse`, { reason: 'zz_test reverse a reversal' })).status, 409);

    const { rows: ev } = await query(`SELECT id, corrects_event_id, new_state FROM transaction_events WHERE issue_id = $1 AND event_type = 'FINE_ADJUSTED' ORDER BY id`, [issueId]);
    assert.equal(ev.length, 3);
    assert.equal(ev[2].corrects_event_id, ev[0].id);
    const { rows: rows } = await query('SELECT count(*)::int AS n, sum(amount_delta_inr) AS net FROM fine_adjustments WHERE fine_id = $1', [fineId]);
    assert.equal(rows[0].n, 3);
    assert.equal(Number(rows[0].net), 1);
    // the original fine row is untouched
    assert.equal(Number((await query('SELECT amount_inr FROM fines WHERE id = $1', [fineId])).rows[0].amount_inr), fineAmount);
    const listed = (await lib.client.get(`/api/staff/circulation/fines?q=${s.data.username}`)).json.fines[0];
    assert.equal(listed.net, fineAmount + 1);
  });
});

describe('admin: catalogue management', () => {
  test('creates, updates, archives and restores a title; archived titles vanish from student search and cannot be issued', async () => {
    const admin = await as('ADMIN');
    const lib = await as('LIBRARIAN');
    const s = await as('STUDENT');
    const genre = (await admin.client.get('/api/admin/catalogue/genres')).json.genres[0];
    const title = `ZZT Admin Title ${Date.now().toString(36)}`;
    const body = { title, authorName: 'ZZ Test Author', genreId: genre.id, description: 'A title created through the admin API.', publicationYear: 2024, pageCount: 321, publisher: 'Test Press', coverUrl: 'https://example.com/cover.jpg' };

    assert.equal((await lib.client.post('/api/admin/catalogue/books', body)).status, 403);
    assert.equal((await admin.client.post('/api/admin/catalogue/books', { ...body, description: '' })).status, 400);
    assert.equal((await admin.client.post('/api/admin/catalogue/books', { ...body, coverUrl: 'javascript:alert(1)' })).status, 400);
    const created = await admin.client.post('/api/admin/catalogue/books', body);
    assert.equal(created.status, 201);
    const bookId = created.json.id;
    const dup = await admin.client.post('/api/admin/catalogue/books', body);
    assert.equal(dup.status, 409);

    const book = (await admin.client.get(`/api/admin/catalogue/books/${bookId}`)).json.book;
    assert.match(book.prefix, /^ZZT/);
    assert.equal(book.isbnIsDemo, true);
    assert.equal(book.copies, 0);

    assert.equal((await admin.client.patch(`/api/admin/catalogue/books/${bookId}`, { prefix: 'HACK' })).status, 400);
    const upd = await admin.client.patch(`/api/admin/catalogue/books/${bookId}`, { description: 'Updated description.', pageCount: 400, coverUrl: '' });
    assert.deepEqual(upd.json.changed.sort(), ['coverUrl', 'description', 'pageCount']);
    assert.equal((await admin.client.get(`/api/admin/catalogue/books/${bookId}`)).json.book.coverUrl, null);

    // a librarian adds a copy; the student can find and issue it
    const copy = await lib.client.post('/api/staff/inventory/copies', { bookId });
    assert.equal(copy.status, 201);
    assert.match(copy.json.copyCode, /^ZZT.*001$/);
    assert.ok((await s.client.get(`/api/catalogue/books?q=${encodeURIComponent(title)}`)).json.items.length === 1);

    assert.equal((await admin.client.post(`/api/admin/catalogue/books/${bookId}/archive`, { archived: true, reason: '' })).status, 400);
    assert.equal((await admin.client.post(`/api/admin/catalogue/books/${bookId}/archive`, { archived: true, reason: 'zz_test withdrawn from syllabus' })).status, 200);
    assert.equal((await admin.client.post(`/api/admin/catalogue/books/${bookId}/archive`, { archived: true, reason: 'zz_test again' })).status, 409);
    assert.equal((await s.client.get(`/api/catalogue/books?q=${encodeURIComponent(title)}`)).json.items.length, 0);
    assert.equal((await s.client.post('/api/issues', { bookId })).status, 409);
    assert.equal((await lib.client.post('/api/staff/inventory/copies', { bookId })).status, 409);
    assert.equal((await admin.client.get('/api/admin/catalogue/books?state=archived&q=ZZT Admin')).json.books.length >= 1, true);

    assert.equal((await admin.client.post(`/api/admin/catalogue/books/${bookId}/archive`, { archived: false, reason: 'zz_test back on syllabus' })).status, 200);
    assert.equal((await s.client.post('/api/issues', { bookId })).status, 201);

    const { rows } = await query(`SELECT action FROM audit_logs WHERE target_type = 'BOOK' AND target_id = $1 ORDER BY id`, [String(bookId)]);
    assert.deepEqual(rows.map((r) => r.action), ['BOOK_CREATED', 'BOOK_UPDATED', 'BOOK_ARCHIVED', 'BOOK_RESTORED']);
  });

  test('genres and authors can be created and renamed but never duplicated', async () => {
    const admin = await as('ADMIN');
    const name = `ZZ Test Genre ${Date.now().toString(36)}`;
    const g = await admin.client.post('/api/admin/catalogue/genres', { name });
    assert.equal(g.status, 201);
    assert.equal((await admin.client.post('/api/admin/catalogue/genres', { name })).status, 409);
    const renamed = await admin.client.patch(`/api/admin/catalogue/genres/${g.json.genre.id}`, { name: `${name} II` });
    assert.equal(renamed.status, 200);
    assert.equal((await admin.client.patch('/api/admin/catalogue/genres/32000', { name: 'ZZ Test Nope' })).status, 404);
    const a = await admin.client.post('/api/admin/catalogue/authors', { name: `ZZ Test Author ${Date.now().toString(36)}` });
    assert.equal(a.status, 201);
    assert.equal((await admin.client.get('/api/admin/catalogue/authors?q=ZZ Test')).json.authors.length >= 1, true);
  });
});

describe('admin: settings, reports and dashboard', () => {
  test('only defined settings can be changed, within range, and each change is audited', async () => {
    const admin = await as('ADMIN');
    const lib = await as('LIBRARIAN');
    const before = await rate();
    assert.equal((await lib.client.patch('/api/admin/settings', { changes: { fine_per_day_inr: 3 }, reason: 'zz_test nope' })).status, 403);
    assert.equal((await admin.client.patch('/api/admin/settings', { changes: { library_timezone: 'UTC' }, reason: 'zz_test tz' })).status, 400);
    assert.equal((await admin.client.patch('/api/admin/settings', { changes: { made_up_setting: 1 }, reason: 'zz_test x' })).status, 400);
    assert.equal((await admin.client.patch('/api/admin/settings', { changes: { fine_per_day_inr: -1 }, reason: 'zz_test x' })).status, 400);
    assert.equal((await admin.client.patch('/api/admin/settings', { changes: { max_active_issues: 2.5 }, reason: 'zz_test x' })).status, 400);
    assert.equal((await admin.client.patch('/api/admin/settings', { changes: { fine_per_day_inr: 5 }, reason: '' })).status, 400);
    try {
      const ok = await admin.client.patch('/api/admin/settings', { changes: { fine_per_day_inr: 5 }, reason: 'zz_test raise rate' });
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.json.changed, ['fine_per_day_inr']);
      assert.equal(await rate(), 5);
      const { rows } = await query(`SELECT details FROM audit_logs WHERE action = 'SETTING_CHANGED' AND target_id = 'fine_per_day_inr' ORDER BY id DESC LIMIT 1`);
      assert.equal(rows[0].details.from, before);
      assert.equal(rows[0].details.to, 5);
      // the new rate is used by the real fine rules
      const s = await as('STUDENT');
      const book = await createTestBook({ copies: 'A' });
      await giveIssue(s.user.id, book, book.copies[0], { dueInDays: -2 });
      assert.equal((await lib.client.get(`/api/staff/circulation/issues?q=${s.data.username}`)).json.issues[0].accruedFine, 10);
    } finally {
      await admin.client.patch('/api/admin/settings', { changes: { fine_per_day_inr: before }, reason: 'zz_test restore' });
    }
    assert.equal(await rate(), before);
    const settings = (await admin.client.get('/api/admin/settings')).json;
    assert.ok(settings.editable.every((s) => s.purpose.length > 10));
  });

  test('admin dashboard and reports are computed from real data', async () => {
    const admin = await as('ADMIN');
    const dash = (await admin.client.get('/api/staff/admin/dashboard')).json;
    const { rows } = await query(`SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM issues WHERE status = 'ACTIVE') AS loans,
      (SELECT count(*)::int FROM book_copies) AS copies, (SELECT count(*)::int FROM books) AS titles`);
    assert.equal(dash.users.total, rows[0].users);
    assert.equal(dash.circulation.activeLoans, rows[0].loans);
    assert.equal(dash.inventory.totalCopies, rows[0].copies);
    assert.equal(dash.catalogue.total, rows[0].titles);
    assert.ok(dash.users.students.total + dash.users.librarians.total + dash.users.admins.total === rows[0].users);
    const rep = (await admin.client.get('/api/admin/reports')).json;
    assert.ok(Array.isArray(rep.daily) && Array.isArray(rep.topTitles) && Array.isArray(rep.inventoryByGenre));
    assert.equal(rep.inventoryByGenre.reduce((n, g) => n + g.total, 0), rows[0].copies);
    assert.equal(rep.overdue.overdueLoans, dash.overdue.overdueLoans);
  });

  test('reservation queues are readable by staff (empty until reservations ship)', async () => {
    const lib = await as('LIBRARIAN');
    const res = await lib.client.get('/api/staff/circulation/reservations');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json.queues));
    assert.equal((await lib.client.get('/api/staff/circulation/events?pageSize=5')).status, 200);
  });
});

describe('student regression and data isolation', () => {
  test('a student still issues, renews and returns; their data is private from other students', async () => {
    const s1 = await as('STUDENT');
    const s2 = await as('STUDENT');
    const book = await createTestBook({ copies: 'AA' });
    const issued = await s1.client.post('/api/issues', { bookId: book.id });
    assert.equal(issued.status, 201);
    const id = issued.json.issue.id;
    assert.equal((await s2.client.post(`/api/issues/${id}/return`)).status, 404);
    assert.equal((await s1.client.post(`/api/issues/${id}/renew`)).status, 200);
    assert.equal((await s1.client.post(`/api/issues/${id}/return`)).status, 200);
    assert.equal((await s2.client.get('/api/issues/mine')).json.active.length, 0);
    assert.equal((await s1.client.get('/api/staff/circulation/issues')).status, 403);
  });
});
