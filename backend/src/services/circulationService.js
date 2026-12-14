import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';
import { getCirculationConfig } from './configService.js';
import { calculateFine } from './fineService.js';
import { markIssueLost } from './returnRenewalService.js';

/**
 * Staff view of circulation. Everything here is read-only except marking a loan lost (delegates to the one
 * existing implementation) and fine adjustments (append-only rows plus an immutable FINE_ADJUSTED event).
 * Staff see member name and username, never email, phone or password data.
 */

const ISSUE_FROM = `
  FROM issues i
  JOIN users u ON u.id = i.user_id
  JOIN books b ON b.id = i.book_id
  JOIN authors a ON a.id = b.author_id
  JOIN book_copies c ON c.id = i.copy_id
  LEFT JOIN fines f ON f.issue_id = i.id
  LEFT JOIN LATERAL (SELECT coalesce(sum(amount_delta_inr), 0) AS delta FROM fine_adjustments WHERE fine_id = f.id) adj ON TRUE`;

const toIssue = (r, rate) => {
  const overdue = r.status === 'ACTIVE' && r.days_until_due < 0;
  const accrued = overdue ? calculateFine(r.days_until_due, rate) : { overdueDays: 0, amount: 0 };
  return {
    id: r.id, status: r.status, issuedAt: r.issued_at, dueDate: r.due_date, renewed: r.renewal_count > 0,
    returnedAt: r.returned_at, lostAt: r.lost_at, copyCode: r.copy_code,
    member: { id: r.user_id, fullName: r.full_name, username: r.username },
    book: { id: r.book_id, title: r.title, author: r.author },
    isOverdue: overdue, overdueDays: accrued.overdueDays, accruedFine: accrued.amount,
    fine: r.fine_id ? { id: r.fine_id, overdueDays: r.fine_days, amount: Number(r.fine_amount), net: Number(r.fine_amount) + Number(r.fine_adjust) } : null,
  };
};
const ISSUE_COLS = `i.id, i.status, i.issued_at, i.due_date, i.renewal_count, i.returned_at, i.lost_at, i.user_id, i.book_id,
  u.full_name, u.username, b.title, a.name AS author, c.copy_code,
  (i.due_date - (now() AT TIME ZONE $1)::date) AS days_until_due,
  f.id AS fine_id, f.overdue_days AS fine_days, f.amount_inr AS fine_amount, adj.delta AS fine_adjust`;

export async function searchIssues({ q, status, overdue, page, pageSize }) {
  const config = await getCirculationConfig();
  const params = [config.timezone];
  const where = ['$1::text IS NOT NULL']; // keeps the timezone parameter referenced in the count query too
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    const n = params.length;
    where.push(`(u.full_name ILIKE $${n} OR u.username ILIKE $${n} OR b.title ILIKE $${n} OR c.copy_code ILIKE $${n})`);
  }
  if (status) { params.push(status); where.push(`i.status = $${params.length}`); }
  if (overdue) where.push(`i.status = 'ACTIVE' AND i.due_date < (now() AT TIME ZONE $1)::date`);
  const clause = `WHERE ${where.join(' AND ')}`;
  const { rows: count } = await query(`SELECT count(*)::int AS n ${ISSUE_FROM} ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT ${ISSUE_COLS} ${ISSUE_FROM} ${clause}
      ORDER BY (i.status = 'ACTIVE') DESC, i.due_date, i.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { issues: rows.map((r) => toIssue(r, config.finePerDayInr)), ...pageInfo(count[0].n, page, pageSize), timezone: config.timezone };
}

export async function getIssueDetail(issueId) {
  const config = await getCirculationConfig();
  const { rows } = await query(`SELECT ${ISSUE_COLS} ${ISSUE_FROM} WHERE i.id = $2`, [config.timezone, issueId]);
  if (!rows[0]) throw new HttpError(404, 'That loan could not be found.', { code: 'ISSUE_NOT_FOUND' });
  const { rows: events } = await query(
    `SELECT e.id, e.event_type, e.occurred_at, e.previous_state, e.new_state, e.reason, actor.full_name AS actor_name
       FROM transaction_events e LEFT JOIN users actor ON actor.id = e.actor_user_id
      WHERE e.issue_id = $1 ORDER BY e.occurred_at, e.id`, [issueId]);
  const issue = toIssue(rows[0], config.finePerDayInr);
  let adjustments = [];
  if (issue.fine) {
    const { rows: adj } = await query(
      `SELECT a.id, a.amount_delta_inr, a.reason, a.created_at, a.corrects_adjustment_id, u.full_name AS by_name
         FROM fine_adjustments a LEFT JOIN users u ON u.id = a.adjusted_by_user_id WHERE a.fine_id = $1 ORDER BY a.id`, [issue.fine.id]);
    adjustments = adj.map((a) => ({ id: a.id, amount: Number(a.amount_delta_inr), reason: a.reason, createdAt: a.created_at, correctsId: a.corrects_adjustment_id, byName: a.by_name }));
  }
  return {
    issue, adjustments, timezone: config.timezone,
    events: events.map((e) => ({ id: e.id, type: e.event_type, occurredAt: e.occurred_at, previous: e.previous_state, next: e.new_state, reason: e.reason, actorName: e.actor_name })),
  };
}

export async function markLoanLost(issueId, reason, actorUserId) {
  const result = await markIssueLost(issueId, actorUserId, reason);
  return result;
}

/** Finalised fines with their append-only adjustments (net amount is what the member owes). */
export async function listFines({ q, page, pageSize }) {
  const params = [];
  let clause = `WHERE f.status = 'FINALIZED'`;
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    clause += ` AND (u.full_name ILIKE $1 OR u.username ILIKE $1 OR b.title ILIKE $1)`;
  }
  const base = `FROM fines f JOIN users u ON u.id = f.user_id JOIN issues i ON i.id = f.issue_id JOIN books b ON b.id = i.book_id
    LEFT JOIN LATERAL (SELECT coalesce(sum(amount_delta_inr), 0) AS delta, count(*)::int AS n FROM fine_adjustments WHERE fine_id = f.id) adj ON TRUE ${clause}`;
  const { rows: count } = await query(`SELECT count(*)::int AS n ${base}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT f.id, f.issue_id, f.overdue_days, f.amount_inr, f.finalized_at, adj.delta, adj.n AS adjustments,
            u.full_name, u.username, b.title ${base} ORDER BY f.finalized_at DESC, f.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return {
    fines: rows.map((r) => ({
      id: r.id, issueId: r.issue_id, overdueDays: r.overdue_days, amount: Number(r.amount_inr), net: Number(r.amount_inr) + Number(r.delta),
      adjustments: r.adjustments, finalizedAt: r.finalized_at, member: { fullName: r.full_name, username: r.username }, bookTitle: r.title,
    })),
    ...pageInfo(count[0].n, page, pageSize),
  };
}

async function recordAdjustment(client, fine, { amountDelta, reason, correctsAdjustmentId = null, correctsEventId = null }, actorUserId) {
  const { rows: sum } = await client.query('SELECT coalesce(sum(amount_delta_inr), 0) AS d FROM fine_adjustments WHERE fine_id = $1', [fine.id]);
  const before = Number(fine.amount_inr) + Number(sum[0].d);
  const after = Math.round((before + amountDelta) * 100) / 100;
  if (after < 0) {
    throw new HttpError(409, `This would make the fine negative (current fine ₹${before}). The most you can reduce it by is ₹${before}.`, { code: 'FINE_NEGATIVE', fieldErrors: { amountDelta: 'This reduces the fine below ₹0.' } });
  }
  const { rows } = await client.query(
    `INSERT INTO fine_adjustments (fine_id, amount_delta_inr, reason, adjusted_by_user_id, corrects_adjustment_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`, [fine.id, amountDelta, reason, actorUserId, correctsAdjustmentId]);
  const { rows: issue } = await client.query('SELECT book_id, copy_id FROM issues WHERE id = $1', [fine.issue_id]);
  await client.query(
    `INSERT INTO transaction_events (event_type, user_id, actor_user_id, book_id, copy_id, issue_id, previous_state, new_state, reason, corrects_event_id)
     VALUES ('FINE_ADJUSTED', $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
    [fine.user_id, actorUserId, issue[0].book_id, issue[0].copy_id, fine.issue_id,
     JSON.stringify({ fineInr: before }), JSON.stringify({ fineInr: after, deltaInr: amountDelta, adjustmentId: rows[0].id }), reason, correctsEventId]);
  return { adjustmentId: rows[0].id, fineBefore: before, fineAfter: after };
}

async function lockFine(client, fineId) {
  const { rows } = await client.query(`SELECT id, issue_id, user_id, amount_inr, status FROM fines WHERE id = $1 FOR UPDATE`, [fineId]);
  if (!rows[0]) throw new HttpError(404, 'That fine could not be found.', { code: 'FINE_NOT_FOUND' });
  if (rows[0].status !== 'FINALIZED') throw new HttpError(409, 'Only a finalised fine can be adjusted.', { code: 'FINE_NOT_FINAL' });
  return rows[0];
}

export const adjustFine = (fineId, { amountDelta, reason }, actorUserId) =>
  withTransaction(async (client) => recordAdjustment(client, await lockFine(client, fineId), { amountDelta, reason }, actorUserId));

/** A correction is a NEW adjustment that reverses an earlier one and points back at it (the original is never edited). */
export const reverseAdjustment = (fineId, adjustmentId, reason, actorUserId) =>
  withTransaction(async (client) => {
    const fine = await lockFine(client, fineId);
    const { rows } = await client.query('SELECT id, amount_delta_inr, corrects_adjustment_id FROM fine_adjustments WHERE id = $1 AND fine_id = $2', [adjustmentId, fineId]);
    if (!rows[0]) throw new HttpError(404, 'That adjustment could not be found.', { code: 'ADJUSTMENT_NOT_FOUND' });
    if (rows[0].corrects_adjustment_id) throw new HttpError(409, 'A correction cannot itself be reversed; record a new adjustment instead.', { code: 'ALREADY_CORRECTION' });
    const { rowCount } = await client.query('SELECT 1 FROM fine_adjustments WHERE corrects_adjustment_id = $1', [adjustmentId]);
    if (rowCount > 0) throw new HttpError(409, 'This adjustment has already been reversed.', { code: 'ALREADY_REVERSED' });
    const { rows: orig } = await client.query(
      `SELECT id FROM transaction_events WHERE event_type = 'FINE_ADJUSTED' AND issue_id = $1 AND (new_state->>'adjustmentId')::bigint = $2`, [fine.issue_id, adjustmentId]);
    return recordAdjustment(client, fine, { amountDelta: -Number(rows[0].amount_delta_inr), reason, correctsAdjustmentId: adjustmentId, correctsEventId: orig[0]?.id ?? null }, actorUserId);
  });

/** Read-only reservation queues, strictly in first-come-first-served order. */
export async function listReservationQueues() {
  const { rows } = await query(
    `SELECT r.id, r.book_id, r.status, r.created_at, u.full_name, u.username, b.title, a.name AS author,
            row_number() OVER (PARTITION BY r.book_id ORDER BY r.created_at, r.id) AS position
       FROM reservations r JOIN users u ON u.id = r.user_id JOIN books b ON b.id = r.book_id JOIN authors a ON a.id = b.author_id
      WHERE r.status IN ('WAITING', 'READY_FOR_COLLECTION')
      ORDER BY lower(b.title), r.created_at, r.id`
  );
  const byBook = new Map();
  for (const r of rows) {
    if (!byBook.has(r.book_id)) byBook.set(r.book_id, { book: { id: r.book_id, title: r.title, author: r.author }, entries: [] });
    byBook.get(r.book_id).entries.push({ id: r.id, position: Number(r.position), status: r.status, createdAt: r.created_at, member: { fullName: r.full_name, username: r.username } });
  }
  return { queues: [...byBook.values()], totalOpen: rows.length };
}

/** Immutable event feed for staff (optionally filtered). */
export async function listEvents({ q, type, page, pageSize }) {
  const params = [];
  const where = [];
  if (type) { params.push(type); where.push(`e.event_type = $${params.length}`); }
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    const n = params.length;
    where.push(`(b.title ILIKE $${n} OR c.copy_code ILIKE $${n} OR m.full_name ILIKE $${n} OR m.username ILIKE $${n})`);
  }
  const base = `FROM transaction_events e LEFT JOIN books b ON b.id = e.book_id LEFT JOIN book_copies c ON c.id = e.copy_id
    LEFT JOIN users m ON m.id = e.user_id LEFT JOIN users act ON act.id = e.actor_user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const { rows: count } = await query(`SELECT count(*)::int AS n ${base}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT e.id, e.event_type, e.occurred_at, e.reason, e.previous_state, e.new_state, e.issue_id, b.title, c.copy_code,
            m.full_name AS member_name, m.username AS member_username, act.full_name AS actor_name
       ${base} ORDER BY e.occurred_at DESC, e.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return {
    events: rows.map((r) => ({ id: r.id, type: r.event_type, occurredAt: r.occurred_at, reason: r.reason, previous: r.previous_state, next: r.new_state,
      issueId: r.issue_id, bookTitle: r.title, copyCode: r.copy_code, memberName: r.member_name, memberUsername: r.member_username, actorName: r.actor_name })),
    ...pageInfo(count[0].n, page, pageSize),
  };
}
