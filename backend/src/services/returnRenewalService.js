import { getCirculationConfig } from './configService.js';
import { withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';

async function loan(db, id, owner) {
  const { rows } = await db.query(
    `SELECT t.transaction_id, t.user_id, t.inventory_id, t.due_date, b.book_id,b.title
       FROM "LibTrack".libtrack_transaction t
       JOIN "LibTrack".inventory i USING(inventory_id) JOIN "LibTrack".book b USING(book_id)
      WHERE t.transaction_id=$1 AND t.transaction_type='Issue' AND t.return_date IS NULL
        AND ($2::text IS NULL OR t.user_id=$2) FOR UPDATE OF t`,[id,owner]);
  if (!rows.length) throw new HttpError(404,'Open loan not found.');
  return rows[0];
}
export async function returnBook(userId,id,actor=userId) {
  return withTransaction(async db => {
    const r=await loan(db,id,userId);
    const { rows:[x] }=await db.query('SELECT "LibTrack".return_copy($1) AS id',[id]);
    const { rows:[f] }=await db.query('SELECT fine_amount,current_status FROM "LibTrack".libtrack_transaction JOIN "LibTrack".inventory USING(inventory_id) WHERE transaction_id=$1',[x.id]);

    const amount=Number(f.fine_amount);
    return { issue:{id,bookId:r.book_id,title:r.title,copyCode:r.inventory_id}, fine:{amount,overdueDays:amount/10,finePerDay:10}, copyStatus:f.current_status.toUpperCase().replace(' ','_') };
  });
}
export async function renewIssue(userId,id) {
  return withTransaction(async db => {
    const r=await loan(db,id,userId);
    const { rows:[n] }=await db.query(`SELECT count(*)::int AS n FROM "LibTrack".libtrack_transaction
      WHERE inventory_id=$1 AND user_id=$2 AND transaction_type='Renew' AND transaction_id>$3`,[r.inventory_id,userId,id]);
    if(n.n) throw new HttpError(409,'This loan has already been renewed.');
    const {renewalPeriodDays}=await getCirculationConfig(db.query.bind(db));
    const { rows:[x] }=await db.query('SELECT "LibTrack".renew_copy($1,$2) AS id',[id,renewalPeriodDays]);
    const { rows:[t] }=await db.query('SELECT due_date FROM "LibTrack".libtrack_transaction WHERE transaction_id=$1',[x.id]);
    await db.query('UPDATE "LibTrack".libtrack_transaction SET due_date=$2 WHERE transaction_id=$1',[id,t.due_date]);
    return { issue:{id,bookId:r.book_id,title:r.title,copyCode:r.inventory_id,previousDueDate:r.due_date,dueDate:t.due_date,renewalCount:1}, extendedByDays:renewalPeriodDays };
  });
}
export async function markIssueLost(id,actor,reason) {
  return withTransaction(async db => {
    const r=await loan(db,id,null);
    await db.query('UPDATE "LibTrack".libtrack_transaction SET return_date=current_date WHERE transaction_id=$1',[id]);
    const {rows:[loss]}=await db.query(`INSERT INTO "LibTrack".libtrack_transaction(user_id,inventory_id,transaction_type,borrow_date,due_date,return_date)
      SELECT user_id,inventory_id,'Loss',borrow_date,due_date,current_date FROM "LibTrack".libtrack_transaction WHERE transaction_id=$1 RETURNING fine_amount`,[id]);

    return {issueId:id,fine:{overdueDays:Number(loss.fine_amount)/10,amount:Number(loss.fine_amount)}};
  });
}
