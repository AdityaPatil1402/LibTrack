import { query } from '../db/pool.js';
import { getCirculationConfig } from './configService.js';
import { calculateFine } from './fineService.js';

export async function getDashboardSummary(userId) {
  const { maxActiveIssues, finePerDayInr, timezone } = await getCirculationConfig();
  const { rows: loans } = await query(
    `SELECT issue_transaction_id AS issue_id, book_id, l.title,b.author,current_due_date-current_date AS days,
            current_due_date AS due_date, days_late
       FROM "LibTrack".open_loans l JOIN "LibTrack".book b USING(book_id) WHERE user_id = $1
      ORDER BY current_due_date, issue_transaction_id`, [userId]);
  const { rows: fines } = await query(
    `SELECT coalesce(sum(fine_amount), 0) AS total FROM "LibTrack".libtrack_transaction
      WHERE transaction_type IN ('Return','Loss') AND user_id = $1`, [userId]);
  const overdue = loans.filter(r => r.days_late > 0);
  const upcoming = loans.filter(r => r.days_late === 0).map(r => ({
    issueId: r.issue_id, bookId: r.book_id, title: r.title, author: r.author, daysUntilDue:r.days, coverUrl: null,
    dueDate: r.due_date
  }));
  return {
    timezone,
    borrowing: { currentlyBorrowed: loans.length, maxActiveIssues, availableSlots: Math.max(0, maxActiveIssues - loans.length) },
    dueDates: { upcomingCount: upcoming.length, upcoming: upcoming.slice(0, 5), overdueCount: overdue.length },
    fines: { currency: 'INR', finePerDay: finePerDayInr,
      outstanding: Number(fines[0].total) + overdue.reduce((n, r) => n + calculateFine(-r.days_late, finePerDayInr).amount, 0) }
  };
}
