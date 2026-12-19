import { HttpError } from '../utils/httpError.js';

/**
 * Validates the authenticated recommendation request.
 *
 * Input: Request object containing userId
 * Output: A trimmed request with a valid userId
 * Complexity: O(1)
 * Example: validateRecommendationRequest({ userId: 'US000001' })
 */
export function validateRecommendationRequest(request) {
  const userId = typeof request?.userId === 'string' ? request.userId.trim() : '';
  if (!userId || userId.length > 10) {
    throw new HttpError(400, 'A valid user ID is required for recommendations.', {
      code: 'INVALID_RECOMMENDATION_REQUEST',
    });
  }
  return { userId };
}

/**
 * Verifies that every dataset collection and book row has the fields required downstream.
 *
 * Input: Raw recommendation dataset
 * Output: The same dataset when valid
 * Complexity: O(N), where N is the total number of candidate rows
 * Example: validateRecommendationDataset(dataset) -> dataset
 */
export function validateRecommendationDataset(dataset) {
  const collections = [
    dataset?.interestCategoryIds,
    dataset?.recommendationCandidates,
    dataset?.exploreCandidates,
    dataset?.newlyAddedCandidates,
  ];
  if (collections.some((collection) => !Array.isArray(collection))) {
    throw new Error('Recommendation data must contain all candidate collections.');
  }

  for (const book of collections.slice(1).flat()) {
    if (!book || typeof book.id !== 'string' || !book.id || typeof book.title !== 'string' || !book.title) {
      throw new Error('Recommendation data contains a book without a valid ID or title.');
    }
    if (!Array.isArray(book.category_ids) || !Number.isFinite(Number(book.total_copies)) || !Number.isFinite(Number(book.available_copies))) {
      throw new Error(`Recommendation data for book ${book.id} is incomplete.`);
    }
  }
  return dataset;
}