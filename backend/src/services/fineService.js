/**
 * Fine arithmetic and storage: the ONE place that decides what a fine is.
 *
 * Rules (set by the library, not configurable here):
 *   - ₹2 per overdue calendar day (the rate comes from system_config.fine_per_day_inr), no cap.
 *   - The due date itself is not overdue; the fine starts the following calendar day.
 *   - A fine runs until the book is returned (counted through the return date) or marked LOST
 *     (finalised on the date it is marked LOST).
 *
 * How a fine exists over time:
 *   calculated  - for an ACTIVE issue it is never stored. It is derived on every read from the due
 *                 date and today's date in the library timezone, so it can never go stale.
 *   finalised   - when the issue closes, one row is written to `fines` with status FINALIZED. The
 *                 database then refuses any change to it (migration 006).
 *   adjusted    - corrections are separate rows in `fine_adjustments`; the member's net fine is the
 *                 finalised amount plus the adjustments.
 * Outstanding = calculated fines of active overdue issues + net finalised fines. There are no
 * payments in this product, so nothing is ever subtracted for money received.
 */

/** Whole overdue calendar days from `daysUntilDue` (negative once the due date has passed). */
export const overdueDaysFrom = (daysUntilDue) => Math.max(0, -Number(daysUntilDue));

/** Rupee amount for a number of overdue days, rounded to paise. */
export const fineAmountFor = (overdueDays, ratePerDayInr) => Math.round(overdueDays * ratePerDayInr * 100) / 100;

/** The calculated (not yet finalised) fine of an issue, given how many days remain until its due date. */
export function calculateFine(daysUntilDue, ratePerDayInr) {
  const overdueDays = overdueDaysFrom(daysUntilDue);
  return { overdueDays, amount: fineAmountFor(overdueDays, ratePerDayInr) };
}

/** Sum of a member's finalised fines, net of adjustments. */
export async function getFinalizedFineTotal(db, userId) {
  const { rows } = await db.query(
    `SELECT coalesce(sum(f.amount_inr + coalesce(adj.total, 0)), 0) AS total
       FROM fines f
       LEFT JOIN LATERAL (
         SELECT sum(amount_delta_inr) AS total FROM fine_adjustments WHERE fine_id = f.id
       ) adj ON TRUE
      WHERE f.user_id = $1 AND f.status = 'FINALIZED'`,
    [userId]
  );
  return Number(rows[0].total);
}

/**
 * Writes the final fine for an issue that is closing now. Must run inside the closing transaction.
 * Does nothing (and returns amount 0) when there are no overdue days, so on-time returns leave no fine row.
 * Throws if the issue already has a finalised fine: a fine is finalised exactly once.
 */
export async function finalizeFine(client, { issueId, userId, overdueDays, ratePerDayInr, throughDate }) {
  if (overdueDays <= 0) return { overdueDays: 0, amount: 0 };
  const amount = fineAmountFor(overdueDays, ratePerDayInr);

  // An ACCRUING row (if one ever exists) is promoted to FINALIZED; a FINALIZED row is never touched.
  const { rows } = await client.query(
    `INSERT INTO fines (issue_id, user_id, rate_per_day_inr, overdue_days, amount_inr, status, calculated_through, finalized_at)
     VALUES ($1, $2, $3, $4, $5, 'FINALIZED', $6, now())
     ON CONFLICT (issue_id) DO UPDATE
        SET rate_per_day_inr = EXCLUDED.rate_per_day_inr,
            overdue_days = EXCLUDED.overdue_days,
            amount_inr = EXCLUDED.amount_inr,
            status = 'FINALIZED',
            calculated_through = EXCLUDED.calculated_through,
            finalized_at = now()
      WHERE fines.status = 'ACCRUING'
     RETURNING id`,
    [issueId, userId, ratePerDayInr, overdueDays, amount, throughDate]
  );
  if (rows.length === 0) throw new Error(`Fine for issue ${issueId} was already finalized`);
  return { overdueDays, amount, fineId: rows[0].id };
}
