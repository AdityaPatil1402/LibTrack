import { Book } from './models/Book.js';

/**
 * Creates all typed book collections and the user-interest hash set for one execution.
 *
 * Input: Preprocessed recommendation dataset
 * Output: Book arrays and a Set of interested category IDs
 * Complexity: O(N), where N is the total number of candidate rows
 * Example: createRecommendationDataStructures(dataset).userInterestSet.has('CA000001')
 */
export function createRecommendationDataStructures(dataset) {
  return {
    hasInterests: dataset.interestCategoryIds.length > 0,
    userInterestSet: new Set(dataset.interestCategoryIds),
    recommendationBooks: dataset.recommendationCandidates.map((book) => new Book(book)),
    exploreBooks: dataset.exploreCandidates.map((book) => new Book(book)),
    newlyAddedBooks: dataset.newlyAddedCandidates.map((book) => new Book(book)),
  };
}