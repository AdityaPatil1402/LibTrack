/**
 * Removes repeated book rows while preserving their first-seen order.
 *
 * Input: Array of database book rows
 * Output: Array containing one row per book ID
 * Complexity: O(N)
 * Example: removeDuplicateBooks([bookA, bookA]) -> [bookA]
 */
export function removeDuplicateBooks(books) {
  const uniqueBooks = new Map();
  for (const book of books) {
    if (!uniqueBooks.has(book.id)) uniqueBooks.set(book.id, book);
  }
  return [...uniqueBooks.values()];
}

/**
 * Normalizes category IDs to unique trimmed strings for set-based matching.
 *
 * Input: Array of database book rows
 * Output: New rows with normalized category_ids
 * Complexity: O(N * C), where C is the average category count per book
 * Example: normalizeCategories([{ category_ids: ['1', '1'] }]) -> [{ category_ids: ['1'] }]
 */
export function normalizeCategories(books) {
  return books.map((book) => ({
    ...book,
    category_ids: [...new Set(book.category_ids.map((id) => String(id).trim()).filter(Boolean))],
  }));
}

/**
 * Cleans every candidate collection before structures or scores are created.
 *
 * Input: Validated recommendation dataset
 * Output: Dataset with deduplicated books and normalized interests/categories
 * Complexity: O(N * C)
 * Example: preprocessRecommendationDataset(dataset) -> normalized dataset
 */
export function preprocessRecommendationDataset(dataset) {
  const preprocessBooks = (books) => removeDuplicateBooks(normalizeCategories(books));
  return {
    ...dataset,
    interestCategoryIds: [...new Set(dataset.interestCategoryIds.map((id) => String(id).trim()).filter(Boolean))],
    recommendationCandidates: preprocessBooks(dataset.recommendationCandidates),
    exploreCandidates: preprocessBooks(dataset.exploreCandidates),
    newlyAddedCandidates: preprocessBooks(dataset.newlyAddedCandidates),
  };
}