export const RECOMMENDATION_CONFIG = Object.freeze({
  interestScore: 50,
  availabilityScore: 20,
  maximumPublicationScore: 30,
  publicationScoreAgeLimitYears: 30,
  topRecommendationCount: 10,
  exploreBookCount: 5,
  newlyAddedBookCount: 5,
});

/**
 * Returns the system year used to score publication recency.
 *
 * Input: None
 * Output: Current year as an integer
 * Complexity: O(1)
 * Example: getCurrentYear() -> 2026
 */
export function getCurrentYear() {
  return new Date().getFullYear();
}