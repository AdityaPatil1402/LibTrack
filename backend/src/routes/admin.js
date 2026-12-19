import { Router } from 'express';
import { z } from 'zod';
import { parseOrThrow } from '../utils/validation.js';
import { pagingFields } from '../utils/paging.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { ASSIGNABLE_ROLES, getUserDetail, listUsers, setUserRole } from '../services/adminUserService.js';
import {
  createBook, getAdminBook, listAdminBooks, listAuthors, listGenres, saveAuthor, saveGenre, updateBook,
} from '../services/adminCatalogueService.js';
import { getSettings, listAuditLogs } from '../services/systemService.js';
import { getReports } from '../services/staffDashboardService.js';

const id = (label) => z.string().trim().min(1).max(10);
const genreId = (label = 'genre') => z.string().trim().min(1).max(10, `Choose a ${label}.`);
const genreIds = z.array(genreId('category')).min(1, 'Choose at least one category.').max(50)
  .refine((values) => new Set(values).size === values.length, 'Remove duplicate categories.');
const q = z.string().trim().max(100).optional().transform((v) => v || undefined);
const reason = z.string({ error: 'A reason is required.' }).trim().min(3, 'Give a reason (at least 3 characters).').max(500, 'The reason is too long.');
const text = (label, max) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max, `${label} must be at most ${max} characters.`);
const optText = (max) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
const boolQuery = z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true'));
const bookFields = {
  title: text('Title', 200),
  genreId: genreId().optional(),
  genreIds: genreIds.optional(),
  isbn: z.string().trim().min(5, 'ISBN is too short.').max(20, 'ISBN is too long.').regex(/^[0-9A-Za-z-]+$/, 'ISBN may contain letters, digits and hyphens only.'),
  description: text('Description', 4000),
  publicationYear: z.coerce.number().int().min(1000).max(2100).nullable().optional().or(z.literal('').transform(() => null)),
  publisher: optText(100),
  edition: optText(20),
};
const authorRef = { authorId: z.string().trim().min(1).max(150).optional(), authorName: text('Author', 120).optional() };
const hasAuthor = (d) => d.authorId || d.authorName;

/** Administrator API. Every route needs a specific permission; every mutation is written to the audit log. */
export function createAdminRouter() {
  const router = Router();
  router.use(authenticate);

  // ---- Users ----
  router.get('/users', requirePermission('users:read'), async (req, res) =>
    res.json(await listUsers(parseOrThrow(z.object({ q, role: z.enum(['STUDENT', 'LIBRARIAN', 'ADMIN']).optional(), active: boolType(), ...pagingFields }), req.query))));
  router.get('/users/:id', requirePermission('users:read'), async (req, res) =>
    res.json(await getUserDetail(parseOrThrow(z.object({ id: id('user') }), req.params).id)));
  router.post('/users/:id/role', requirePermission('users:manage'), async (req, res) => {
    const { id: userId } = parseOrThrow(z.object({ id: id('user') }), req.params);
    const data = parseOrThrow(z.object({ role: z.enum(ASSIGNABLE_ROLES, { error: 'Role must be STUDENT or LIBRARIAN.' }), reason }), req.body);
    const result = await setUserRole(userId, data.role, data.reason, req.user, req.ip);
    res.json({ ...result, message: `Role changed to ${data.role.toLowerCase()}.` });
  });

  // ---- Catalogue ----
  router.get('/catalogue/books', requirePermission('catalogue:write'), async (req, res) =>
    res.json(await listAdminBooks(parseOrThrow(z.object({ q, genreId: genreId().optional(), state: z.enum(['active', 'archived']).optional(), ...pagingFields }), req.query))));
  router.get('/catalogue/books/:id', requirePermission('catalogue:write'), async (req, res) =>
    res.json({ book: await getAdminBook(parseOrThrow(z.object({ id: id('title') }), req.params).id) }));
  router.post('/catalogue/books', requirePermission('catalogue:write'), async (req, res) => {
    const schema = z.object({ ...bookFields, ...authorRef, isbn: bookFields.isbn.optional(), prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,8}$/, 'Prefix must be 3-8 letters or digits.').optional(),
       })
      .refine((data) => Boolean(data.genreId || data.genreIds?.length), { message: 'Choose at least one category.', path: ['genreIds'] })
      .refine(hasAuthor, { message: 'Choose or enter an author.', path: ['authorName'] });
    const book = await createBook(parseOrThrow(schema, req.body), req.user, req.ip);
    res.status(201).json({ ...book, message: 'Title created. Add physical copies from Inventory.' });
  });
  router.patch('/catalogue/books/:id', requirePermission('catalogue:write'), async (req, res) => {
    const { id: bookId } = parseOrThrow(z.object({ id: id('title') }), req.params);
    if (req.body && Object.hasOwn(req.body, 'prefix')) {
      return res.status(400).json({ error: 'The copy-ID prefix cannot be changed once a title exists.', code: 'PREFIX_PERMANENT', fieldErrors: { prefix: 'Cannot be changed.' } });
    }
    const data = parseOrThrow(z.object({ ...bookFields, ...authorRef }).partial(), req.body);
    const result = await updateBook(bookId, data, req.user, req.ip);
    return res.json({ ...result, message: result.changed.length ? 'Title updated.' : 'Nothing changed.' });
  });
  router.get('/catalogue/genres', requirePermission('catalogue:write'), async (_req, res) => res.json(await listGenres()));
  router.post('/catalogue/genres', requirePermission('catalogue:write'), async (req, res) =>
    res.status(201).json({ genre: await saveGenre(null, parseOrThrow(z.object({ name: text('Name', 50) }), req.body).name, req.user, req.ip), message: 'Genre created.' }));
  router.patch('/catalogue/genres/:id', requirePermission('catalogue:write'), async (req, res) =>
    res.json({ genre: await saveGenre(parseOrThrow(z.object({ id: genreId() }), req.params).id, parseOrThrow(z.object({ name: text('Name', 50) }), req.body).name, req.user, req.ip), message: 'Genre renamed.' }));
  router.get('/catalogue/authors', requirePermission('catalogue:write'), async (req, res) =>
    res.json(await listAuthors(parseOrThrow(z.object({ q, ...pagingFields }), req.query))));
  router.patch('/catalogue/authors/:id', requirePermission('catalogue:write'), async (req, res) =>
    res.json({ author: await saveAuthor(parseOrThrow(z.object({ id: z.string().trim().min(1).max(150) }), req.params).id, parseOrThrow(z.object({ name: text('Name', 120) }), req.body).name, req.user, req.ip), message: 'Author renamed.' }));

  // ---- System ----
  router.get('/settings', requirePermission('system:config'), async (_req, res) => res.json(await getSettings()));
  router.get('/audit', requirePermission('audit:read'), async (req, res) =>
    res.json(await listAuditLogs(parseOrThrow(z.object({
      category: z.enum(['CIRCULATION','REQUEST','NOTIFICATION']).optional(), action: z.string().regex(/^[A-Z_]{3,40}$/).optional(), q, ...pagingFields }), req.query))));
  router.get('/reports', requirePermission('reports:read'), async (_req, res) => res.json(await getReports()));

  return router;
}

function boolType() { return boolQuery; }
