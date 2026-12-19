import { query } from '../db/pool.js';

const fields = `b.book_id AS id, b.title, b.author, b.isbn,b.description,
  b.publisher_name AS publisher, b.published_year AS publication_year, b.edition,
  (SELECT min(c.category_name) FROM "LibTrack".book_category bc
   JOIN "LibTrack".category c USING (category_id) WHERE bc.book_id = b.book_id) AS genre,
  (SELECT min(c.category_id) FROM "LibTrack".book_category bc
   JOIN "LibTrack".category c USING (category_id) WHERE bc.book_id = b.book_id) AS genre_id,
  (SELECT count(*)::int FROM "LibTrack".inventory i WHERE i.book_id = b.book_id) AS total_copies,
  (SELECT count(*)::int FROM "LibTrack".inventory i WHERE i.book_id = b.book_id AND i.current_status = 'Available') AS available_copies`;
const card = r => ({
  id: r.id, title: r.title, author: r.author, genre: r.genre, isbn: r.isbn,
  coverUrl:null, availableCopies: r.available_copies, totalCopies: r.total_copies,
  isAvailable: r.available_copies > 0
});
const sorts = {
  title: 'lower(b.title), b.book_id',
  author: 'lower(b.author) NULLS LAST, lower(b.title), b.book_id',
  recent: 'b.book_id DESC'
};
const escapeLike = s => s.replace(/[\\%_]/g, ch => '\\' + ch);

export async function searchBooks({ q, authorId, genreId, sort = 'title', page = 1, pageSize = 12 }) {
  const params = [];
  const where = ['TRUE'];
  if (q) {
    params.push('%' + escapeLike(q) + '%');
    const p = '$' + params.length;
    where.push(`(b.title ILIKE ${p} OR b.author ILIKE ${p} OR b.isbn ILIKE ${p})`);
  }
  // The schema stores author names directly on books.
  if (authorId) {
    params.push(authorId);
    where.push('b.author = $' + params.length);
  }
  if (genreId) {
    params.push(genreId);
    where.push(`EXISTS (SELECT 1 FROM "LibTrack".book_category bc WHERE bc.book_id = b.book_id AND bc.category_id = $${params.length})`);
  }
  const clause = where.join(' AND ');
  const count = await query(`SELECT count(*)::int AS n FROM "LibTrack".book b WHERE ${clause}`, params);
  const rows = await query(`SELECT ${fields} FROM "LibTrack".book b WHERE ${clause}
    ORDER BY ${sorts[sort] || sorts.title} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, (page - 1) * pageSize]);
  const total = count.rows[0].n;
  return { items: rows.rows.map(card), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getFilterOptions() {
  const [genres, authors] = await Promise.all([
    query(`SELECT c.category_id AS id, c.category_name AS name, count(DISTINCT bc.book_id)::int AS title_count
      FROM "LibTrack".category c JOIN "LibTrack".book_category bc USING(category_id)
      JOIN "LibTrack".book b USING(book_id)
      GROUP BY c.category_id, c.category_name ORDER BY c.category_name`),
    query(`SELECT b.author AS id, b.author AS name, count(*)::int AS title_count FROM "LibTrack".book b
      WHERE b.author IS NOT NULL
      GROUP BY b.author ORDER BY b.author`)
  ]);
  const map = r => ({ id: r.id, name: r.name, titleCount: r.title_count });
  return { genres: genres.rows.map(map), authors: authors.rows.map(map) };
}

export async function getBookDetails(bookId) {
  const { rows } = await query(`SELECT ${fields} FROM "LibTrack".book b WHERE b.book_id = $1`, [bookId]);
  if (!rows.length) return null;
  const r = rows[0];
  const statuses = await query(`SELECT current_status, count(*)::int AS n FROM "LibTrack".inventory WHERE book_id = $1 GROUP BY current_status`, [bookId]);
  const labels = { Available: 'AVAILABLE', Issued: 'ISSUED', 'On Hold': 'ON_HOLD', Damaged: 'DAMAGED', Lost: 'LOST' };
  const byStatus = Object.fromEntries(statuses.rows.map(x => [labels[x.current_status], x.n]));
  const waiting = await query(`SELECT count(*)::int AS n FROM "LibTrack".libtrack_request WHERE book_id = $1 AND status = 'Pending'`, [bookId]);
  return { ...card(r), authorId: r.author, genreId: r.genre_id, description: r.description,
    publisher: r.publisher, publicationYear: r.publication_year, edition: r.edition,
    
    availability: { availableCopies: r.available_copies, totalCopies: r.total_copies,
      isAvailable: r.available_copies > 0, byStatus, waitingReservations: waiting.rows[0].n } };
}

export async function getRecommendations(userId) {
  const { rows } = await query(`SELECT ${fields},
    (SELECT count(*)::int FROM "LibTrack".libtrack_transaction t
      JOIN "LibTrack".inventory i USING(inventory_id)
      WHERE i.book_id = b.book_id AND t.transaction_type = 'Issue') AS issues
    FROM "LibTrack".book b ORDER BY EXISTS (
      SELECT 1 FROM "LibTrack".book_category bc JOIN "LibTrack".user_interest ui USING(category_id)
      WHERE ui.user_id=$1 AND bc.book_id=b.book_id) DESC,issues DESC,b.title,b.book_id LIMIT 20`,[userId]);
  const sections = [
    { key: 'popular', label: 'Recommended for you', items: rows.slice(0, 5).map(card) },
    { key: 'more', label: 'More to explore', items: rows.slice(5).map(card) }
  ].filter(s => s.items.length);
  return { total: rows.length, sections };
}
