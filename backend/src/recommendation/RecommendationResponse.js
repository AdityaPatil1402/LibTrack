/**
 * Builds the successful response with personalized and discovery sections.
 *
 * Input: Selected recommendations, discovery books, and interest state
 * Output: Dashboard recommendation response
 * Complexity: O(N), where N is the number of response books
 * Example: buildSuccessResponse(data).sections[0].key -> 'recommended'
 */
export function buildSuccessResponse({ recommendedBooks, exploreBooks, newlyAddedBooks, hasInterests }) {
  const sections = [
    ...(hasInterests ? [{
      key: 'recommended',
      label: 'Recommended for you',
      items: recommendedBooks.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        genre: book.genre,
        isbn: book.isbn,
        coverUrl: book.coverUrl,
        availableCopies: book.availableCopies,
        totalCopies: book.totalCopies,
        isAvailable: book.availableCopies > 0,
        score: book.score,
        rank: book.rank,
      })),
    }] : []),
    {
      key: 'newly-added',
      label: 'Newly added',
      items: newlyAddedBooks.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        genre: book.genre,
        isbn: book.isbn,
        coverUrl: book.coverUrl,
        availableCopies: book.availableCopies,
        totalCopies: book.totalCopies,
        isAvailable: book.availableCopies > 0,
      })),
    },
    {
      key: 'explore',
      label: 'More to explore',
      items: exploreBooks.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        genre: book.genre,
        isbn: book.isbn,
        coverUrl: book.coverUrl,
        availableCopies: book.availableCopies,
        totalCopies: book.totalCopies,
        isAvailable: book.availableCopies > 0,
      })),
    },
  ];
  return {
    total: sections.reduce((total, section) => total + section.items.length, 0),
    sections,
    hasInterests,
  };
}

/**
 * Builds an empty response while preserving the expected section structure.
 *
 * Input: Whether the user has selected any interests
 * Output: Empty recommendation and discovery sections
 * Complexity: O(1)
 * Example: buildEmptyResponse(false).total -> 0
 */
export function buildEmptyResponse(hasInterests) {
  const emptyBooks = [];
  return buildSuccessResponse({
    recommendedBooks: emptyBooks,
    newlyAddedBooks: emptyBooks,
    exploreBooks: emptyBooks,
    hasInterests,
  });
}

/**
 * Creates a client-safe error payload for unexpected engine failures.
 *
 * Input: Internal exception
 * Output: Generic recommendation error code and message
 * Complexity: O(1)
 * Example: buildErrorResponse(error).code -> 'RECOMMENDATION_FAILED'
 */
export function buildErrorResponse(_error) {
  return {
    code: 'RECOMMENDATION_FAILED',
    error: 'Recommendation generation failed. Please try again.',
  };
}