import { RECOMMENDATION_CONFIG } from './RecommendationConfig.js';

/**
 * Scores a book by the fraction of the user's selected categories it matches.
 *
 * Input: Book and Set of user-interest category IDs
 * Output: Percentage match multiplied by the configured interest weight
 * Complexity: O(C), where C is the book's category count
 * Example: two matches among three selected interests -> 40
 */
export function calculateInterestScore(book, userInterestSet) {
  if (userInterestSet.size === 0) return 0;
  const matchCount = book.categoryIds.filter((categoryId) => userInterestSet.has(categoryId)).length;
  return Number(((matchCount / userInterestSet.size) * RECOMMENDATION_CONFIG.scoreScale * RECOMMENDATION_CONFIG.interestWeight).toFixed(2));
}

/**
 * Normalizes available copies against the maximum among recommendation candidates.
 *
 * Input: Book and maximum available-copy count for this candidate set
 * Output: Normalized availability percentage multiplied by its configured weight
 * Complexity: O(1)
 * Example: five available out of a maximum of ten -> 12.5
 */
export function calculateAvailabilityScore(book, maxAvailableCopies) {
  if (maxAvailableCopies <= 0) return 0;
  const availableCopies = Math.min(book.availableCopies, maxAvailableCopies);
  return Number(((availableCopies / maxAvailableCopies) * RECOMMENDATION_CONFIG.scoreScale * RECOMMENDATION_CONFIG.availabilityWeight).toFixed(2));
}

/**
 * Normalizes a publication year between the oldest and newest candidate years.
 *
 * Input: Book, minimum candidate publication year, and maximum candidate publication year
 * Output: Normalized publication-year percentage multiplied by its configured weight
 * Complexity: O(1)
 * Example: year 2024 in a 2020-2025 range -> 12
 */
export function calculatePublicationScore(book, minPublicationYear, maxPublicationYear) {
  if (!Number.isFinite(book.publicationYear) || !Number.isFinite(minPublicationYear) || !Number.isFinite(maxPublicationYear)) return 0;
  if (maxPublicationYear === minPublicationYear) {
    return Number((RECOMMENDATION_CONFIG.scoreScale * RECOMMENDATION_CONFIG.publicationYearWeight).toFixed(2));
  }
  const yearRange = maxPublicationYear - minPublicationYear;
  const normalizedYear = (book.publicationYear - minPublicationYear) / yearRange;
  return Number((normalizedYear * RECOMMENDATION_CONFIG.scoreScale * RECOMMENDATION_CONFIG.publicationYearWeight).toFixed(2));
}

/**
 * Combines interest, availability, and publication recency scores for one book.
 *
 * Input: Book, user-interest Set, and candidate-set normalization values
 * Output: Final recommendation score rounded to the nearest whole number
 * Complexity: O(C), where C is the book's category count
 * Example: calculateFinalRecommendationScore(book, interests, ranges) -> 65
 */
export function calculateFinalRecommendationScore(book, userInterestSet, normalization) {
  const weightedScore = calculateInterestScore(book, userInterestSet) +
    calculateAvailabilityScore(book, normalization.maxAvailableCopies) +
    calculatePublicationScore(book, normalization.minPublicationYear, normalization.maxPublicationYear);
  return Math.round(weightedScore);
}