import {query} from '../db/pool.js';
import {pageInfo,escapeLike} from '../utils/paging.js';
import {settings} from './configService.js';

export async function getSettings() {
  return {editable:[],readOnly:Object.entries(settings).map(([key,value])=>({key,value}))};
}

// This report shows current records. It cannot identify an unrecorded staff operator.
export async function listAuditLogs({category,action,q,page=1,pageSize=20,userId}) {
  const params=[category,action,q?'%'+escapeLike(q)+'%':null,userId];
  const source=`FROM (
    SELECT 'CIRCULATION' AS category,t.transaction_id AS id,upper(t.transaction_type) AS action,
      CASE WHEN t.transaction_type IN ('Return','Loss') THEN coalesce(t.return_date,t.borrow_date)
           ELSE t.borrow_date END::timestamp AS occurred,t.user_id,b.title,t.inventory_id AS target
    FROM "LibTrack".libtrack_transaction t JOIN "LibTrack".inventory i USING(inventory_id)
    JOIN "LibTrack".book b USING(book_id)
    UNION ALL
    SELECT 'REQUEST',r.request_id,upper(r.status),r.request_timestamp,r.user_id,b.title,r.book_id
    FROM "LibTrack".libtrack_request r JOIN "LibTrack".book b USING(book_id)
    UNION ALL
    SELECT 'NOTIFICATION',n.notification_id,upper(n.status),n.sent_datetime,n.user_id,n.message,n.notification_id
    FROM "LibTrack".notification n
  ) a JOIN "LibTrack".libtrack_user u USING(user_id)
  WHERE ($1::text IS NULL OR category=$1) AND ($2::text IS NULL OR action=$2)
    AND ($3::text IS NULL OR name ILIKE $3 OR action ILIKE $3 OR title ILIKE $3 OR username ILIKE $3 OR user_id ILIKE $3)
    AND ($4::text IS NULL OR user_id=$4)`;
  const {rows:[count]}=await query('SELECT count(*) AS n '+source,params);
  const {rows}=await query('SELECT a.*,u.name,u.username '+source+' ORDER BY occurred DESC,id DESC LIMIT $5 OFFSET $6',
    [...params,pageSize,(page-1)*pageSize]);
  return {...pageInfo(count.n,page,pageSize),entries:rows.map(r=>({
    id:r.category+'-'+r.id,category:r.category,action:r.action,occurredAt:r.occurred,
    actorName:r.name,actorUsername:r.username,targetId:r.target,targetType:r.category,
    details:{record:r.id,description:r.title}
  }))};
}
