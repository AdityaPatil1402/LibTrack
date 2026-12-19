import { performance } from 'node:perf_hooks';
import { query } from '../db/pool.js';
import { RECOMMENDATION_CONFIG } from './RecommendationConfig.js';
import { createRecommendationDataStructures } from './RecommendationDataStructures.js';
import { preprocessRecommendationDataset } from './RecommendationPreprocessor.js';
import { calculateFinalRecommendationScore } from './RecommendationScorer.js';
import { assignRanks, sortBooksByRecommendationScore } from './RecommendationRanker.js';
import { selectTopRecommendations } from './RecommendationSelector.js';
import { validateRecommendationDataset, validateRecommendationRequest } from './RecommendationValidator.js';
import { buildEmptyResponse, buildSuccessResponse } from './RecommendationResponse.js';

const BOOK_FIELDS = `b.book_id AS id, b.title, b.author, b.isbn, b.description,
  b.publisher_name AS publisher, b.published_year AS publication_year, b.edition,
  (SELECT min(c.category_name) FROM "LibTrack".book_category bc
   JOIN "LibTrack".category c USING(category_id) WHERE bc.book_id = b.book_id) AS genre,
  (SELECT min(bc.category_id) FROM "LibTrack".book_category bc
   WHERE bc.book_id = b.book_id) AS genre_id,
  COALESCE((SELECT array_agg(DISTINCT bc.category_id ORDER BY bc.category_id)
    FROM "LibTrack".book_category bc WHERE bc.book_id = b.book_id), ARRAY[]::varchar[]) AS category_ids,
  (SELECT count(*)::int FROM "LibTrack".inventory i WHERE i.book_id = b.book_id) AS total_copies,
  (SELECT count(*)::int FROM "LibTrack".inventory i
    WHERE i.book_id = b.book_id AND i.current_status = 'Available') AS available_copies`;

/**
 * Fetches a user's interests and all three candidate groups from the catalogue database.
 *
 * Input: Validated user ID
 * Output: Raw interest, personalized, random, and newest book rows
 * Complexity: O(B + C), where B is catalogue size and C is selected candidate count
 * Example: await fetchCandidateDataset('US000001') -> dataset
 */
export async function fetchCandidateDataset(userId) {
  const { rows: interestRows } = await query(
    `SELECT category_id FROM "LibTrack".user_interest WHERE user_id = $1 ORDER BY category_id`,
    [userId]
  );
  const interestCategoryIds = interestRows.map((row) => row.category_id);
  const [recommendationResult, exploreResult, newestResult] = await Promise.all([
    interestCategoryIds.length > 0
      ? query(`SELECT ${BOOK_FIELDS} FROM "LibTrack".book b
          WHERE EXISTS (
            SELECT 1 FROM "LibTrack".book_category bc
            WHERE bc.book_id = b.book_id AND bc.category_id = ANY($1::varchar[])
          )`, [interestCategoryIds])
      : Promise.resolve({ rows: [] }),
    query(`SELECT ${BOOK_FIELDS} FROM "LibTrack".book b
      ORDER BY random() LIMIT $1`, [RECOMMENDATION_CONFIG.exploreBookCount]),
    query(`SELECT ${BOOK_FIELDS} FROM "LibTrack".book b
      ORDER BY b.book_id DESC LIMIT $1`, [RECOMMENDATION_CONFIG.newlyAddedBookCount]),
  ]);

  return {
    userId,
    interestCategoryIds,
    recommendationCandidates: recommendationResult.rows,
    exploreCandidates: exploreResult.rows,
    newlyAddedCandidates: newestResult.rows,
  };
}

/**
 * Calculates and stores the final score on every personalized candidate.
 *
 * Input: Recommendation Book array and user-interest Set
 * Output: The same array with scores assigned
 * Complexity: O(N * C), where C is average categories per book
 * Example: calculateRecommendationScores(books, interests)[0].score -> 85
 */
export function calculateRecommendationScores(books, userInterestSet, normalization) {
  for (const book of books) {
    book.score = calculateFinalRecommendationScore(book, userInterestSet, normalization);
  }
  return books;
}

/**
 * Counts book rows represented by a stage result for diagnostics.
 *
 * Input: Any pipeline stage result
 * Output: Number of book records represented
 * Complexity: O(N) for section responses, otherwise O(1)
 * Example: countProcessedBooks({ recommendationCandidates: books }) -> books.length
 */
function countProcessedBooks(result) {
  if (Array.isArray(result)) return result.length;
  if (Array.isArray(result?.recommendationCandidates)) {
    return result.recommendationCandidates.length +
      (result.exploreCandidates?.length ?? 0) +
      (result.newlyAddedCandidates?.length ?? 0);
  }
  if (Array.isArray(result?.recommendationBooks)) {
    return result.recommendationBooks.length + result.exploreBooks.length + result.newlyAddedBooks.length;
  }
  if (Array.isArray(result?.sections)) {
    return result.sections.reduce((total, section) => total + section.items.length, 0);
  }
  return 0;
}

/**
 * Logs timing, processed count, and failures around one pipeline stage.
 *
 * Input: Stage name and asynchronous or synchronous stage function
 * Output: The stage function's result
 * Complexity: O(1) plus the wrapped operation
 * Example: await runStage('Validation', () => validateRecommendationRequest(request))
 */
async function runStage(stageName, operation) {
  const startedAt = performance.now();
  console.info(`[Recommendation Engine] ${stageName} Started`);
  try {
    const result = await operation();
    const duration = (performance.now() - startedAt).toFixed(2);
    console.info(
      `[Recommendation Engine] ${stageName} Completed | Execution Time: ${duration}ms | Books Processed: ${countProcessedBooks(result)}`
    );
    return result;
  } catch (error) {
    const duration = (performance.now() - startedAt).toFixed(2);
    console.error(`[Recommendation Engine] ${stageName} Error after ${duration}ms:`, error.message);
    throw error;
  }
}

/**
 * Executes validation, fetching, preprocessing, scoring, ranking, selection, and response building.
 *
 * Input: Recommendation request containing userId
 * Output: JSON response for personalized and general book sections
 * Complexity: O(B log B), where B is the number of interest-matched books
 * Example: await executeRecommendationPipeline({ userId: 'US000001' }) -> response
 */
export async function executeRecommendationPipeline(request) {
  const validatedRequest = await runStage('Request Validation', () => validateRecommendationRequest(request));
  const rawDataset = await runStage('Candidate Data Request', () => fetchCandidateDataset(validatedRequest.userId));
  const validatedDataset = await runStage('Dataset Validation', () => validateRecommendationDataset(rawDataset));
  const preprocessedDataset = await runStage('Dataset Preprocessing', () => preprocessRecommendationDataset(validatedDataset));
  const dataStructures = await runStage('Data Structure Creation', () => createRecommendationDataStructures(preprocessedDataset));
  const scoredBooks = await runStage('Score Calculation', () =>
    calculateRecommendationScores(
      dataStructures.recommendationBooks,
      dataStructures.userInterestSet,
      dataStructures.scoreNormalization
    )
  );
  const sortedBooks = await runStage('Sorting', () => sortBooksByRecommendationScore(scoredBooks));
  const rankedBooks = await runStage('Rank Assignment', () => assignRanks(sortedBooks));
  const selectedBooks = await runStage('Top-N Selection', () =>
    selectTopRecommendations(rankedBooks, RECOMMENDATION_CONFIG.topRecommendationCount)
  );
  const responseData = {
    recommendedBooks: selectedBooks,
    exploreBooks: dataStructures.exploreBooks,
    newlyAddedBooks: dataStructures.newlyAddedBooks,
    hasInterests: dataStructures.hasInterests,
  };

  return runStage('Response Creation', () => {
    const hasBooks = selectedBooks.length + dataStructures.exploreBooks.length + dataStructures.newlyAddedBooks.length > 0;
    return hasBooks ? buildSuccessResponse(responseData) : buildEmptyResponse(dataStructures.hasInterests);
  });
}