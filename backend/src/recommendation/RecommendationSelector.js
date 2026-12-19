import { RECOMMENDATION_CONFIG } from './RecommendationConfig.js';

/**
 * Selects the highest-ranked books up to the configured top-N limit.
 *
 * Input: Sorted and ranked Book array; optional maximum count
 * Output: New array containing at most the requested number of books
 * Complexity: O(K), where K is the selected count
 * Example: selectTopRecommendations(sortedBooks).length <= 10
 */
export function selectTopRecommendations(books, limit = RECOMMENDATION_CONFIG.topRecommendationCount) {
  return books.slice(0, limit);
}