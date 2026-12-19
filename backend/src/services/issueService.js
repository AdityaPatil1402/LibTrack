import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';

import { getCirculationConfig } from './configService.js';

const eligible = `(i.current_status='Available' OR
  (i.current_status='On Hold' AND EXISTS (
    SELECT 1 FROM "LibTrack".libtrack_request r WHERE r.book_id=i.book_id
    AND r.user_id=$1 AND r.status='Approved' AND (r.expiry_date IS NULL OR r.expiry_date>=current_date))))`;
export async function getIssueEligibility(userId, bookId) {
  const {maxActiveIssues,loanPeriodDays,timezone}=await getCirculationConfig();
  const { rows: [r] } = await query(
    `SELECT (SELECT count(*)::int FROM "LibTrack".open_loans WHERE user_id=$1) AS active,
       (SELECT count(*)::int FROM "LibTrack".open_loans WHERE user_id=$1 AND days_late>0) AS overdue,
       (SELECT count(*)::int FROM "LibTrack".inventory i JOIN "LibTrack".book b USING(book_id) WHERE i.book_id=$2 AND ${eligible}) AS available`,
    [userId, bookId]);
  const blocker = r.overdue ? { code: 'OVERDUE_BLOCKED', message: 'Return overdue books first.' }
    : r.active >= maxActiveIssues ? { code: 'LIMIT_REACHED', message: 'Borrowing limit reached.' }
    : !r.available ? { code: 'NO_COPY_AVAILABLE', message: 'No copy is available.' } : null;
  const { rows: [date] } = await query("SELECT (current_date + $1::int)::text AS due",[loanPeriodDays]);
  return { canIssue: !blocker, blocker, borrowing: { activeCount: r.active, overdueCount: r.overdue,
    maxActiveIssues, availableSlots: Math.max(0,maxActiveIssues-r.active) }, loanPeriodDays,
    dueDateIfIssuedToday: date.due, timezone };
}
export async function issueBook(userId, bookId, inventoryId=null, actor=userId) {
  return withTransaction(async db => {
    const {maxActiveIssues,loanPeriodDays}=await getCirculationConfig(db.query.bind(db));
    const member=await db.query(`SELECT user_id FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r USING(role_id)
      WHERE u.user_id=$1 AND r.role_name='Student' FOR UPDATE OF u`,[userId]);
    if(!member.rowCount) throw new HttpError(409,'Choose an active student.');
    if(inventoryId) {
      const copy=await db.query('SELECT book_id FROM "LibTrack".inventory WHERE inventory_id=$1',[inventoryId]);
      if(!copy.rowCount) throw new HttpError(404,'Copy not found.');
      bookId=copy.rows[0].book_id;
    }
    const { rows: [r] } = await db.query(
      `SELECT count(*)::int AS active, count(*) FILTER (WHERE days_late>0)::int AS overdue
       FROM "LibTrack".open_loans WHERE user_id=$1`,[userId]);
    if (r.active>=maxActiveIssues || r.overdue) throw new HttpError(409,'Borrowing limit or overdue loan blocks issue.');
    const { rows: copies } = await db.query(
      `SELECT i.inventory_id,b.title FROM "LibTrack".inventory i JOIN "LibTrack".book b USING(book_id)
       WHERE i.book_id=$2 AND ($3::text IS NULL OR i.inventory_id=$3) AND ${eligible}
       ORDER BY (i.current_status='On Hold') DESC,i.inventory_id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`,[userId,bookId,inventoryId]);
    if (!copies.length) throw new HttpError(409,'No copy is available.');
    const { rows: [t] } = await db.query('SELECT "LibTrack".issue_copy($1,$2,$3) AS id',[userId,copies[0].inventory_id,loanPeriodDays]);

    const {rows:[dates]}=await db.query('SELECT borrow_date,due_date FROM "LibTrack".libtrack_transaction WHERE transaction_id=$1',[t.id]);
    return { borrowing:{activeCount:r.active+1,maxActiveIssues},issue: { id:t.id,issuedAt:dates.borrow_date,dueDate:dates.due_date,loanPeriodDays, bookId, title:copies[0].title, copyCode:copies[0].inventory_id } };
  });
}
export async function getMyBooks(userId) {
  const {maxActiveIssues,finePerDayInr}=await getCirculationConfig();
  const {rows}=await query(`
    SELECT l.*,b.author,l.current_due_date-current_date AS days,
      EXISTS(SELECT 1 FROM "LibTrack".libtrack_transaction t WHERE t.inventory_id=l.inventory_id
        AND t.user_id=l.user_id AND t.transaction_type='Renew' AND t.transaction_id>l.issue_transaction_id) AS renewed
    FROM "LibTrack".open_loans l JOIN "LibTrack".book b USING(book_id)
    WHERE l.user_id=$1 ORDER BY l.current_due_date`,[userId]);
  const history=await query(`
    SELECT t.*,b.book_id,b.title,b.author FROM "LibTrack".libtrack_transaction t
    JOIN "LibTrack".inventory i USING(inventory_id) JOIN "LibTrack".book b USING(book_id)
    WHERE t.user_id=$1 AND t.transaction_type IN ('Return','Loss') ORDER BY t.return_date DESC`,[userId]);
  const details=r=>({book:{id:r.book_id,title:r.title,author:r.author},copyCode:r.inventory_id,issuedAt:r.borrow_date});
  return {maxActiveIssues,
    active:rows.map(r=>({...details(r),issueId:r.issue_transaction_id,dueDate:r.current_due_date,
      daysUntilDue:r.days,overdueDays:r.days_late,accruedFine:r.days_late*finePerDayInr,
      renewal:{allowed:!r.renewed,label:r.renewed?'Already renewed':'One renewal left'},
      status:r.days<0?'OVERDUE':r.days<=3?'DUE_SOON':'ON_LOAN'})),
    history:history.rows.map(r=>({...details(r),issueId:r.transaction_id,closedAt:r.return_date,
      status:r.transaction_type==='Loss'?'LOST':'RETURNED'}))};
}
