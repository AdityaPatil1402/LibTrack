import { Router } from 'express';
import { z } from 'zod';
import { parseOrThrow } from '../utils/validation.js';
import { pagingFields } from '../utils/paging.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import {
  COPY_STATUSES, INSPECTION_OUTCOMES, addCopy, changeCopyStatus, getCopyDetail, getInventorySummary, inspectCopy,
  listCopies, listInspectionQueue, listTitles, updateCopyDetails,
} from '../services/inventoryService.js';
import {
  adjustFine, getIssueDetail, listEvents, listFines, listReservationQueues, markLoanLost, reverseAdjustment, searchIssues,
} from '../services/circulationService.js';
import { getAdminDashboard, getLibrarianDashboard } from '../services/staffDashboardService.js';

const id = (label) => z.coerce.number({ error: `Choose a ${label}.` }).int().positive();
const q = z.string().trim().max(100).optional().transform((v) => v || undefined);
const reason = (min = 3) => z.string({ error: 'A reason is required.' }).trim().min(min, `Give a reason (at least ${min} characters).`).max(500, 'The reason is too long.');
const notes = z.string().trim().max(500, 'Notes must be at most 500 characters.');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD.').refine((v) => !Number.isNaN(Date.parse(v)), 'Enter a valid date.');

const idParam = (label) => z.object({ id: id(label) });

/**
 * Staff API: inventory, return inspection, circulation and dashboards.
 * Permissions come from auth/permissions.js, never from the request. Read access is shared by LIBRARIAN and ADMIN;
 * writes to inventory are LIBRARIAN-only (an administrator manages people, catalogue and settings, not shelves).
 */
export function createStaffRouter() {
  const router = Router();
  router.use(authenticate);

  // ---- Dashboards ----
  router.get('/librarian/dashboard', requirePermission('dashboard:librarian'), async (_req, res) => res.json(await getLibrarianDashboard()));
  router.get('/admin/dashboard', requirePermission('dashboard:admin'), async (_req, res) => res.json(await getAdminDashboard()));

  // ---- Inventory ----
  const inv = Router();
  inv.get('/summary', requirePermission('inventory:read'), async (_req, res) => res.json(await getInventorySummary()));
  inv.get('/titles', requirePermission('inventory:read'), async (req, res) =>
    res.json(await listTitles(parseOrThrow(z.object({ q, ...pagingFields }), req.query))));
  inv.get('/copies', requirePermission('inventory:read'), async (req, res) =>
    res.json(await listCopies(parseOrThrow(
      z.object({ q, status: z.enum(COPY_STATUSES, { error: 'Unknown copy status.' }).optional(), bookId: id('title').optional(), ...pagingFields }), req.query))));
  inv.get('/copies/:id', requirePermission('inventory:read'), async (req, res) =>
    res.json(await getCopyDetail(parseOrThrow(idParam('copy'), req.params).id)));

  const copyBody = {
    conditionNotes: notes.optional(),
    acquiredOn: isoDate.optional(),
  };
  inv.post('/copies', requirePermission('inventory:write'), async (req, res) => {
    const data = parseOrThrow(z.object({
      bookId: id('title'), status: z.enum(['AVAILABLE', 'UNDER_INSPECTION'], { error: 'A new copy starts as AVAILABLE or UNDER_INSPECTION.' }).default('AVAILABLE'), ...copyBody,
    }), req.body);
    const copy = await addCopy(data, req.user.id);
    res.status(201).json({ ...copy, message: `Copy ${copy.copyCode} added.` });
  });
  inv.patch('/copies/:id', requirePermission('inventory:write'), async (req, res) => {
    const { id: copyId } = parseOrThrow(idParam('copy'), req.params);
    const data = parseOrThrow(z.object(copyBody).refine((d) => Object.keys(d).length > 0, 'Nothing to update.'), req.body);
    await updateCopyDetails(copyId, data, req.user.id);
    res.json({ message: 'Copy details updated.' });
  });
  inv.post('/copies/:id/status', requirePermission('inventory:write'), async (req, res) => {
    const { id: copyId } = parseOrThrow(idParam('copy'), req.params);
    const data = parseOrThrow(z.object({
      status: z.enum(['DAMAGED', 'LOST', 'WITHDRAWN', 'UNDER_INSPECTION'], { error: 'Choose DAMAGED, LOST, WITHDRAWN or UNDER_INSPECTION.' }), reason: reason(),
    }), req.body);
    const result = await changeCopyStatus(copyId, data.status, data.reason, req.user.id);
    res.json({ ...result, message: `Status changed to ${data.status.replace('_', ' ').toLowerCase()}.` });
  });
  inv.get('/inspections', requirePermission('inventory:read'), async (_req, res) => res.json(await listInspectionQueue()));
  inv.post('/inspections/:id', requirePermission('inventory:write'), async (req, res) => {
    const { id: copyId } = parseOrThrow(idParam('copy'), req.params);
    const data = parseOrThrow(z.object({
      outcome: z.enum(INSPECTION_OUTCOMES, { error: 'Choose AVAILABLE, DAMAGED or LOST.' }), reason: reason(), conditionNotes: notes.optional(),
    }), req.body);
    const result = await inspectCopy(copyId, data, req.user.id);
    res.json({ ...result, message: `Inspection recorded: copy is now ${data.outcome.toLowerCase()}.` });
  });
  router.use('/inventory', inv);

  // ---- Circulation ----
  const circ = Router();
  circ.get('/issues', requirePermission('circulation:read'), async (req, res) =>
    res.json(await searchIssues(parseOrThrow(z.object({
      q, status: z.enum(['ACTIVE', 'RETURNED', 'LOST']).optional(), overdue: z.enum(['true']).optional().transform((v) => v === 'true'), ...pagingFields }), req.query))));
  circ.get('/issues/:id', requirePermission('circulation:read'), async (req, res) =>
    res.json(await getIssueDetail(parseOrThrow(idParam('loan'), req.params).id)));
  circ.post('/issues/:id/mark-lost', requirePermission('circulation:manage'), async (req, res) => {
    const { id: issueId } = parseOrThrow(idParam('loan'), req.params);
    const data = parseOrThrow(z.object({ reason: reason() }), req.body);
    const result = await markLoanLost(issueId, data.reason, req.user.id);
    res.json({ ...result, message: `Loan marked lost. Fine finalised: ₹${result.fine.amount}.` });
  });
  circ.get('/fines', requirePermission('circulation:read'), async (req, res) =>
    res.json(await listFines(parseOrThrow(z.object({ q, ...pagingFields }), req.query))));
  circ.post('/fines/:id/adjustments', requirePermission('circulation:manage'), async (req, res) => {
    const { id: fineId } = parseOrThrow(idParam('fine'), req.params);
    const data = parseOrThrow(z.object({
      amountDelta: z.number({ error: 'Enter an amount in rupees.' }).refine((v) => v !== 0 && Math.abs(v) <= 100000, 'Enter a non-zero amount up to ₹1,00,000.')
        .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Use at most two decimal places.'),
      reason: reason(5),
    }), req.body);
    res.status(201).json({ ...(await adjustFine(fineId, data, req.user.id)), message: 'Fine adjustment recorded.' });
  });
  circ.post('/fines/:id/adjustments/:adjustmentId/reverse', requirePermission('circulation:manage'), async (req, res) => {
    const { id: fineId, adjustmentId } = parseOrThrow(z.object({ id: id('fine'), adjustmentId: id('adjustment') }), req.params);
    const data = parseOrThrow(z.object({ reason: reason(5) }), req.body);
    res.status(201).json({ ...(await reverseAdjustment(fineId, adjustmentId, data.reason, req.user.id)), message: 'Adjustment reversed with a new correction entry.' });
  });
  circ.get('/reservations', requirePermission('circulation:read'), async (_req, res) => res.json(await listReservationQueues()));
  circ.get('/events', requirePermission('circulation:read'), async (req, res) =>
    res.json(await listEvents(parseOrThrow(z.object({ q, type: z.string().regex(/^[A-Z_]{3,40}$/).optional(), ...pagingFields }), req.query))));
  router.use('/circulation', circ);

  return router;
}
