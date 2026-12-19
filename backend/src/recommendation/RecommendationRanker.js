import { quickSort } from './algorithms/QuickSort.js';

/**
 * Sorts books by descending score, then title and ID for deterministic ties.
 *
 * Input: Array of scored Book instances
 * Output: The same array sorted in recommendation order
 * Complexity: Average O(N log N)
 * Example: sortBooksByRecommendationScore(books) -> books
 */
export function sortBooksByRecommendationScore(books) {
  return quickSort(books, (left, right) => {
    if (left.score !== right.score) return right.score - left.score;
    const titleOrder = left.title.localeCompare(right.title, undefined, { sensitivity: 'base' });
    return titleOrder || left.id.localeCompare(right.id);
  });
}

/**
 * Assigns a one-based rank to each already sorted book.
 *
 * Input: Sorted array of Book instances
 * Output: The same books with rank values assigned
 * Complexity: O(N)
 * Example: assignRanks(sortedBooks)[0].rank -> 1
 */
export function assignRanks(books) {
  for (let index = 0; index < books.length; index += 1) {
    books[index].rank = index + 1;
  }
  return books;
}