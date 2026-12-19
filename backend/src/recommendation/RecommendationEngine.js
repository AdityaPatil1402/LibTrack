import { HttpError } from '../utils/httpError.js';
import { buildErrorResponse } from './RecommendationResponse.js';
import { executeRecommendationPipeline } from './RecommendationPipeline.js';

/**
 * Sole public entry point for recommendation generation.
 *
 * Input: Authenticated user recommendation request
 * Output: Completed recommendation response
 * Complexity: O(B log B), where B is the number of matching candidate books
 * Example: await RecommendationEngine.execute({ userId: 'US000001' }) -> response
 */
export class RecommendationEngine {
  static async execute(request) {
    try {
      return await executeRecommendationPipeline(request);
    } catch (error) {
      console.error('[Recommendation Engine] Execution Failed:', error);
      if (error instanceof HttpError) throw error;
      const response = buildErrorResponse(error);
      throw new HttpError(500, response.error, { code: response.code });
    }
  }
}