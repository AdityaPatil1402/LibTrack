import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';

export const COPY_STATUSES = ['AVAILABLE', 'ISSUED', 'ON_HOLD', 'UNDER_INSPECTION', 'DAMAGED', 'LOST', 'WITHDRAWN'];

/**
 * Manual status changes a librarian may make. ISSUED and ON_HOLD are owned by the circulation and reservation
 * workflows and can never be set or left from here. AVAILABLE is reachable ONLY through an inspection
 * (UNDER_INSPECTION -> AVAILABLE), so no copy goes back on the shelf without being inspected.
 */
export const MANUAL_TRANSITIONS = {
  AVAILABLE: ['DAMAGED', 'LOST', 'WITHDRAWN', 'UNDER_INSPECTION'],
  UNDER_INSPECTION: ['WITHDRAWN'],
  DAMAGED: ['UNDER_INSPECTION', 'LOST', 'WITHDRAWN'],
  LOST: ['UNDER_INSPECTION', 'WITHDRAWN'],
  WITHDRAWN: ['UNDER_INSPECTION'],
};
export const INSPECTION_OUTCOMES = ['AVAILABLE', 'DAMAGED', 'LOST'];

const toCopy = (r) => ({
  id: r.id,
  copyCode: r.copy_code,
  status: r.status,
  statusChangedAt: r.status_changed_at,
  conditionNotes: r.condition_notes,
  acquiredOn: r.acquired_on,
  book: { id: r.book_id, title: r.title, author: r.author, coverUrl: r.cover_url, isArchived: r.is_archived },
  activeIssue: r.issue_id ? { id: r.issue_id, dueDate: r.due_date, memberName: r.member_name, memberUsername: r.member_username } : null,
});

const COPY_SELECT = `
  SELECT c.id, c.copy_code, c.status, c.status_changed_at, c.condition_notes, c.acquired_on,
         b.id AS book_id, b.title, b.cover_url, b.is_archived, a.name AS author,
         i.id AS issue_id, i.due_date, u.full_name AS member_name, u.username AS member_username
    FROM book_copies c
    JOIN books b ON b.id = c.book_id
    JOIN authors a ON a.id = b.author_id
    LEFT JOIN issues i ON i.copy_id = c.id AND i.status = 'ACTIVE'
    LEFT JOIN users u ON u.id = i.user_id`;

export async function getInventorySummary(db = { query }) {
  const { rows } = await db.query(`SELECT status, count(*)::int AS n FROM book_copies GROUP BY status`);
  const byStatus = Object.fromEntries(COPY_STATUSES.map((s) => [s, 0]));
  for (const r of rows) byStatus[r.status] = r.n;
  return { byStatus, totalCopies: Object.values(byStatus).reduce((a, b) => a + b, 0) };
}

export async function listTitles({ q, page, pageSize }) {
  const params = [];
  let where = 'TRUE';
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where = `(b.title ILIKE $1 OR a.name ILIKE $1 OR b.isbn ILIKE $1 OR b.copy_code_prefix ILIKE $1)`;
  }
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM books b JOIN authors a ON a.id = b.author_id WHERE ${where}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT b.id, b.title, b.isbn, b.copy_code_prefix, b.is_archived, b.cover_url, a.name AS author, g.name AS genre,
            count(c.id)::int AS total,
            count(c.id) FILTER (WHERE c.status = 'AVAILABLE')::int AS available,
            count(c.id) FILTER (WHERE c.status = 'ISSUED')::int AS issued,
            count(c.id) FILTER (WHERE c.status = 'UNDER_INSPECTION')::int AS under_inspection,
            count(c.id) FILTER (WHERE c.status IN ('DAMAGED', 'LOST', 'WITHDRAWN'))::int AS out_of_service
       FROM books b JOIN authors a ON a.id = b.author_id JOIN genres g ON g.id = b.genre_id
       LEFT JOIN book_copies c ON c.book_id = b.id
      WHERE ${where}
      GROUP BY b.id, a.name, g.name
      ORDER BY lower(b.title), b.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return {
    titles: rows.map((r) => ({
      id: r.id, title: r.title, author: r.author, genre: r.genre, isbn: r.isbn, prefix: r.copy_code_prefix,
      isArchived: r.is_archived, coverUrl: r.cover_url,
      counts: { total: r.total, available: r.available, issued: r.issued, underInspection: r.under_inspection, outOfService: r.out_of_service },
    })),
    ...pageInfo(count[0].n, page, pageSize),
  };
}

export async function listCopies({ q, status, bookId, page, pageSize }) {
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where.push(`(c.copy_code ILIKE $${params.length} OR b.title ILIKE $${params.length})`);
  }
  if (status) { params.push(status); where.push(`c.status = $${params.length}`); }
  if (bookId) { params.push(bookId); where.push(`c.book_id = $${params.length}`); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM book_copies c JOIN books b ON b.id = c.book_id ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `${COPY_SELECT} ${clause} ORDER BY c.copy_code LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { copies: rows.map(toCopy), ...pageInfo(count[0].n, page, pageSize) };
}

export async function getCopyDetail(copyId) {
  const { rows } = await query(`${COPY_SELECT} WHERE c.id = $1`, [copyId]);
  if (!rows[0]) throw new HttpError(404, 'That copy could not be found.', { code: 'COPY_NOT_FOUND' });
  const { rows: events } = await query(
    `SELECT e.id, e.event_type, e.occurred_at, e.previous_state, e.new_state, e.reason,
            actor.full_name AS actor_name, member.full_name AS member_name
       FROM transaction_events e
       LEFT JOIN users actor ON actor.id = e.actor_user_id
       LEFT JOIN users member ON member.id = e.user_id
      WHERE e.copy_id = $1 ORDER BY e.occurred_at DESC, e.id DESC LIMIT 50`,
    [copyId]
  );
  return {
    copy: toCopy(rows[0]),
    history: events.map((e) => ({
      id: e.id, type: e.event_type, occurredAt: e.occurred_at, previous: e.previous_state, next: e.new_state,
      reason: e.reason, actorName: e.actor_name, memberName: e.member_name,
    })),
  };
}

/** Returned copies waiting for a librarian, oldest first, with who returned them and any fine. */
export async function listInspectionQueue() {
  const { rows } = await query(
    `SELECT c.id, c.copy_code, c.status_changed_at, c.condition_notes, b.id AS book_id, b.title, b.cover_url, a.name AS author,
            i.id AS issue_id, i.returned_at, i.due_date, u.full_name AS member_name, u.username AS member_username,
            coalesce(f.amount_inr, 0) AS fine_inr
       FROM book_copies c
       JOIN books b ON b.id = c.book_id
       JOIN authors a ON a.id = b.author_id
       LEFT JOIN LATERAL (
         SELECT * FROM issues WHERE copy_id = c.id AND status = 'RETURNED' ORDER BY returned_at DESC LIMIT 1
       ) i ON TRUE
       LEFT JOIN users u ON u.id = i.user_id
       LEFT JOIN fines f ON f.issue_id = i.id
      WHERE c.status = 'UNDER_INSPECTION'
      ORDER BY c.status_changed_at, c.id`
  );
  return {
    items: rows.map((r) => ({
      copyId: r.id, copyCode: r.copy_code, waitingSince: r.status_changed_at, conditionNotes: r.condition_notes,
      book: { id: r.book_id, title: r.title, author: r.author, coverUrl: r.cover_url },
      lastLoan: r.issue_id ? { issueId: r.issue_id, returnedAt: r.returned_at, dueDate: r.due_date, memberName: r.member_name, memberUsername: r.member_username, fineInr: Number(r.fine_inr) } : null,
    })),
  };
}

const insertEvent = (client, e) =>
  client.query(
    `INSERT INTO transaction_events (event_type, user_id, actor_user_id, book_id, copy_id, issue_id, previous_state, new_state, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
    [e.type, e.userId ?? null, e.actorUserId, e.bookId, e.copyId, e.issueId ?? null, JSON.stringify(e.previous ?? null), JSON.stringify(e.next ?? null), e.reason ?? null]
  );

async function lockCopy(client, copyId) {
  const { rows } = await client.query(
    `SELECT c.id, c.book_id, c.copy_code, c.status, c.condition_notes, b.title
       FROM book_copies c JOIN books b ON b.id = c.book_id WHERE c.id = $1 FOR UPDATE OF c`,
    [copyId]
  );
  if (!rows[0]) throw new HttpError(404, 'That copy could not be found.', { code: 'COPY_NOT_FOUND' });
  return rows[0];
}

/** Adds a physical copy. The copy ID is generated from the title's prefix (for example ATOM011): never typed by hand. */
export async function addCopy({ bookId, status, conditionNotes, acquiredOn }, actorUserId) {
  return withTransaction(async (client) => {
    // Locking the title row serialises concurrent additions, so two librarians cannot get the same number.
    const { rows: books } = await client.query('SELECT id, title, copy_code_prefix, is_archived FROM books WHERE id = $1 FOR UPDATE', [bookId]);
    const book = books[0];
    if (!book) throw new HttpError(404, 'That title could not be found.', { code: 'BOOK_NOT_FOUND' });
    if (book.is_archived) throw new HttpError(409, 'This title is archived. Ask an administrator to restore it before adding copies.', { code: 'BOOK_ARCHIVED' });

    const { rows: max } = await client.query(
      `SELECT coalesce(max(right(copy_code, 3)::int), 0) AS n FROM book_copies WHERE book_id = $1`, [bookId]);
    const next = max[0].n + 1;
    if (next > 999) throw new HttpError(409, 'This title already has the maximum of 999 copies.', { code: 'COPY_LIMIT' });
    const copyCode = `${book.copy_code_prefix}${String(next).padStart(3, '0')}`;

    const { rows } = await client.query(
      `INSERT INTO book_copies (book_id, copy_code, status, condition_notes, acquired_on)
       VALUES ($1, $2, $3, $4, COALESCE($5::date, current_date)) RETURNING id`,
      [bookId, copyCode, status, conditionNotes ?? null, acquiredOn ?? null]
    );
    await insertEvent(client, {
      type: 'COPY_ADDED', actorUserId, bookId, copyId: rows[0].id,
      previous: null, next: { copyStatus: status, copyCode, bookTitle: book.title }, reason: 'New copy added to the collection',
    });
    return { id: rows[0].id, copyCode };
  });
}

/** Condition notes and acquisition date are the only editable copy fields. Status has its own workflow. */
export async function updateCopyDetails(copyId, { conditionNotes, acquiredOn }, actorUserId) {
  return withTransaction(async (client) => {
    const copy = await lockCopy(client, copyId);
    const { rows: before } = await client.query('SELECT condition_notes, acquired_on FROM book_copies WHERE id = $1', [copyId]);
    await client.query(
      `UPDATE book_copies SET condition_notes = CASE WHEN $2::boolean THEN $3 ELSE condition_notes END,
                              acquired_on = COALESCE($4::date, acquired_on) WHERE id = $1`,
      [copyId, conditionNotes !== undefined, conditionNotes ?? null, acquiredOn ?? null]
    );
    const { rows: after } = await client.query('SELECT condition_notes, acquired_on FROM book_copies WHERE id = $1', [copyId]);
    await insertEvent(client, {
      type: 'COPY_DETAILS_UPDATED', actorUserId, bookId: copy.book_id, copyId,
      previous: { conditionNotes: before[0].condition_notes, acquiredOn: before[0].acquired_on },
      next: { conditionNotes: after[0].condition_notes, acquiredOn: after[0].acquired_on, copyCode: copy.copy_code, bookTitle: copy.title },
      reason: 'Copy details edited',
    });
  });
}

export async function changeCopyStatus(copyId, newStatus, reason, actorUserId) {
  return withTransaction(async (client) => {
    const copy = await lockCopy(client, copyId);
    if (copy.status === 'ISSUED') {
      throw new HttpError(409, 'This copy is on loan. Close the loan first (member return, or "Mark loan lost" in Circulation).', { code: 'COPY_ISSUED' });
    }
    if (copy.status === 'ON_HOLD') {
      throw new HttpError(409, 'This copy is held for a reservation and cannot be changed manually.', { code: 'COPY_ON_HOLD' });
    }
    if (!(MANUAL_TRANSITIONS[copy.status] ?? []).includes(newStatus)) {
      const hint = newStatus === 'AVAILABLE' ? ' A copy can only become AVAILABLE through an inspection.' : '';
      throw new HttpError(409, `A ${copy.status.replace('_', ' ').toLowerCase()} copy cannot be changed to ${newStatus.replace('_', ' ').toLowerCase()}.${hint}`, { code: 'INVALID_TRANSITION' });
    }
    await client.query('UPDATE book_copies SET status = $2 WHERE id = $1', [copyId, newStatus]);
    await insertEvent(client, {
      type: 'COPY_STATUS_CHANGED', actorUserId, bookId: copy.book_id, copyId,
      previous: { copyStatus: copy.status }, next: { copyStatus: newStatus, copyCode: copy.copy_code, bookTitle: copy.title }, reason,
    });
    return { copyId, previousStatus: copy.status, status: newStatus };
  });
}

/** Records the result of inspecting a returned copy. Only an UNDER_INSPECTION copy can be inspected. */
export async function inspectCopy(copyId, { outcome, reason, conditionNotes }, actorUserId) {
  return withTransaction(async (client) => {
    const copy = await lockCopy(client, copyId);
    if (copy.status !== 'UNDER_INSPECTION') {
      throw new HttpError(409, 'Only a copy that is under inspection can be inspected.', { code: 'NOT_UNDER_INSPECTION' });
    }
    // Link the result to the loan whose return put the copy in the queue (once per loan), so that member's history shows it.
    const { rows: loans } = await client.query(
      `SELECT i.id, i.user_id FROM issues i
        WHERE i.copy_id = $1 AND i.status = 'RETURNED'
          AND NOT EXISTS (SELECT 1 FROM transaction_events e WHERE e.issue_id = i.id AND e.event_type = 'COPY_INSPECTED')
        ORDER BY i.returned_at DESC LIMIT 1`,
      [copyId]
    );
    await client.query(
      `UPDATE book_copies SET status = $2, condition_notes = CASE WHEN $3::text IS NULL THEN condition_notes ELSE $3 END WHERE id = $1`,
      [copyId, outcome, conditionNotes ?? null]
    );
    await insertEvent(client, {
      type: 'COPY_INSPECTED', actorUserId, bookId: copy.book_id, copyId, userId: loans[0]?.user_id, issueId: loans[0]?.id,
      previous: { copyStatus: 'UNDER_INSPECTION' },
      next: { copyStatus: outcome, outcome, copyCode: copy.copy_code, bookTitle: copy.title },
      reason,
    });
    return { copyId, status: outcome };
  });
}
