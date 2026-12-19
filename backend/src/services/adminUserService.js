import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';
import { recordAudit } from './auditService.js';
import { listAuditLogs } from './systemService.js';
import { activeSessions,revokeAllSessionsForUser } from './sessionService.js';
import { getCirculationConfig } from './configService.js';
import { getFinalizedFineTotal } from './fineService.js';

/** Roles an administrator may assign from the UI/API. ADMIN is deliberately absent: it cannot be granted here. */
export const ASSIGNABLE_ROLES = ['STUDENT', 'LIBRARIAN'];

const toUser = (r) => ({
  id: r.id, fullName: r.full_name, username: r.username, email: r.email, phone: r.phone, role: r.role, 
  activeLoans: r.active_loans ?? 0,
});
const USER_COLS = `u.user_id AS id, u.name AS full_name, u.username, u.email, u.phone, upper(r.role_name) AS role,
  (SELECT count(*)::int FROM "LibTrack".open_loans i WHERE i.user_id = u.user_id) AS active_loans`;

export async function listUsers({ q, role, active, page, pageSize }) {
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where.push(`(u.name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.user_id ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (role) { params.push(role); where.push(`upper(r.role_name) = $${params.length}`); }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r ON r.role_id = u.role_id ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT ${USER_COLS} FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r ON r.role_id = u.role_id ${clause}
      ORDER BY lower(u.name), u.user_id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { users: rows.map(toUser), ...pageInfo(count[0].n, page, pageSize) };
}

export async function getUserDetail(userId) {
  const { rows } = await query(`SELECT ${USER_COLS} FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r ON r.role_id = u.role_id WHERE u.user_id = $1`, [userId]);
  if (!rows[0]) throw new HttpError(404, 'That user could not be found.', { code: 'USER_NOT_FOUND' });
  const config = await getCirculationConfig();
  const [overdue, sessions, events, audit, fines] = await Promise.all([
    query(`SELECT count(*)::int AS n FROM "LibTrack".open_loans WHERE user_id = $1 AND current_due_date < (now() AT TIME ZONE $2)::date`, [userId, config.timezone]),
    activeSessions(userId),
    query(
      `SELECT e.transaction_id AS id, upper(e.transaction_type) AS event_type,
         coalesce(e.return_date,e.borrow_date) AS occurred_at, NULL AS reason, b.title, c.inventory_id AS copy_code
         FROM "LibTrack".libtrack_transaction e JOIN "LibTrack".inventory c USING(inventory_id) JOIN "LibTrack".book b USING(book_id)
        WHERE e.user_id = $1 ORDER BY occurred_at DESC NULLS LAST, e.transaction_id DESC LIMIT 15`, [userId]),
    listAuditLogs({userId,pageSize:15}),
    getFinalizedFineTotal({ query }, userId),
  ]);
  return {
    user: toUser(rows[0]),
    stats: { overdueLoans: overdue.rows[0].n, activeSessions: sessions, finesOwed: fines },
    recentEvents: events.rows.map((e) => ({ id: e.id, type: e.event_type, occurredAt: e.occurred_at, reason: e.reason, bookTitle: e.title, copyCode: e.copy_code })),
    recentAudit:audit.entries,
  };
}

async function lockTarget(client, targetId, actor) {
  if (targetId === actor.id) {
    throw new HttpError(403, 'You cannot change your own role or account status.', { code: 'SELF_CHANGE_FORBIDDEN' });
  }
  const { rows } = await client.query(
    `SELECT u.user_id AS id, u.username, upper(r.role_name) AS role FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r ON r.role_id = u.role_id WHERE u.user_id = $1 FOR UPDATE OF u`, [targetId]);
  if (!rows[0]) throw new HttpError(404, 'That user could not be found.', { code: 'USER_NOT_FOUND' });
  return rows[0];
}

export async function setUserRole(targetId, newRole, reason, actor, ip) {
  return withTransaction(async (client) => {

    const target = await lockTarget(client, targetId, actor);
    if (target.role === 'ADMIN') {
      throw new HttpError(403, 'Administrator accounts cannot be changed from here.', { code: 'ADMIN_PROTECTED' });
    }
    if (target.role === newRole) throw new HttpError(409, `This user is already a ${newRole.toLowerCase()}.`, { code: 'NO_CHANGE' });
    if (newRole === 'LIBRARIAN') {
      // Staff never borrow, so a member cannot be promoted while they still hold books or a place in a queue.
      const { rows } = await client.query(
        `SELECT (SELECT count(*)::int FROM "LibTrack".open_loans WHERE user_id = $1) AS loans,
                (SELECT count(*)::int FROM "LibTrack".libtrack_request WHERE user_id = $1 AND status IN ('Pending', 'Approved')) AS reservations`, [targetId]);
      if (rows[0].loans > 0 || rows[0].reservations > 0) {
        throw new HttpError(409, 'This member still has active loans or reservations. They must be returned or closed before the account can become a librarian.', { code: 'HAS_ACTIVE_CIRCULATION' });
      }
    }
    await client.query('UPDATE "LibTrack".libtrack_user SET role_id = (SELECT role_id FROM "LibTrack".role WHERE upper(role_name) = $2) WHERE user_id = $1', [targetId, newRole]);
    // Sign the user out everywhere so their next session starts with the new role's screens.
    const revoked = await revokeAllSessionsForUser(targetId, 'ROLE_CHANGED', (t, p) => client.query(t, p));
    await recordAudit({
      category: 'USER_ADMIN', action: 'ROLE_CHANGED', actorUserId: actor.id, targetType: 'USER', targetId,
      details: { username: target.username, from: target.role, to: newRole, reason, sessionsRevoked: revoked }, ip,
    }, (t, p) => client.query(t, p));
    return { userId: targetId, role: newRole };
  });
}
