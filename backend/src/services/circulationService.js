import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { pageInfo, escapeLike } from '../utils/paging.js';
import { markIssueLost } from './returnRenewalService.js';

const loans = `SELECT t.transaction_id AS id,t.borrow_date,t.return_date,t.inventory_id,
  t.user_id,u.name,u.username,b.book_id,b.title,b.author,
  coalesce(l.current_due_date,t.due_date) AS due_date,coalesce(l.days_late,0) AS days,
  CASE t.transaction_type WHEN 'Issue' THEN 'ACTIVE' WHEN 'Loss' THEN 'LOST' ELSE 'RETURNED' END AS status,
  nullif(t.fine_amount,0) AS fine_amount
 FROM "LibTrack".libtrack_transaction t JOIN "LibTrack".libtrack_user u USING(user_id)
 JOIN "LibTrack".inventory i USING(inventory_id) JOIN "LibTrack".book b USING(book_id)
 LEFT JOIN "LibTrack".open_loans l ON l.issue_transaction_id=t.transaction_id

 WHERE (t.transaction_type='Issue' AND t.return_date IS NULL OR
        t.transaction_type IN ('Loss','Return') AND t.return_date IS NOT NULL)`;

function loanRow(r) {
 return {id:r.id,status:r.status,dueDate:r.due_date,issuedAt:r.borrow_date,copyCode:r.inventory_id,
   returnedAt:r.status==='RETURNED'?r.return_date:null,lostAt:r.status==='LOST'?r.return_date:null,
   member:{id:r.user_id,fullName:r.name,username:r.username},
   book:{id:r.book_id,title:r.title,author:r.author},isOverdue:r.days>0,overdueDays:r.days,
   accruedFine:r.days*10,fine:r.fine_amount?{id:r.id,amount:Number(r.fine_amount),
   net:Number(r.fine_amount)}:null};
}

export async function searchIssues({q,status,overdue,page=1,pageSize=12,finesOnly=false}) {
 const params=[q?'%'+escapeLike(q)+'%':null,status??null,!!overdue,finesOnly];
 const base=`FROM (${loans}) x WHERE ($1::text IS NULL OR title ILIKE $1 OR name ILIKE $1
   OR inventory_id ILIKE $1 OR username ILIKE $1) AND ($2::text IS NULL OR status=$2)
   AND (NOT $3::boolean OR days>0) AND (NOT $4::boolean OR fine_amount>0)`;
 const {rows:[n]}=await query('SELECT count(*) AS n '+base,params);
 const {rows}=await query('SELECT * '+base+' ORDER BY return_date DESC NULLS FIRST,due_date,id LIMIT $5 OFFSET $6',
   [...params,pageSize,(page-1)*pageSize]);
 const info=pageInfo(n.n,page,pageSize);
 if(finesOnly) return {...info,fines:rows.map(r=>({...loanRow(r).fine,issueId:r.id,member:loanRow(r).member,
   bookTitle:r.title,overdueDays:Number(r.fine_amount)/10,adjustments:r.adjustments,finalizedAt:r.return_date}))};
 return {...info,issues:rows.map(loanRow)};
}

export async function getIssueDetail(id) {
 const {rows:[r]}=await query(loans+' AND t.transaction_id=$1',[id]);
 if(!r) throw new HttpError(404,'Loan not found.');
 const {rows:events}=await query(`SELECT transaction_id AS id,upper(transaction_type) AS type,
   CASE WHEN transaction_type IN ('Loss','Return') THEN return_date ELSE borrow_date END AS "occurredAt"
   FROM "LibTrack".libtrack_transaction WHERE inventory_id=$1 AND user_id=$2
   AND borrow_date BETWEEN $3 AND coalesce($4::date,current_date) ORDER BY transaction_id DESC`,
   [r.inventory_id,r.user_id,r.borrow_date,r.return_date]);
 return {issue:{...loanRow(r),renewed:events.some(e=>e.type==='RENEW')},events,adjustments:[],timezone:'Asia/Kolkata'};
}
export const markLoanLost=(id,reason,actor)=>markIssueLost(id,actor,reason);
export async function listReservationQueues() {
 const {rows}=await query(`SELECT r.request_id,r.book_id,r.status,r.request_timestamp,b.title,b.author,u.name,u.username,
 row_number() OVER(PARTITION BY r.book_id ORDER BY r.request_timestamp,r.request_id)::int AS position
 FROM "LibTrack".libtrack_request r JOIN "LibTrack".book b USING(book_id)
 JOIN "LibTrack".libtrack_user u USING(user_id) WHERE r.status IN ('Pending','Approved')
 ORDER BY b.title,r.request_timestamp,r.request_id`);
 const groups=new Map();
 for(const r of rows){
  if(!groups.has(r.book_id)) groups.set(r.book_id,{book:{id:r.book_id,title:r.title,author:r.author},entries:[]});
  groups.get(r.book_id).entries.push({id:r.request_id,position:r.position,status:r.status==='Pending'?'WAITING':'READY_FOR_COLLECTION',
   createdAt:r.request_timestamp,member:{fullName:r.name,username:r.username}});
 }
 return {queues:[...groups.values()],totalOpen:rows.length};
}
export async function listEvents({q,type,page=1,pageSize=12}) {
 const params=[q ? '%'+escapeLike(q)+'%' : null,type ?? null];
 const base=`FROM "LibTrack".libtrack_transaction t JOIN "LibTrack".inventory i USING(inventory_id)
 JOIN "LibTrack".book b USING(book_id) JOIN "LibTrack".libtrack_user u USING(user_id)
 WHERE ($1::text IS NULL OR b.title ILIKE $1 OR u.name ILIKE $1 OR i.inventory_id ILIKE $1)
 AND ($2::text IS NULL OR upper(t.transaction_type)=replace($2,'BOOK_',''))`;
 const {rows:[n]}=await query('SELECT count(*)::int AS n '+base,params);
 const {rows}=await query('SELECT t.*,b.title,u.name,CASE WHEN t.transaction_type IN (\'Return\',\'Loss\') THEN coalesce(t.return_date,t.borrow_date) ELSE t.borrow_date END AS event_day '+base+' ORDER BY event_day DESC,t.transaction_id DESC LIMIT $3 OFFSET $4',[...params,pageSize,(page-1)*pageSize]);
 return {events:rows.map(r=>({id:r.transaction_id,type:'BOOK_'+r.transaction_type.toUpperCase(),occurredAt:r.event_day,
 bookTitle:r.title,copyCode:r.inventory_id,memberName:r.name})),...pageInfo(n.n,page,pageSize)};
}
export const listFines = options => searchIssues({...options,finesOnly:true});

