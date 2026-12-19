/**
 * Normalized book record used by the recommendation pipeline.
 *
 * Input: A validated database book row
 * Output: A Book instance with normalized numeric fields and scoring slots
 * Complexity: O(C), where C is the number of category IDs
 * Example: new Book({ id: 'BK000001', title: 'Systems', category_ids: [] })
 */
export class Book {
  constructor(row) {
    this.id = String(row.id);
    this.title = row.title;
    this.author = row.author ?? '';
    this.isbn = row.isbn ?? null;
    this.description = row.description ?? '';
    this.publisher = row.publisher ?? '';
    this.publicationYear = row.publication_year === null ? null : Number(row.publication_year);
    this.edition = row.edition ?? '';
    this.genre = row.genre ?? 'Uncategorised';
    this.genreId = row.genre_id ?? null;
    this.categoryIds = row.category_ids.map(String);
    this.totalCopies = Number(row.total_copies);
    this.availableCopies = Number(row.available_copies);
    this.coverUrl = null;
    this.score = 0;
    this.rank = 0;
  }
}