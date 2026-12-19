import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApi } from '../hooks/useApi.js';
import { dueLabel, formatDate, formatRupees } from '../lib/format.js';
import BookCard, { BookGridSkeleton } from '../components/BookCard.jsx';
import BookCover from '../components/BookCover.jsx';
import QuickViewModal from '../components/QuickViewModal.jsx';
import { Icon } from '../components/icons.jsx';
import { Banner } from '../components/ui.jsx';

async function loadRecommendedBooks(signal) {
  const recommendations = await api.recommendations(signal);
  const recommended = recommendations.sections.find((section) => section.key === 'recommended');
  const recommendedBooks = await Promise.all(
    (recommended?.items ?? []).map(async (book) => {
      const { book: details } = await api.book(book.id, signal);
      return { ...book, description: details.description };
    })
  );
  return {
    recommendedBooks,
    sections: recommendations.sections.filter((section) => section.key !== 'recommended'),
    hasInterests: recommendations.hasInterests,
  };
}

function SummaryCard({ icon: CardIcon, label, value, note, tone }) {
  return (
    <div className={`stat-card${tone ? ` tone-${tone}` : ''}`}>
      <span className="stat-icon">
        <CardIcon />
      </span>
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value}</p>
      <p className="stat-note">{note}</p>
    </div>
  );
}

function SummarySection({ summary }) {
  const { borrowing, dueDates, fines } = summary;
  const upcomingNote =
    dueDates.overdueCount > 0
      ? `${dueDates.overdueCount} overdue — return to borrow again`
      : dueDates.upcomingCount === 0
        ? 'No books are due'
        : dueDates.upcoming[0].daysUntilDue === 0
          ? 'Next one is due today'
          : `Next one is due in ${dueDates.upcoming[0].daysUntilDue} days`;
  return (
    <>
      <div className="stat-grid">
        <SummaryCard icon={Icon.Books} label="Currently borrowed" value={borrowing.currentlyBorrowed} note="Books on loan" />
        <SummaryCard
          icon={Icon.Bookmark}
          label="Available slots"
          value={`${borrowing.availableSlots} of ${borrowing.maxActiveIssues}`}
          note="Books you can still borrow"
        />
        <SummaryCard
          icon={Icon.Clock}
          label="Upcoming due dates"
          value={dueDates.upcomingCount}
          note={upcomingNote}
          tone={dueDates.overdueCount > 0 ? 'warn' : undefined}
        />
        <SummaryCard
          icon={Icon.Rupee}
          label="Outstanding fines"
          value={formatRupees(fines.outstanding)}
          note={`₹${fines.finePerDay} per overdue day`}
          tone={fines.outstanding > 0 ? 'bad' : undefined}
        />
      </div>

      {dueDates.upcoming.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Upcoming due dates</h2>
          <ul className="due-list">
            {dueDates.upcoming.map((item) => (
              <li key={item.issueId}>
                <BookCover book={{ id: item.bookId, title: item.title, author: item.author, coverUrl: item.coverUrl }} className="cover-xs" />
                <div>
                  <Link to={`/books/${item.bookId}`}>{item.title}</Link>
                  <p className="muted small">{item.author}</p>
                </div>
                <div className="due-when">
                  <strong>{dueLabel(item.daysUntilDue)}</strong>
                  <span className="muted small">{formatDate(item.dueDate)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Recommendations({ onOpen }) {
  const { data, error, loading, reload } = useApi(loadRecommendedBooks, []);
  const [openingBookId, setOpeningBookId] = useState(null);
  const navigate = useNavigate();

  function openBook(event, bookId) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setOpeningBookId(bookId);
    window.setTimeout(() => navigate(`/books/${bookId}`), 150);
  }

  if (loading && !data) {
    return (
      <>
        <section>
          <h2 className="section-title">Newly added</h2>
          <BookGridSkeleton count={5} />
        </section>
        <section>
          <h2 className="section-title">More to explore</h2>
          <BookGridSkeleton count={5} />
        </section>
      </>
    );
  }
  if (error) {
    return (
      <Banner>
        {error.message}{' '}
        <button type="button" className="link-btn" onClick={reload}>
          Try again
        </button>
      </Banner>
    );
  }
  return (
    <section>
      {data.hasInterests ? (
        <section className="recommendation-personalized-section">
          <div className="recommendations-heading">
            <h2 className="section-title">Recommended for you</h2>
            <p className="muted small">Based on your favorite interests</p>
          </div>
          {data.recommendedBooks.length > 0 ? (
            <table className="recommendation-table">
              <thead>
                <tr>
                  <th scope="col" className="recommendation-rank-heading" aria-label="Rank" />
                  <th scope="col">Book and description</th>
                  <th scope="col" className="recommendation-score-heading">Score</th>
                </tr>
              </thead>
              <tbody>
                {data.recommendedBooks.map((book, index) => (
                  <tr className={openingBookId === book.id ? 'is-opening' : undefined} key={book.id}>
                    <td className="recommendation-rank-cell">
                      <span className="recommendation-rank" aria-label={`Rank ${index + 1}`}>
                        {String(index + 1).padStart(2, '0')}
                      </span>
                    </td>
                    <td className="recommendation-book-cell">
                      <Link
                        className="recommendation-book-link"
                        to={`/books/${book.id}`}
                        onClick={(event) => openBook(event, book.id)}
                      >
                        <span className="recommendation-book-title">
                          <span>{book.title}</span>
                          <span className="recommendation-book-author">: {book.author}</span>
                        </span>
                        <span className="recommendation-book-description">{book.description}</span>
                      </Link>
                    </td>
                    <td className="recommendation-score">
                      {typeof book.score === 'number' ? (
                        <span className="recommendation-score-badge">{book.score}</span>
                      ) : (
                        <span className="recommendation-score-pending" aria-label="Score not calculated">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No books match your selected interests yet.</p>
          )}
        </section>
      ) : (
        <section className="empty-state">
          <h2>Choose your favorite interests</h2>
          <p className="muted">Add favorite categories to your profile to see personalized recommendations.</p>
          <Link className="btn btn-primary" to="/profile">Add favorite interests</Link>
        </section>
      )}
      {data.sections.map((section) => (
        <section className="recommendation-more-section" key={section.key}>
          <h2 className="section-title">{section.label}</h2>
          {section.items.length > 0 ? (
            <div className="book-grid">
              {section.items.map((book) => (
                <BookCard key={book.id} book={book} onOpen={onOpen} />
              ))}
            </div>
          ) : (
            <p className="muted">No books in the catalogue yet.</p>
          )}
        </section>
      ))}
    </section>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const firstName = user.fullName.split(' ')[0];
  const [quickView, setQuickView] = useState(null);
  const summary = useApi((signal) => api.dashboardSummary(signal), []);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Welcome back, {firstName}</h1>
        <p>Here is where your library account stands today.</p>
      </div>

      {summary.error && (
        <Banner>
          {summary.error.message}{' '}
          <button type="button" className="link-btn" onClick={summary.reload}>
            Try again
          </button>
        </Banner>
      )}
      {summary.loading && !summary.data && (
        <div className="stat-grid" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div className="stat-card skeleton" key={i}>
              <div className="skeleton-line short" />
              <div className="skeleton-line" style={{ height: 30 }} />
            </div>
          ))}
        </div>
      )}
      {summary.data && <SummarySection summary={summary.data} />}

      <Recommendations onOpen={setQuickView} />
      {quickView && <QuickViewModal book={quickView} onClose={() => setQuickView(null)} />}
    </div>
  );
}
