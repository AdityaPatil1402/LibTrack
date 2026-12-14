import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';
import { recordAudit } from './auditService.js';
import { revokeAllSessionsForUser } from './sessionService.js';
import { getCirculationConfig } from './configService.js';
import { getFinalizedFineTotal } from './fineService.js';

/** Roles an administrator may assign from the UI/API. ADMIN is deliberately absent: it cannot be granted here. */
export const ASSIGNABLE_ROLES = ['STUDENT', 'LIBRARIAN'];

const toUser = (r) => ({
  id: r.id, fullName: r.full_name, username: r.username, email: r.email, phone: r.phone, role: r.role, isActive: r.is_active,
  createdAt: r.created_at, lastLoginAt: r.last_login_at, activeLoans: r.active_loans ?? 0,
});
const USER_COLS = `u.id, u.full_name, u.username, u.email, u.phone, u.is_active, u.created_at, u.last_login_at, r.name AS role,
  (SELECT count(*)::int FROM issues i WHERE i.user_id = u.id AND i.status = 'ACTIVE') AS active_loans`;

export async function listUsers({ q, role, active, page, pageSize }) {
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where.push(`(u.full_name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (role) { params.push(role); where.push(`r.name = $${params.length}`); }
  if (active !== undefined) { params.push(active); where.push(`u.is_active = $${params.length}`); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM users u JOIN roles r ON r.id = u.role_id ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT ${USER_COLS} FROM users u JOIN roles r ON r.id = u.role_id ${clause}
      ORDER BY lower(u.full_name), u.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { users: rows.map(toUser), ...pageInfo(count[0].n, page, pageSize) };
}

export async function getUserDetail(userId) {
  const { rows } = await query(`SELECT ${USER_COLS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [userId]);
  if (!rows[0]) throw new HttpError(404, 'That user could not be found.', { code: 'USER_NOT_FOUND' });
  const config = await getCirculationConfig();
  const [overdue, sessions, events, audit, fines] = await Promise.all([
    query(`SELECT count(*)::int AS n FROM issues WHERE user_id = $1 AND status = 'ACTIVE' AND due_date < (now() AT TIME ZONE $2)::date`, [userId, config.timezone]),
    query(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [userId]),
    query(
      `SELECT e.id, e.event_type, e.occurred_at, e.reason, b.title, c.copy_code
         FROM transaction_events e LEFT JOIN books b ON b.id = e.book_id LEFT JOIN book_copies c ON c.id = e.copy_id
        WHERE e.user_id = $1 ORDER BY e.occurred_at DESC, e.id DESC LIMIT 15`, [userId]),
    query(
      `SELECT l.id, l.occurred_at, l.category, l.action, l.details, actor.full_name AS actor_name
         FROM audit_logs l LEFT JOIN users actor ON actor.id = l.actor_user_id
        WHERE l.actor_user_id = $1 OR (l.target_type = 'USER' AND l.target_id = $1::text)
        ORDER BY l.occurred_at DESC, l.id DESC LIMIT 15`, [userId]),
    getFinalizedFineTotal({ query }, userId),
  ]);
  return {
    user: toUser(rows[0]),
    stats: { overdueLoans: overdue.rows[0].n, activeSessions: sessions.rows[0].n, finesOwed: fines },
    recentEvents: events.rows.map((e) => ({ id: e.id, type: e.event_type, occurredAt: e.occurred_at, reason: e.reason, bookTitle: e.title, copyCode: e.copy_code })),
    recentAudit: audit.rows.map((a) => ({ id: a.id, occurredAt: a.occurred_at, category: a.category, action: a.action, details: a.details, actorName: a.actor_name })),
  };
}

/** Locks every active admin row (in id order) so two admins cannot each remove "the other" at the same moment. */
async function activeAdminIds(client) {
  const { rows } = await client.query(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'ADMIN' AND u.is_active ORDER BY u.id FOR UPDATE OF u`);
  return rows.map((r) => r.id);
}

async function lockTarget(client, targetId, actor) {
  if (targetId === actor.id) {
    throw new HttpError(403, 'You cannot change your own role or account status.', { code: 'SELF_CHANGE_FORBIDDEN' });
  }
  const { rows } = await client.query(
    `SELECT u.id, u.is_active, u.username, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 FOR UPDATE OF u`, [targetId]);
  if (!rows[0]) throw new HttpError(404, 'That user could not be found.', { code: 'USER_NOT_FOUND' });
  return rows[0];
}

export async function setUserActive(targetId, isActive, reason, actor, ip) {
  return withTransaction(async (client) => {
    const admins = await activeAdminIds(client); // locks first, then re-reads the target under the same locks
    const target = await lockTarget(client, targetId, actor);
    if (target.is_active === isActive) {
      throw new HttpError(409, isActive ? 'This account is already active.' : 'This account is already deactivated.', { code: 'NO_CHANGE' });
    }
    if (!isActive && target.role === 'ADMIN' && admins.filter((id) => id !== target.id).length === 0) {
      throw new HttpError(409, 'This is the last active administrator and cannot be deactivated.', { code: 'LAST_ADMIN' });
    }
    await client.query('UPDATE users SET is_active = $2 WHERE id = $1', [targetId, isActive]);
    const revoked = isActive ? 0 : await revokeAllSessionsForUser(targetId, 'ACCOUNT_DEACTIVATED', (t, p) => client.query(t, p));
    await recordAudit({
      category: 'USER_ADMIN', action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', actorUserId: actor.id,
      targetType: 'USER', targetId, details: { username: target.username, role: target.role, reason, sessionsRevoked: revoked }, ip,
    }, (t, p) => client.query(t, p));
    return { userId: targetId, isActive };
  });
}

export async function setUserRole(targetId, newRole, reason, actor, ip) {
  return withTransaction(async (client) => {
    await activeAdminIds(client);
    const target = await lockTarget(client, targetId, actor);
    if (target.role === 'ADMIN') {
      throw new HttpError(403, 'Administrator accounts cannot be changed from here.', { code: 'ADMIN_PROTECTED' });
    }
    if (target.role === newRole) throw new HttpError(409, `This user is already a ${newRole.toLowerCase()}.`, { code: 'NO_CHANGE' });
    if (newRole === 'LIBRARIAN') {
      // Staff never borrow, so a member cannot be promoted while they still hold books or a place in a queue.
      const { rows } = await client.query(
        `SELECT (SELECT count(*)::int FROM issues WHERE user_id = $1 AND status = 'ACTIVE') AS loans,
                (SELECT count(*)::int FROM reservations WHERE user_id = $1 AND status IN ('WAITING', 'READY_FOR_COLLECTION')) AS reservations`, [targetId]);
      if (rows[0].loans > 0 || rows[0].reservations > 0) {
        throw new HttpError(409, 'This member still has active loans or reservations. They must be returned or closed before the account can become a librarian.', { code: 'HAS_ACTIVE_CIRCULATION' });
      }
    }
    await client.query('UPDATE users SET role_id = (SELECT id FROM roles WHERE name = $2) WHERE id = $1', [targetId, newRole]);
    // Sign the user out everywhere so their next session starts with the new role's screens.
    const revoked = await revokeAllSessionsForUser(targetId, 'ROLE_CHANGED', (t, p) => client.query(t, p));
    await recordAudit({
      category: 'USER_ADMIN', action: 'ROLE_CHANGED', actorUserId: actor.id, targetType: 'USER', targetId,
      details: { username: target.username, from: target.role, to: newRole, reason, sessionsRevoked: revoked }, ip,
    }, (t, p) => client.query(t, p));
    return { userId: targetId, role: newRole };
  });
}
