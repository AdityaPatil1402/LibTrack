import { getCurrentYear, RECOMMENDATION_CONFIG } from './RecommendationConfig.js';

/**
 * Scores a book according to overlap with the user's selected categories.
 *
 * Input: Book and Set of user-interest category IDs
 * Output: Configured interest score when any category matches, otherwise zero
 * Complexity: O(C), where C is the book's category count
 * Example: calculateInterestScore(book, new Set(['CA000001'])) -> 50
 */
export function calculateInterestScore(book, userInterestSet) {
  return book.categoryIds.some((categoryId) => userInterestSet.has(categoryId))
    ? RECOMMENDATION_CONFIG.interestScore
    : 0;
}

/**
 * Rewards books that currently have copies available to borrow.
 *
 * Input: Book
 * Output: Configured availability score or zero
 * Complexity: O(1)
 * Example: calculateAvailabilityScore({ availableCopies: 2 }) -> 20
 */
export function calculateAvailabilityScore(book) {
  return book.availableCopies > 0 ? RECOMMENDATION_CONFIG.availabilityScore : 0;
}

/**
 * Scores publication recency with a linear decay to the configured age limit.
 *
 * Input: Book with publicationYear
 * Output: Integer score between zero and the configured maximum
 * Complexity: O(1)
 * Example: calculatePublicationScore({ publicationYear: getCurrentYear() }) -> 30
 */
export function calculatePublicationScore(book) {
  if (!Number.isFinite(book.publicationYear)) return 0;
  const ageYears = Math.max(0, getCurrentYear() - book.publicationYear);
  const remainingLifetime = Math.max(0, RECOMMENDATION_CONFIG.publicationScoreAgeLimitYears - ageYears);
  return Math.round(
    RECOMMENDATION_CONFIG.maximumPublicationScore *
      remainingLifetime /
      RECOMMENDATION_CONFIG.publicationScoreAgeLimitYears
  );
}

/**
 * Combines interest, availability, and publication recency scores for one book.
 *
 * Input: Book and Set of user-interest category IDs
 * Output: Final numeric recommendation score
 * Complexity: O(C), where C is the book's category count
 * Example: calculateFinalRecommendationScore(book, interests) -> 85
 */
export function calculateFinalRecommendationScore(book, userInterestSet) {
  return calculateInterestScore(book, userInterestSet) +
    calculateAvailabilityScore(book) +
    calculatePublicationScore(book);
}