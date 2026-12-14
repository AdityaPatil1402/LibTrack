import { query } from '../db/pool.js';
import { getCirculationConfig } from './configService.js';
import { getInventorySummary } from './inventoryService.js';

/** Overdue loans right now. "Today" is the calendar day in the library timezone. */
export async function getOverdueSummary(config) {
  const { rows } = await query(
    `WITH t AS (SELECT (now() AT TIME ZONE $1)::date AS d)
     SELECT count(*)::int AS loans, count(DISTINCT i.user_id)::int AS members,
            coalesce(sum((SELECT d FROM t) - i.due_date), 0)::int AS total_days,
            coalesce(max((SELECT d FROM t) - i.due_date), 0)::int AS longest_days
       FROM issues i WHERE i.status = 'ACTIVE' AND i.due_date < (SELECT d FROM t)`, [config.timezone]);
  const r = rows[0];
  return { overdueLoans: r.loans, membersWithOverdue: r.members, longestOverdueDays: r.longest_days, accruingFine: r.total_days * config.finePerDayInr };
}

const recentEvents = (limit) =>
  query(
    `SELECT e.id, e.event_type, e.occurred_at, e.reason, b.title, c.copy_code, m.full_name AS member_name, act.full_name AS actor_name
       FROM transaction_events e LEFT JOIN books b ON b.id = e.book_id LEFT JOIN book_copies c ON c.id = e.copy_id
       LEFT JOIN users m ON m.id = e.user_id LEFT JOIN users act ON act.id = e.actor_user_id
      ORDER BY e.occurred_at DESC, e.id DESC LIMIT $1`, [limit]);
const toEvent = (e) => ({ id: e.id, type: e.event_type, occurredAt: e.occurred_at, reason: e.reason, bookTitle: e.title, copyCode: e.copy_code, memberName: e.member_name, actorName: e.actor_name });

export async function getLibrarianDashboard() {
  const config = await getCirculationConfig();
  const [inventory, overdue, reservations, events, activeLoans] = await Promise.all([
    getInventorySummary(),
    getOverdueSummary(config),
    query(`SELECT count(*) FILTER (WHERE status = 'WAITING')::int AS waiting, count(*) FILTER (WHERE status = 'READY_FOR_COLLECTION')::int AS ready
             FROM reservations WHERE status IN ('WAITING', 'READY_FOR_COLLECTION')`),
    recentEvents(10),
    query(`SELECT count(*)::int AS n FROM issues WHERE status = 'ACTIVE'`),
  ]);
  return {
    inventory, overdue, activeLoans: activeLoans.rows[0].n,
    reservations: { waiting: reservations.rows[0].waiting, readyForCollection: reservations.rows[0].ready },
    awaitingInspection: inventory.byStatus.UNDER_INSPECTION,
    recentActivity: events.rows.map(toEvent), timezone: config.timezone,
  };
}

export async function getAdminDashboard() {
  const config = await getCirculationConfig();
  const [users, titles, inventory, overdue, circ, audit, security, events] = await Promise.all([
    query(`SELECT r.name AS role, count(*)::int AS total, count(*) FILTER (WHERE u.is_active)::int AS active
             FROM users u JOIN roles r ON r.id = u.role_id GROUP BY r.name`),
    query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE is_archived)::int AS archived FROM books`),
    getInventorySummary(),
    getOverdueSummary(config),
    query(`SELECT (SELECT count(*)::int FROM issues WHERE status = 'ACTIVE') AS active_loans,
                  count(*) FILTER (WHERE event_type = 'BOOK_ISSUED' AND occurred_at > now() - interval '7 days')::int AS issued_7d,
                  count(*) FILTER (WHERE event_type = 'BOOK_RETURNED' AND occurred_at > now() - interval '7 days')::int AS returned_7d,
                  count(*) FILTER (WHERE event_type = 'BOOK_RENEWED' AND occurred_at > now() - interval '7 days')::int AS renewed_7d
             FROM transaction_events`),
    query(`SELECT l.id, l.occurred_at, l.category, l.action, l.details, a.full_name AS actor_name
             FROM audit_logs l LEFT JOIN users a ON a.id = l.actor_user_id ORDER BY l.occurred_at DESC, l.id DESC LIMIT 8`),
    query(`SELECT count(*) FILTER (WHERE action = 'LOGIN_FAILED')::int AS failed_logins, count(*) FILTER (WHERE action = 'ACCESS_DENIED')::int AS denied
             FROM audit_logs WHERE category = 'SECURITY' AND occurred_at > now() - interval '24 hours'`),
    recentEvents(8),
  ]);
  const roleRow = (name) => users.rows.find((r) => r.role === name) ?? { total: 0, active: 0 };
  return {
    users: {
      total: users.rows.reduce((s, r) => s + r.total, 0), inactive: users.rows.reduce((s, r) => s + r.total - r.active, 0),
      students: roleRow('STUDENT'), librarians: roleRow('LIBRARIAN'), admins: roleRow('ADMIN'),
    },
    catalogue: titles.rows[0], inventory, overdue,
    circulation: { activeLoans: circ.rows[0].active_loans, issuedLast7Days: circ.rows[0].issued_7d, returnedLast7Days: circ.rows[0].returned_7d, renewedLast7Days: circ.rows[0].renewed_7d },
    security: { failedLogins24h: security.rows[0].failed_logins, accessDenied24h: security.rows[0].denied },
    recentAudit: audit.rows.map((a) => ({ id: a.id, occurredAt: a.occurred_at, category: a.category, action: a.action, details: a.details, actorName: a.actor_name })),
    recentActivity: events.rows.map(toEvent), timezone: config.timezone,
  };
}

/** Operational reports for administrators. All numbers come straight from PostgreSQL. */
export async function getReports() {
  const config = await getCirculationConfig();
  const [daily, top, overdueRows, fines, genres, overdue] = await Promise.all([
    query(
      `SELECT (e.occurred_at AT TIME ZONE $1)::date AS day,
              count(*) FILTER (WHERE event_type = 'BOOK_ISSUED')::int AS issued,
              count(*) FILTER (WHERE event_type = 'BOOK_RETURNED')::int AS returned,
              count(*) FILTER (WHERE event_type = 'BOOK_RENEWED')::int AS renewed
         FROM transaction_events e WHERE e.occurred_at > now() - interval '30 days'
          AND event_type IN ('BOOK_ISSUED', 'BOOK_RETURNED', 'BOOK_RENEWED') GROUP BY 1 ORDER BY 1`, [config.timezone]),
    query(
      `SELECT b.id, b.title, a.name AS author, count(*)::int AS issues
         FROM transaction_events e JOIN books b ON b.id = e.book_id JOIN authors a ON a.id = b.author_id
        WHERE e.event_type = 'BOOK_ISSUED' AND e.occurred_at > now() - interval '90 days'
        GROUP BY b.id, a.name ORDER BY issues DESC, lower(b.title) LIMIT 10`),
    query(
      `SELECT i.id, i.due_date, u.full_name, u.username, b.title, c.copy_code,
              ((now() AT TIME ZONE $1)::date - i.due_date)::int AS overdue_days
         FROM issues i JOIN users u ON u.id = i.user_id JOIN books b ON b.id = i.book_id JOIN book_copies c ON c.id = i.copy_id
        WHERE i.status = 'ACTIVE' AND i.due_date < (now() AT TIME ZONE $1)::date ORDER BY overdue_days DESC, i.id LIMIT 20`, [config.timezone]),
    query(
      `SELECT count(*)::int AS fines, coalesce(sum(f.amount_inr), 0) AS assessed,
              coalesce(sum((SELECT coalesce(sum(amount_delta_inr), 0) FROM fine_adjustments WHERE fine_id = f.id)), 0) AS adjusted
         FROM fines f WHERE f.status = 'FINALIZED'`),
    query(
      `SELECT g.name AS genre, count(c.id)::int AS total,
              count(c.id) FILTER (WHERE c.status = 'AVAILABLE')::int AS available,
              count(c.id) FILTER (WHERE c.status = 'ISSUED')::int AS issued,
              count(c.id) FILTER (WHERE c.status NOT IN ('AVAILABLE', 'ISSUED'))::int AS other
         FROM genres g LEFT JOIN books b ON b.genre_id = g.id LEFT JOIN book_copies c ON c.book_id = b.id GROUP BY g.id ORDER BY g.name`),
    getOverdueSummary(config),
  ]);
  const f = fines.rows[0];
  return {
    timezone: config.timezone,
    daily: daily.rows.map((r) => ({ day: r.day, issued: r.issued, returned: r.returned, renewed: r.renewed })),
    topTitles: top.rows.map((r) => ({ id: r.id, title: r.title, author: r.author, issues: r.issues })),
    overdue: { ...overdue, loans: overdueRows.rows.map((r) => ({ issueId: r.id, member: r.full_name, username: r.username, bookTitle: r.title, copyCode: r.copy_code, dueDate: r.due_date, overdueDays: r.overdue_days })) },
    fines: { finalisedFines: f.fines, assessedInr: Number(f.assessed), adjustmentsInr: Number(f.adjusted), netInr: Number(f.assessed) + Number(f.adjusted), accruingInr: overdue.accruingFine },
    inventoryByGenre: genres.rows,
  };
}
