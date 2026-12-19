import { query } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { Router } from 'express';
import { z } from 'zod';
import { parseOrThrow } from '../utils/validation.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { getIssueEligibility, getMyBooks, issueBook } from '../services/issueService.js';
import { renewIssue, returnBook } from '../services/returnRenewalService.js';

const bookId = z.string().trim().min(1).max(10);
const issueSchema = z.object({ bookId });
const eligibilitySchema = z.object({ bookId });
const issueIdParam = z.object({
  id: z.string().trim().min(1).max(10),
});

/** Issuing, returning, renewing and "My Books". The member is always taken from the session, never from the request. */
export function createIssuesRouter() {
  const router = Router();
  router.use(authenticate);

  router.get('/notifications', async (req, res) => {
    const {rows}=await query(`SELECT notification_id AS id,message,status,sent_datetime
      FROM "LibTrack".notification WHERE user_id=$1 AND status<>'Failed'
      ORDER BY sent_datetime DESC,notification_id DESC LIMIT 50`, [req.user.id]);
    res.json({notifications: rows});
  });
  router.post('/notifications/:id/read', async (req, res) => {
    const {id}=parseOrThrow(issueIdParam,req.params);
    await query(`UPDATE "LibTrack".notification SET status='Read'
      WHERE user_id=$1 AND notification_id=$2 AND status='Sent'`, [req.user.id,id]);
    res.json({ok:true});
  });

  router.use(requirePermission('borrowing:self'));
  router.get('/requests', async (req,res) => {
    const {rows}=await query(`SELECT r.request_id AS id,r.book_id,b.title,r.status,r.expiry_date,
      (SELECT count(*)+1 FROM "LibTrack".libtrack_request prior WHERE prior.book_id=r.book_id
        AND prior.status='Pending' AND (prior.request_timestamp,prior.request_id)<(r.request_timestamp,r.request_id)) AS position
      FROM "LibTrack".libtrack_request r JOIN "LibTrack".book b USING(book_id)
      WHERE r.user_id=$1 ORDER BY r.request_timestamp DESC`,[req.user.id]);
    res.json({requests:rows});
  });
  router.post('/requests', async (req,res) => {
    const {bookId}=parseOrThrow(issueSchema,req.body);
    const {rows}=await query(`INSERT INTO "LibTrack".libtrack_request(user_id,book_id)
      SELECT $1,book_id FROM "LibTrack".book WHERE book_id=$2
      ON CONFLICT DO NOTHING RETURNING request_id AS id`,[req.user.id,bookId]);
    if (!rows.length) throw new HttpError(409,'You already requested this book or it is no longer listed.');
    res.status(201).json(rows[0]);
  });
  router.post('/requests/:id/cancel', async (req,res) => {
    const {id}=parseOrThrow(issueIdParam,req.params);
    await query('SELECT "LibTrack".cancel_request($1,$2)',[id,req.user.id]);
    res.json({ok:true});
  });

  router.get('/mine', async (req, res) => {
    res.json(await getMyBooks(req.user.id));
  });

  router.get('/eligibility', async (req, res) => {
    const params = parseOrThrow(eligibilitySchema, req.query);
    res.json(await getIssueEligibility(req.user.id, params.bookId));
  });

  router.post('/', async (req, res) => {
    const params = parseOrThrow(issueSchema, req.body);
    const result = await issueBook(req.user.id, params.bookId);
    res.status(201).json({ ...result, message: `"${result.issue.title}" has been issued to you.` });
  });

  router.post('/:id/return', async (req, res) => {
    const { id } = parseOrThrow(issueIdParam, req.params);
    const result = await returnBook(req.user.id, id);
    const fineText = result.fine.amount > 0 ? ` Fine: ₹${result.fine.amount} for ${result.fine.overdueDays} overdue ${result.fine.overdueDays === 1 ? 'day' : 'days'}.` : '';
    res.json({ ...result, message: `"${result.issue.title}" has been returned.${fineText}` });
  });

  router.post('/:id/renew', async (req, res) => {
    const { id } = parseOrThrow(issueIdParam, req.params);
    const result = await renewIssue(req.user.id, id);
    res.json({ ...result, message: `"${result.issue.title}" has been renewed. New due date: ${result.issue.dueDate}.` });
  });

  return router;
}
