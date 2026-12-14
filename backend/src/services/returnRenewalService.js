import { withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { getCirculationConfig } from './configService.js';
import { finalizeFine, overdueDaysFrom } from './fineService.js';

/**
 * Closing and extending loans. Every operation is ONE PostgreSQL transaction that takes its locks in
 * the same order as issueBook() (member row -> issue row -> copy row), so concurrent requests queue up
 * instead of deadlocking. Under the lock each rule is checked again, so a request that lost a race
 * sees the committed result of the winner and is rejected cleanly.
 */

const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * Locks the member, then the issue, and loads what the rules need. "Today" is the calendar day in the
 * library timezone. An issue that does not exist and an issue that belongs to someone else give the
 * same 404, so one member cannot probe for other members' loans.
 */
async function lockIssue(client, { issueId, userId, timezone, requireOwner }) {
  if (requireOwner) {
    const { rows: users } = await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    if (users.length === 0) throw new HttpError(401, 'Please sign in to continue.', { code: 'UNAUTHENTICATED' });
  }
  const { rows } = await client.query(
    `SELECT i.id, i.user_id, i.book_id, i.copy_id, i.status, i.due_date, i.renewal_count,
            (now() AT TIME ZONE $2)::date                      AS today,
            (i.due_date - (now() AT TIME ZONE $2)::date)       AS days_until_due,
            b.title, c.copy_code
       FROM issues i
       JOIN books b ON b.id = i.book_id
       JOIN book_copies c ON c.id = i.copy_id
      WHERE i.id = $1
        FOR UPDATE OF i`,
    [issueId, timezone]
  );
  const issue = rows[0];
  if (!issue || (requireOwner && issue.user_id !== userId)) {
    throw new HttpError(404, 'That loan could not be found.', { code: 'ISSUE_NOT_FOUND' });
  }
  if (issue.status !== 'ACTIVE') {
    const message =
      issue.status === 'RETURNED' ? 'This book has already been returned.' : 'This loan is already closed.';
    throw new HttpError(409, message, { code: 'ISSUE_NOT_ACTIVE' });
  }
  return issue;
}

/** Locks the physical copy and checks it is still the ISSUED copy of this loan. */
async function lockIssuedCopy(client, copyId) {
  const { rows } = await client.query('SELECT status FROM book_copies WHERE id = $1 FOR UPDATE', [copyId]);
  if (rows[0]?.status !== 'ISSUED') {
    throw new HttpError(409, 'This copy is not in a state that allows this change. Nothing was changed.', {
      code: 'COPY_STATE_INCONSISTENT',
    });
  }
}

const insertEvent = (client, e) =>
  client.query(
    `INSERT INTO transaction_events
       (event_type, user_id, actor_user_id, book_id, copy_id, issue_id, previous_state, new_state, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)`,
    [e.type, e.userId, e.actorUserId, e.bookId, e.copyId, e.issueId, JSON.stringify(e.previous), JSON.stringify(e.next), e.reason ?? null]
  );

/**
 * Returns a book. The member's loan closes immediately; the physical copy goes to UNDER_INSPECTION and
 * stays there. It is NEVER set to AVAILABLE here: only an administrator may do that after inspecting it
 * (the admin interface is outside this project), so a returned copy cannot be issued again.
 */
export async function returnBook(userId, issueId) {
  const config = await getCirculationConfig();

  return withTransaction(async (client) => {
    const issue = await lockIssue(client, { issueId, userId, timezone: config.timezone, requireOwner: true });
    await lockIssuedCopy(client, issue.copy_id);

    // The fine runs through the return date: due 10 Nov, returned 13 Nov -> 3 overdue days -> ₹6.
    const overdueDays = overdueDaysFrom(issue.days_until_due);

    const closed = await client.query(
      `UPDATE issues SET status = 'RETURNED', returned_at = now() WHERE id = $1 AND status = 'ACTIVE' RETURNING returned_at`,
      [issue.id]
    );
    const moved = await client.query(
      `UPDATE book_copies SET status = 'UNDER_INSPECTION' WHERE id = $1 AND status = 'ISSUED'`,
      [issue.copy_id]
    );
    if (closed.rowCount !== 1 || moved.rowCount !== 1) {
      throw new HttpError(409, 'This loan changed while it was being returned. Nothing was changed.', { code: 'CONFLICT' });
    }

    const fine = await finalizeFine(client, {
      issueId: issue.id,
      userId,
      overdueDays,
      ratePerDayInr: config.finePerDayInr,
      throughDate: issue.today,
    });

    const eventBase = { userId, actorUserId: userId, bookId: issue.book_id, copyId: issue.copy_id, issueId: issue.id };
    await insertEvent(client, {
      ...eventBase,
      type: 'BOOK_RETURNED',
      previous: { issueStatus: 'ACTIVE', copyStatus: 'ISSUED', dueDate: issue.due_date },
      next: {
        issueStatus: 'RETURNED',
        copyStatus: 'UNDER_INSPECTION',
        copyCode: issue.copy_code,
        bookTitle: issue.title,
        returnDate: issue.today,
        overdueDays,
        fineInr: fine.amount,
      },
    });
    if (fine.amount > 0) {
      await insertEvent(client, {
        ...eventBase,
        type: 'FINE_ASSESSED',
        previous: null,
        next: { status: 'FINALIZED', overdueDays, ratePerDayInr: config.finePerDayInr, amountInr: fine.amount, through: issue.today },
        reason: `Returned ${days(overdueDays)} after the due date`,
      });
    }

    const fineText = fine.amount > 0 ? ` A fine of ${money(fine.amount)} applies for ${days(overdueDays)} overdue.` : '';
    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, book_id, issue_id, dedupe_key)
       VALUES ($1, 'RETURN_SUCCESS', 'Book returned', $2, $3, $4, $5)`,
      [
        userId,
        `You returned "${issue.title}" (copy ${issue.copy_code}). The copy is now awaiting inspection.${fineText}`,
        issue.book_id,
        issue.id,
        `return-success:${issue.id}`,
      ]
    );

    return {
      issue: {
        id: issue.id,
        bookId: issue.book_id,
        title: issue.title,
        copyCode: issue.copy_code,
        dueDate: issue.due_date,
        returnedAt: closed.rows[0].returned_at,
        returnDate: issue.today,
        status: 'RETURNED',
      },
      fine: { overdueDays, amount: fine.amount, finePerDay: config.finePerDayInr },
      copyStatus: 'UNDER_INSPECTION',
    };
  });
}

/**
 * Renews a loan. The due date moves forward by exactly renewal_period_days (14) calendar days FROM THE
 * EXISTING DUE DATE, not from today. One renewal per issue, never when overdue. The same issue and the
 * same physical copy continue; nothing new is created.
 *
 * Interpretation to confirm: "only before the due date" is applied as "not once overdue", so renewing
 * ON the due date itself is allowed (the due date is not an overdue day).
 */
export async function renewIssue(userId, issueId) {
  const config = await getCirculationConfig();

  return withTransaction(async (client) => {
    const issue = await lockIssue(client, { issueId, userId, timezone: config.timezone, requireOwner: true });

    if (issue.renewal_count > 0) {
      throw new HttpError(409, 'This loan has already been renewed. A loan can be renewed only once.', { code: 'RENEWAL_USED' });
    }
    if (issue.days_until_due < 0) {
      throw new HttpError(409, 'Overdue books cannot be renewed. Return the book instead.', { code: 'RENEWAL_OVERDUE' });
    }

    const { rows } = await client.query(
      `UPDATE issues
          SET due_date = due_date + $2::int, renewal_count = 1, renewed_at = now()
        WHERE id = $1 AND status = 'ACTIVE' AND renewal_count = 0
        RETURNING due_date, renewed_at`,
      [issue.id, config.renewalPeriodDays]
    );
    if (rows.length !== 1) {
      throw new HttpError(409, 'This loan changed while it was being renewed. Nothing was changed.', { code: 'CONFLICT' });
    }
    const renewed = rows[0];

    await insertEvent(client, {
      type: 'BOOK_RENEWED',
      userId,
      actorUserId: userId,
      bookId: issue.book_id,
      copyId: issue.copy_id,
      issueId: issue.id,
      previous: { dueDate: issue.due_date, renewalCount: 0 },
      next: { dueDate: renewed.due_date, renewalCount: 1, extendedByDays: config.renewalPeriodDays, copyCode: issue.copy_code, bookTitle: issue.title },
    });

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, book_id, issue_id, dedupe_key)
       VALUES ($1, 'RENEWAL_SUCCESS', 'Book renewed', $2, $3, $4, $5)`,
      [
        userId,
        `"${issue.title}" was renewed. The new due date is ${renewed.due_date}. This loan cannot be renewed again.`,
        issue.book_id,
        issue.id,
        `renewal-success:${issue.id}`,
      ]
    );

    return {
      issue: {
        id: issue.id,
        bookId: issue.book_id,
        title: issue.title,
        copyCode: issue.copy_code,
        previousDueDate: issue.due_date,
        dueDate: renewed.due_date,
        renewalCount: 1,
      },
      extendedByDays: config.renewalPeriodDays,
    };
  });
}

/**
 * Marks an active loan's copy as LOST and finalises the fine on THE DATE IT IS MARKED LOST (counted
 * through that day). The loan closes with status LOST and the copy becomes LOST.
 *
<<<<<<< HEAD
 * Marking a loan lost is a staff decision. It is reachable only through POST /api/circulation/issues/:id/mark-lost
 * (LIBRARIAN or ADMIN, permission circulation:manage); no student can reach it. The fine rule for LOST is implemented
 * once, here.
 */
export async function markIssueLost(issueId, actorUserId = null, reason = null) {
=======
 * There is deliberately NO HTTP route for this: marking a copy lost is an administrator decision and the
 * admin interface is outside this project, so no member can reach it. It exists so the fine rule for LOST
 * is implemented once, in the right place, and is covered by tests.
 */
export async function markIssueLost(issueId, actorUserId = null) {
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
  const config = await getCirculationConfig();

  return withTransaction(async (client) => {
    const issue = await lockIssue(client, { issueId, userId: null, timezone: config.timezone, requireOwner: false });
    await lockIssuedCopy(client, issue.copy_id);

    const overdueDays = overdueDaysFrom(issue.days_until_due);
    const closed = await client.query(
      `UPDATE issues SET status = 'LOST', lost_at = now() WHERE id = $1 AND status = 'ACTIVE'`,
      [issue.id]
    );
    const moved = await client.query(`UPDATE book_copies SET status = 'LOST' WHERE id = $1 AND status = 'ISSUED'`, [issue.copy_id]);
    if (closed.rowCount !== 1 || moved.rowCount !== 1) {
      throw new HttpError(409, 'This loan changed while it was being updated. Nothing was changed.', { code: 'CONFLICT' });
    }

    const fine = await finalizeFine(client, {
      issueId: issue.id,
      userId: issue.user_id,
      overdueDays,
      ratePerDayInr: config.finePerDayInr,
      throughDate: issue.today,
    });

    const eventBase = { userId: issue.user_id, actorUserId, bookId: issue.book_id, copyId: issue.copy_id, issueId: issue.id };
    await insertEvent(client, {
      ...eventBase,
      type: 'BOOK_LOST',
      previous: { issueStatus: 'ACTIVE', copyStatus: 'ISSUED', dueDate: issue.due_date },
      next: { issueStatus: 'LOST', copyStatus: 'LOST', lostDate: issue.today, overdueDays, fineInr: fine.amount },
<<<<<<< HEAD
      reason,
=======
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
    });
    if (fine.amount > 0) {
      await insertEvent(client, {
        ...eventBase,
        type: 'FINE_ASSESSED',
        previous: null,
        next: { status: 'FINALIZED', overdueDays, ratePerDayInr: config.finePerDayInr, amountInr: fine.amount, through: issue.today },
        reason: `Marked lost ${days(overdueDays)} after the due date`,
      });
    }
    return { issueId: issue.id, lostDate: issue.today, fine: { overdueDays, amount: fine.amount } };
  });
}
