import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { pageInfo, escapeLike } from '../utils/paging.js';

export const COPY_STATUSES = ['AVAILABLE','ISSUED','ON_HOLD','DAMAGED','LOST'];
export const INSPECTION_OUTCOMES = ['AVAILABLE','DAMAGED','LOST'];
const labels = { Available:'AVAILABLE', Issued:'ISSUED', 'On Hold':'ON_HOLD', Damaged:'DAMAGED', Lost:'LOST' };
const dbLabels = Object.fromEntries(Object.entries(labels).map(([a,b])=>[b,a]));
const select = `SELECT i.inventory_id AS id, i.inventory_id AS copy_code, i.current_status,
  l.current_due_date,u.name AS member_name,u.username,i.location,b.book_id, b.title, b.author FROM "LibTrack".inventory i
  JOIN "LibTrack".book b USING(book_id)
  LEFT JOIN "LibTrack".open_loans l ON l.inventory_id=i.inventory_id
  LEFT JOIN "LibTrack".libtrack_user u ON u.user_id=l.user_id`;
const map = r => ({ id:r.id, copyCode:r.copy_code, status:labels[r.current_status],
  location:r.location,
  book:{ id:r.book_id,title:r.title,author:r.author,coverUrl:null },activeIssue:r.current_due_date?{memberName:r.member_name,memberUsername:r.username,dueDate:r.current_due_date}:null });
export async function getInventorySummary(db = {query}) {
  const {rows}=await db.query('SELECT current_status,count(*)::int AS n FROM "LibTrack".inventory GROUP BY current_status');
  const byStatus=Object.fromEntries(COPY_STATUSES.map(s=>[s,0]));
  for(const r of rows) byStatus[labels[r.current_status]]=r.n;
  return {byStatus,totalCopies:Object.values(byStatus).reduce((a,b)=>a+b,0)};
}
export async function listCopies({q,status,bookId,page=1,pageSize=12}) {
  const params=[q ? '%'+escapeLike(q)+'%' : null, dbLabels[status] ?? null, bookId ?? null];
  const where=`WHERE ($1::text IS NULL OR i.inventory_id ILIKE $1 OR b.title ILIKE $1)
    AND ($2::text IS NULL OR i.current_status=$2) AND ($3::text IS NULL OR i.book_id=$3)`;
  const {rows:counts}=await query('SELECT count(*)::int AS n FROM ('+select+' '+where+') s',params);
  const {rows}=await query(select+' '+where+' ORDER BY i.inventory_id LIMIT $4 OFFSET $5',[...params,pageSize,(page-1)*pageSize]);
  return {copies:rows.map(map),...pageInfo(counts[0].n,page,pageSize)};
}
export async function listTitles({q,page=1,pageSize=12}) {
  const params=[q ? '%'+escapeLike(q)+'%' : null];
  const where='WHERE ($1::text IS NULL OR b.title ILIKE $1 OR b.author ILIKE $1 OR b.isbn ILIKE $1 OR b.book_id ILIKE $1)';
  const {rows:n}=await query('SELECT count(*)::int AS n FROM "LibTrack".book b '+where,params);
  const {rows}=await query(`SELECT b.book_id,b.title,b.author,b.isbn,
    (SELECT string_agg(c.category_name,', ' ORDER BY c.category_name) FROM "LibTrack".book_category bc
      JOIN "LibTrack".category c USING(category_id) WHERE bc.book_id=b.book_id) AS genre,
    count(*) FILTER(WHERE i.current_status='On Hold')::int AS held,
    count(i.inventory_id)::int AS total, count(*) FILTER(WHERE i.current_status='Available')::int AS available,
    count(*) FILTER(WHERE i.current_status='Issued')::int AS issued,
    count(*) FILTER(WHERE i.current_status IN ('Damaged','Lost'))::int AS out_of_service
    FROM "LibTrack".book b LEFT JOIN "LibTrack".inventory i USING(book_id) ${where}
    GROUP BY b.book_id ORDER BY b.title LIMIT $2 OFFSET $3`,[...params,pageSize,(page-1)*pageSize]);
  return {titles:rows.map(r=>({id:r.book_id,title:r.title,author:r.author,isbn:r.isbn,genre:r.genre,
    counts:{total:r.total,available:r.available,issued:r.issued,onHold:r.held,outOfService:r.out_of_service}})),...pageInfo(n[0].n,page,pageSize)};
}
export async function getCopyDetail(id) {
  const {rows}=await query(select+' WHERE i.inventory_id=$1',[id]);
  if(!rows.length) throw new HttpError(404,'Copy not found.');
  const history=await query(`SELECT t.transaction_id,t.transaction_type,CASE WHEN t.transaction_type IN ('Return','Loss') THEN coalesce(t.return_date,t.borrow_date) ELSE t.borrow_date END AS event_day,u.name
    FROM "LibTrack".libtrack_transaction t JOIN "LibTrack".libtrack_user u USING(user_id)
    WHERE t.inventory_id=$1 ORDER BY event_day DESC LIMIT 50`,[id]);
  return {copy:map(rows[0]),history:history.rows.map(r=>({id:r.transaction_id,type:r.transaction_type,occurredAt:r.event_day,memberName:r.name}))};
}
export async function addCopy({bookId,location}) {
  return withTransaction(async db=>{
    await db.query('SELECT book_id FROM "LibTrack".book WHERE book_id=$1 FOR UPDATE',[bookId]);
    const {rows:[copy]}=await db.query(`INSERT INTO "LibTrack".inventory
      (book_id,location)
      VALUES ($1,$2) RETURNING inventory_id`,
      [bookId,location]);
    return {id:copy.inventory_id,copyCode:copy.inventory_id};
  });
}

export function changeCopyStatus(id,status,reason,actor,notes,inspection=false) {
  return withTransaction(async db=>{
    const {rows:[copy]}=await db.query('SELECT current_status FROM "LibTrack".inventory WHERE inventory_id=$1 FOR UPDATE',[id]);
    if(!copy) throw new HttpError(404,'Copy not found.');
    if(!['Available','Damaged','Lost'].includes(copy.current_status) ||
       (inspection && copy.current_status!=='Damaged') || !INSPECTION_OUTCOMES.includes(status))
      throw new HttpError(409,'This copy cannot change condition now.');
    let transactionId=null;
    if(copy.current_status!==dbLabels[status]){
      const {rows:[event]}=await db.query('SELECT "LibTrack".record_copy_condition($1,$2,$3) AS id',[id,dbLabels[status],actor]);
      transactionId=event.id;
    }
    return {transactionId};
  });
}

export async function updateCopyDetails(id,{location}) {
  const result=await query(`UPDATE "LibTrack".inventory SET location=$2 WHERE inventory_id=$1`,
    [id,location]);
  if(!result.rowCount) throw new HttpError(404,'Copy not found.');
}

export async function listInspectionQueue() {
  const {rows}=await query(select+` WHERE i.current_status='Damaged' ORDER BY i.inventory_id`);
  return {items:rows.map(r=>({...map(r),copyId:r.id}))};
}
export const inspectCopy=(id,data,actor)=>changeCopyStatus(id,data.outcome,data.reason,actor,data.conditionNotes,true);
