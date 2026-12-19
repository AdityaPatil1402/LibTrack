import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { pageInfo, escapeLike } from '../utils/paging.js';

const fields = `b.book_id AS id,b.title,b.author,b.isbn,b.description,b.publisher_name AS publisher,
 b.published_year AS publication_year,b.edition,
 (SELECT min(category_id) FROM "LibTrack".book_category WHERE book_id=b.book_id) AS genre_id,
 (SELECT array_agg(category_id ORDER BY category_id) FROM "LibTrack".book_category WHERE book_id=b.book_id) AS genre_ids,
 (SELECT string_agg(c.category_name, ', ' ORDER BY c.category_name)
   FROM "LibTrack".book_category bc JOIN "LibTrack".category c USING(category_id)
   WHERE bc.book_id=b.book_id) AS genre,
 (SELECT count(*)::int FROM "LibTrack".inventory WHERE book_id=b.book_id) AS copies`;
const map = r => ({id:r.id,title:r.title,author:r.author,authorId:r.author,genre:r.genre,genreId:r.genre_id,genreIds:r.genre_ids ?? [],
 isbn:r.isbn,description:r.description,publisher:r.publisher,publicationYear:r.publication_year,
 edition:r.edition,copies:r.copies});
export async function listAdminBooks({state,q,genreId,page=1,pageSize=12}) {
 const params=[q ? '%'+escapeLike(q)+'%' : null,genreId ?? null];
 const where=`WHERE ($1::text IS NULL OR b.title ILIKE $1 OR b.author ILIKE $1 OR b.isbn ILIKE $1)
 AND ($2::text IS NULL OR EXISTS(SELECT 1 FROM "LibTrack".book_category bc WHERE bc.book_id=b.book_id AND bc.category_id=$2))`;
 const {rows:n}=await query('SELECT count(*)::int AS n FROM "LibTrack".book b '+where,params);
 const {rows}=await query(`SELECT ${fields} FROM "LibTrack".book b ${where} ORDER BY b.title LIMIT $3 OFFSET $4`,[...params,pageSize,(page-1)*pageSize]);
 return {books:rows.map(map),...pageInfo(n[0].n,page,pageSize)};
}
export async function getAdminBook(id) {
 const {rows}=await query(`SELECT ${fields} FROM "LibTrack".book b WHERE b.book_id=$1`,[id]);
 if(!rows.length) throw new HttpError(404,'Title not found.');
 return map(rows[0]);
}
export async function createBook(d) {
 const selectedGenreIds = d.genreIds ?? (d.genreId ? [d.genreId] : []);
 return withTransaction(async db=>{
  const {rows:[b]}=await db.query(`INSERT INTO "LibTrack".book(title,author,isbn,description,publisher_name,published_year,edition)
   VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING book_id`,
   [d.title,d.authorName ?? d.authorId,d.isbn ?? null,d.description ?? null,d.publisher ?? null,d.publicationYear ?? null,d.edition ?? null]);
  await db.query(`INSERT INTO "LibTrack".book_category(book_id,category_id)
   SELECT $1, selected.category_id FROM unnest($2::varchar[]) AS selected(category_id)`,[b.book_id,selectedGenreIds]);
  return {id:b.book_id};
 });
}
export async function updateBook(id,d) {
 const selectedGenreIds = d.genreIds ?? (d.genreId ? [d.genreId] : undefined);
 return withTransaction(async db=>{
  const {rowCount}=await db.query(`UPDATE "LibTrack".book SET title=coalesce($2,title),
   author=coalesce($3,author), isbn=coalesce($4,isbn), description=coalesce($5,description),
   publisher_name=coalesce($6,publisher_name),published_year=coalesce($7,published_year),edition=coalesce($8,edition)
   WHERE book_id=$1`,[id,d.title,d.authorName ?? d.authorId,d.isbn,d.description,d.publisher,d.publicationYear,d.edition]);
  if(!rowCount) throw new HttpError(404,'Title not found.');
  if(selectedGenreIds !== undefined) {
    await db.query('DELETE FROM "LibTrack".book_category WHERE book_id=$1',[id]);
    await db.query(`INSERT INTO "LibTrack".book_category(book_id,category_id)
      SELECT $1, selected.category_id FROM unnest($2::varchar[]) AS selected(category_id)`,[id,selectedGenreIds]);
  }
  return {id,changed:Object.keys(d)};
 });
}
export async function listGenres() {
 const {rows}=await query('SELECT category_id AS id,category_name AS name,(SELECT count(*) FROM "LibTrack".book_category bc WHERE bc.category_id=c.category_id) AS books FROM "LibTrack".category c ORDER BY category_name');
 return {genres:rows};
}
export async function listAuthors({q,page=1,pageSize=12}) {
 const {rows}=await query(`SELECT author AS id,author AS name,count(*) AS books,count(*) OVER() AS total FROM "LibTrack".book
 WHERE author IS NOT NULL AND ($1::text IS NULL OR author ILIKE $1) GROUP BY author ORDER BY author LIMIT $2 OFFSET $3`,
 [q ? '%'+escapeLike(q)+'%' : null,pageSize,(page-1)*pageSize]);
 return {authors:rows,...pageInfo(rows[0]?.total ?? 0,page,pageSize)};
}
export async function saveGenre(id,name) {
 const {rows}=id
 ? await query('UPDATE "LibTrack".category SET category_name=$2 WHERE category_id=$1 RETURNING category_id AS id,category_name AS name',[id,name])
 : await query('INSERT INTO "LibTrack".category(category_name) VALUES($1) RETURNING category_id AS id,category_name AS name',[name]);
 return rows[0];
}
export async function saveAuthor(id,name) {
 const result=await query('UPDATE "LibTrack".book SET author=$2 WHERE author=$1',[id,name]);
 if(!result.rowCount) throw new HttpError(404,'Author not found.');
 return {id:name,name,books:result.rowCount};
}
