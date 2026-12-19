/** @typedef {string} UserId */

/**
 * @typedef {object} RecommendationBookRow
 * @property {string} id
 * @property {string} title
 * @property {string|null} author
 * @property {string|null} isbn
 * @property {string|null} description
 * @property {string|null} publisher
 * @property {number|string|null} publication_year
 * @property {string|null} edition
 * @property {string|null} genre
 * @property {string|null} genre_id
 * @property {string[]} category_ids
 * @property {number|string} total_copies
 * @property {number|string} available_copies
 */

/**
 * @typedef {object} RecommendationDataset
 * @property {UserId} userId
 * @property {string[]} interestCategoryIds
 * @property {RecommendationBookRow[]} recommendationCandidates
 * @property {RecommendationBookRow[]} exploreCandidates
 * @property {RecommendationBookRow[]} newlyAddedCandidates
 */

/**
 * @typedef {object} RecommendationResponse
 * @property {number} total
 * @property {boolean} hasInterests
 * @property {{ key: string, label: string, items: object[] }[]} sections
 */