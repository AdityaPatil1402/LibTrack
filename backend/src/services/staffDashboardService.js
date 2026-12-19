import { listEvents } from './circulationService.js';
import { listAuditLogs } from './systemService.js';
import { query } from '../db/pool.js';
import { getCirculationConfig } from './configService.js';
import { getInventorySummary } from './inventoryService.js';
export async function getOverdueSummary(config) {
 const {rows:[r]}=await query(`SELECT count(*)::int AS loans,count(DISTINCT user_id)::int AS members,
 coalesce(max(days_late),0)::int AS longest,coalesce(sum(days_late),0)::int AS days
 FROM "LibTrack".open_loans WHERE days_late>0`);
 return {overdueLoans:r.loans,membersWithOverdue:r.members,longestOverdueDays:r.longest,accruingFine:r.days*config.finePerDayInr};
}
export async function getLibrarianDashboard() {
 const config=await getCirculationConfig();
 const [inventory,overdue,requests,loans]=await Promise.all([getInventorySummary(),getOverdueSummary(config),
 query(`SELECT count(*) FILTER(WHERE status='Pending')::int AS waiting,
 count(*) FILTER(WHERE status='Approved')::int AS ready FROM "LibTrack".libtrack_request`),
 query('SELECT count(*)::int AS n FROM "LibTrack".open_loans')]);
 return {inventory,overdue,activeLoans:loans.rows[0].n,reservations:{waiting:requests.rows[0].waiting,
 readyForCollection:requests.rows[0].ready},awaitingInspection:inventory.byStatus.DAMAGED,recentActivity:(await listEvents({pageSize:8})).events,timezone:config.timezone};
}
export async function getAdminDashboard() {
 const base=await getLibrarianDashboard();
 const [users,titles]=await Promise.all([
 query(`SELECT r.role_name,count(u.user_id)::int AS total FROM "LibTrack".role r
 LEFT JOIN "LibTrack".libtrack_user u USING(role_id) GROUP BY r.role_name`),
 query('SELECT count(*)::int AS total FROM "LibTrack".book')]);
 const {rows:[stats]}=await query(`SELECT
 count(*) FILTER(WHERE transaction_type='Issue' AND borrow_date>=current_date-6) AS issued,
 count(*) FILTER(WHERE transaction_type='Return' AND return_date>=current_date-6) AS returned,
 count(*) FILTER(WHERE transaction_type='Renew' AND borrow_date>=current_date-6) AS renewed
 FROM "LibTrack".libtrack_transaction`);
 const role=name=>({total:users.rows.find(r=>r.role_name===name)?.total ?? 0});
 return {...base,users:{total:users.rows.reduce((n,r)=>n+r.total,0),students:role('Student'),
 librarians:role('Librarian'),admins:role('Admin')},catalogue:{total:titles.rows[0].total},
 circulation:{activeLoans:base.activeLoans,issuedLast7Days:stats.issued,returnedLast7Days:stats.returned,renewedLast7Days:stats.renewed},
 recentAudit:(await listAuditLogs({page:1,pageSize:8})).entries};
}
export async function getReports() {
 const config=await getCirculationConfig();
 const [daily,top,genres,overdue,fines]=await Promise.all([
 query(`SELECT CASE WHEN transaction_type='Return' THEN return_date ELSE borrow_date END AS day,count(*) FILTER(WHERE transaction_type='Issue')::int AS issued,
 count(*) FILTER(WHERE transaction_type='Return')::int AS returned,
 count(*) FILTER(WHERE transaction_type='Renew')::int AS renewed FROM "LibTrack".libtrack_transaction
 WHERE (transaction_type='Return' AND return_date>=current_date-29 OR transaction_type IN ('Issue','Renew') AND borrow_date>=current_date-29) GROUP BY 1 ORDER BY 1`),
 query(`SELECT b.book_id AS id,b.title,b.author,count(*)::int AS issues FROM "LibTrack".libtrack_transaction t
 JOIN "LibTrack".inventory i USING(inventory_id) JOIN "LibTrack".book b USING(book_id)
 WHERE t.transaction_type='Issue' GROUP BY b.book_id ORDER BY issues DESC LIMIT 10`),
 query(`SELECT c.category_name AS genre,count(i.inventory_id)::int AS total,
 count(i.inventory_id) FILTER(WHERE i.current_status='Available')::int AS available,
 count(i.inventory_id) FILTER(WHERE i.current_status='Issued')::int AS issued,
 count(i.inventory_id) FILTER(WHERE i.current_status NOT IN ('Available','Issued'))::int AS other
 FROM "LibTrack".category c LEFT JOIN "LibTrack".book_category bc USING(category_id)
 LEFT JOIN "LibTrack".inventory i USING(book_id) GROUP BY c.category_name`),
 getOverdueSummary(config),
 query(`SELECT count(*)::int AS n,coalesce(sum(fine_amount),0) AS amount,0 AS delta FROM "LibTrack".libtrack_transaction WHERE transaction_type IN ('Return','Loss') AND fine_amount>0`)]);
 return {timezone:config.timezone,daily:daily.rows,topTitles:top.rows,overdue:{...overdue,loans:(await query(`SELECT issue_transaction_id AS "issueId",l.name AS member,u.username,l.title AS "bookTitle",
 l.inventory_id AS "copyCode",current_due_date AS "dueDate",days_late AS "overdueDays" FROM "LibTrack".open_loans l
 JOIN "LibTrack".libtrack_user u USING(user_id) WHERE days_late>0 ORDER BY days_late DESC`)).rows},
 fines:{finalisedFines:fines.rows[0].n,assessedInr:Number(fines.rows[0].amount),adjustmentsInr:Number(fines.rows[0].delta),
 netInr:Number(fines.rows[0].amount)+Number(fines.rows[0].delta),accruingInr:overdue.accruingFine},inventoryByGenre:genres.rows};
}
