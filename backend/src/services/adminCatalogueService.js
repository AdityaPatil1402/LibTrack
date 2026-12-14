import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';
import { recordAudit } from './auditService.js';

const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const run = (client) => (t, p) => client.query(t, p);

const toBook = (r) => ({
  id: r.id, title: r.title, author: r.author, authorId: r.author_id, genre: r.genre, genreId: r.genre_id, isbn: r.isbn, isbnIsDemo: r.isbn_is_demo,
  description: r.description, publicationYear: r.publication_year, pageCount: r.page_count, language: r.language, publisher: r.publisher,
  edition: r.edition, coverUrl: r.cover_url, prefix: r.copy_code_prefix, isCurated: r.is_curated, isArchived: r.is_archived, archivedAt: r.archived_at,
  createdAt: r.created_at, copies: r.copies, activeLoans: r.active_loans,
});
const BOOK_SELECT = `
  SELECT b.*, a.name AS author, g.name AS genre,
         (SELECT count(*)::int FROM book_copies c WHERE c.book_id = b.id) AS copies,
         (SELECT count(*)::int FROM issues i WHERE i.book_id = b.id AND i.status = 'ACTIVE') AS active_loans
    FROM books b JOIN authors a ON a.id = b.author_id JOIN genres g ON g.id = b.genre_id`;

export async function listAdminBooks({ q, genreId, state, page, pageSize }) {
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where.push(`(b.title ILIKE $${params.length} OR a.name ILIKE $${params.length} OR b.isbn ILIKE $${params.length})`);
  }
  if (genreId) { params.push(genreId); where.push(`b.genre_id = $${params.length}`); }
  if (state === 'archived') where.push('b.is_archived');
  if (state === 'active') where.push('NOT b.is_archived');
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM books b JOIN authors a ON a.id = b.author_id ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(`${BOOK_SELECT} ${clause} ORDER BY lower(b.title), b.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { books: rows.map(toBook), ...pageInfo(count[0].n, page, pageSize) };
}

export async function getAdminBook(id) {
  const { rows } = await query(`${BOOK_SELECT} WHERE b.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'That title could not be found.', { code: 'BOOK_NOT_FOUND' });
  return toBook(rows[0]);
}

async function resolveAuthor(client, { authorId, authorName }) {
  if (authorId) {
    const { rows } = await client.query('SELECT id FROM authors WHERE id = $1', [authorId]);
    if (!rows[0]) throw new HttpError(400, 'Choose an existing author.', { code: 'VALIDATION', fieldErrors: { authorId: 'Choose an existing author.' } });
    return authorId;
  }
  const name = authorName.trim();
  const { rows } = await client.query('SELECT id FROM authors WHERE lower(name) = lower($1)', [name]);
  if (rows[0]) return rows[0].id;
  return (await client.query('INSERT INTO authors (name) VALUES ($1) RETURNING id', [name])).rows[0].id;
}

async function generatePrefix(client, title) {
  const letters = title.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = (letters + 'XXX').slice(0, 4);
  for (let n = 0; n < 100; n += 1) {
    const candidate = n === 0 ? base : `${base}${n}`;
    const { rowCount } = await client.query('SELECT 1 FROM books WHERE copy_code_prefix = $1', [candidate]);
    if (rowCount === 0) return candidate;
  }
  throw new HttpError(409, 'Could not generate a unique copy-ID prefix; enter one manually.', { code: 'PREFIX_UNAVAILABLE' });
}

function translateUnique(err) {
  if (err?.code === '23505') {
    const map = {
      books_title_author_uq: ['title', 'This author already has a title with this name.'],
      books_isbn_key: ['isbn', 'This ISBN is already used by another title.'],
      books_copy_code_prefix_key: ['prefix', 'This copy-ID prefix is already used.'],
    };
    const [field, msg] = map[err.constraint] ?? ['title', 'This title already exists.'];
    throw new HttpError(409, msg, { code: 'DUPLICATE', fieldErrors: { [field]: msg } });
  }
  throw err;
}

export async function createBook(data, actor, ip) {
  try {
    return await withTransaction(async (client) => {
      const authorId = await resolveAuthor(client, data);
      const prefix = data.prefix ?? (await generatePrefix(client, data.title));
      const isbn = data.isbn ?? `DEMO-ISBN-A${Date.now().toString(36).toUpperCase()}`;
      const { rows } = await client.query(
        `INSERT INTO books (title, author_id, genre_id, isbn, isbn_is_demo, description, publication_year, page_count, language,
                            publisher, edition, cover_url, copy_code_prefix, is_curated)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [data.title, authorId, data.genreId, isbn, data.isbn == null, data.description, data.publicationYear ?? null, data.pageCount ?? null,
         data.language ?? 'English', data.publisher ?? null, data.edition ?? null, data.coverUrl ?? null, prefix, data.isCurated ?? false]);
      await recordAudit({ category: 'CATALOGUE', action: 'BOOK_CREATED', actorUserId: actor.id, targetType: 'BOOK', targetId: rows[0].id,
        details: { title: data.title, isbn, prefix }, ip }, run(client));
      return { id: rows[0].id };
    });
  } catch (err) {
    return translateUnique(err);
  }
}

const FIELD_COLUMNS = { title: 'title', genreId: 'genre_id', isbn: 'isbn', description: 'description', publicationYear: 'publication_year',
  pageCount: 'page_count', language: 'language', publisher: 'publisher', edition: 'edition', coverUrl: 'cover_url', isCurated: 'is_curated' };

/** Updates catalogue metadata only. The copy-ID prefix is fixed once created (existing copy codes depend on it). */
export async function updateBook(id, data, actor, ip) {
  try {
    return await withTransaction(async (client) => {
      const { rows: before } = await client.query('SELECT * FROM books WHERE id = $1 FOR UPDATE', [id]);
      if (!before[0]) throw new HttpError(404, 'That title could not be found.', { code: 'BOOK_NOT_FOUND' });
      const sets = [];
      const params = [id];
      const diff = {};
      const add = (col, key, value) => {
        const prev = before[0][col];
        if (String(prev ?? null) === String(value ?? null)) return;
        params.push(value ?? null);
        sets.push(`${col} = $${params.length}`);
        diff[key] = { from: prev ?? null, to: value ?? null };
      };
      for (const [key, col] of Object.entries(FIELD_COLUMNS)) if (key in data) add(col, key, data[key]);
      if ('isbn' in data && data.isbn !== before[0].isbn) { params.push(false); sets.push(`isbn_is_demo = $${params.length}`); }
      if (data.authorId || data.authorName) {
        add('author_id', 'authorId', await resolveAuthor(client, data));
      }
      if (sets.length === 0) return { id, changed: [] };
      await client.query(`UPDATE books SET ${sets.join(', ')} WHERE id = $1`, params);
      await recordAudit({ category: 'CATALOGUE', action: 'BOOK_UPDATED', actorUserId: actor.id, targetType: 'BOOK', targetId: id,
        details: { title: before[0].title, changes: diff }, ip }, run(client));
      return { id, changed: Object.keys(diff) };
    });
  } catch (err) {
    return translateUnique(err);
  }
}

export async function setBookArchived(id, archived, reason, actor, ip) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT id, title, is_archived FROM books WHERE id = $1 FOR UPDATE', [id]);
    if (!rows[0]) throw new HttpError(404, 'That title could not be found.', { code: 'BOOK_NOT_FOUND' });
    if (rows[0].is_archived === archived) throw new HttpError(409, archived ? 'This title is already archived.' : 'This title is not archived.', { code: 'NO_CHANGE' });
    await client.query('UPDATE books SET is_archived = $2, archived_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1', [id, archived]);
    await recordAudit({ category: 'CATALOGUE', action: archived ? 'BOOK_ARCHIVED' : 'BOOK_RESTORED', actorUserId: actor.id, targetType: 'BOOK', targetId: id,
      details: { title: rows[0].title, reason }, ip }, run(client));
    return { id, isArchived: archived };
  });
}

// ---- Genres and authors (create and rename only: nothing that books reference is ever deleted) ----
export async function listGenres() {
  const { rows } = await query(`SELECT g.id, g.name, count(b.id)::int AS books FROM genres g LEFT JOIN books b ON b.genre_id = g.id GROUP BY g.id ORDER BY g.name`);
  return { genres: rows };
}
export async function listAuthors({ q, page, pageSize }) {
  const params = [];
  let clause = '';
  if (q) { params.push(`%${escapeLike(q)}%`); clause = 'WHERE a.name ILIKE $1'; }
  const { rows: count } = await query(`SELECT count(*)::int AS n FROM authors a ${clause}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT a.id, a.name, count(b.id)::int AS books FROM authors a LEFT JOIN books b ON b.author_id = a.id ${clause}
      GROUP BY a.id ORDER BY lower(a.name) LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { authors: rows, ...pageInfo(count[0].n, page, pageSize) };
}

async function saveNamed(table, id, name, actor, ip, label) {
  try {
    return await withTransaction(async (client) => {
      let row;
      if (id) {
        const { rows: before } = await client.query(`SELECT name FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
        if (!before[0]) throw new HttpError(404, `That ${label} could not be found.`, { code: 'NOT_FOUND' });
        const sql = table === 'genres' ? 'UPDATE genres SET name = $2, slug = $3 WHERE id = $1 RETURNING id, name' : 'UPDATE authors SET name = $2 WHERE id = $1 RETURNING id, name';
        row = (await client.query(sql, table === 'genres' ? [id, name, slugify(name)] : [id, name])).rows[0];
        await recordAudit({ category: 'CATALOGUE', action: `${label.toUpperCase()}_RENAMED`, actorUserId: actor.id, targetType: label.toUpperCase(), targetId: id, details: { from: before[0].name, to: name }, ip }, run(client));
      } else {
        const sql = table === 'genres' ? 'INSERT INTO genres (name, slug) VALUES ($1, $2) RETURNING id, name' : 'INSERT INTO authors (name) VALUES ($1) RETURNING id, name';
        row = (await client.query(sql, table === 'genres' ? [name, slugify(name)] : [name])).rows[0];
        await recordAudit({ category: 'CATALOGUE', action: `${label.toUpperCase()}_CREATED`, actorUserId: actor.id, targetType: label.toUpperCase(), targetId: row.id, details: { name }, ip }, run(client));
      }
      return row;
    });
  } catch (err) {
    if (err?.code === '23505') throw new HttpError(409, `A ${label} with this name already exists.`, { code: 'DUPLICATE', fieldErrors: { name: `A ${label} with this name already exists.` } });
    throw err;
  }
}
export const saveGenre = (id, name, actor, ip) => saveNamed('genres', id, name, actor, ip, 'genre');
export const saveAuthor = (id, name, actor, ip) => saveNamed('authors', id, name, actor, ip, 'author');
