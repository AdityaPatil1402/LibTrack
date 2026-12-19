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

export async function getFinalizedFineTotal(db, userId) {
  const { rows } = await db.query(
    `SELECT coalesce(sum(fine_amount),0) AS total FROM "LibTrack".libtrack_transaction
     WHERE transaction_type IN ('Return','Loss') AND user_id=$1`, [userId]);
  return Number(rows[0].total);
}
