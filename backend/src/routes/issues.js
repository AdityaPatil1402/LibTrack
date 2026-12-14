import { Router } from 'express';
import { z } from 'zod';
import { parseOrThrow } from '../utils/validation.js';
<<<<<<< HEAD
import { authenticate, requirePermission } from '../middleware/auth.js';
=======
import { authenticate } from '../middleware/auth.js';
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
import { getIssueEligibility, getMyBooks, issueBook } from '../services/issueService.js';
import { renewIssue, returnBook } from '../services/returnRenewalService.js';

const bookId = z.coerce.number({ error: 'Choose a book to issue.' }).int().positive('Choose a book to issue.');
const issueSchema = z.object({ bookId });
const eligibilitySchema = z.object({ bookId });
const issueIdParam = z.object({
  id: z.coerce.number({ error: 'Choose a loan.' }).int().positive('Choose a loan.'),
});

/** Issuing, returning, renewing and "My Books". The member is always taken from the session, never from the request. */
export function createIssuesRouter() {
  const router = Router();
<<<<<<< HEAD
  router.use(authenticate, requirePermission('borrowing:self'));
=======
  router.use(authenticate);
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e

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
