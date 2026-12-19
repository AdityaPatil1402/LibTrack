export const RECOMMENDATION_CONFIG = Object.freeze({
  scoreScale: 100,
  interestWeight: 0.6,
  availabilityWeight: 0.25,
  publicationYearWeight: 0.15,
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