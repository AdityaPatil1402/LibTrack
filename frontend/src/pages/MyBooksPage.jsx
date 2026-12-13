import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApi } from '../hooks/useApi.js';
import { formatDate, formatInstant, formatRupees } from '../lib/format.js';
import BookCover from '../components/BookCover.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { Banner } from '../components/ui.jsx';

const STATUS = {
  ON_LOAN: { label: 'On loan', className: 'badge-info' },
  DUE_SOON: { label: 'Due soon', className: 'badge-warn' },
  OVERDUE: { label: 'Overdue', className: 'badge-bad' },
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function dueText(item) {
  if (item.status === 'OVERDUE') return `Overdue by ${plural(item.overdueDays, 'day')}`;
  if (item.daysUntilDue === 0) return 'Due today';
  if (item.daysUntilDue === 1) return 'Due tomorrow';
  return `Due in ${item.daysUntilDue} days`;
}

function renewalText(renewal) {
  if (renewal.eligible) return `Available · new due date ${formatDate(renewal.newDueDate)}`;
  return renewal.label;
}

function LoanCard({ item, finePerDay, timezone, onReturn, onRenew }) {
  const status = STATUS[item.status];
  return (
    <article className={`loan-card${item.status === 'OVERDUE' ? ' is-overdue' : ''}`}>
      <Link to={`/books/${item.book.id}`} aria-label={`Details for ${item.book.title}`}>
        <BookCover book={item.book} className="cover-sm" />
      </Link>
      <div className="loan-body">
        <div className="loan-top">
          <span className={`badge ${status.className}`}>{status.label}</span>
          <span className="loan-due">{dueText(item)}</span>
        </div>
        <h3>
          <Link to={`/books/${item.book.id}`}>{item.book.title}</Link>
        </h3>
        <p className="muted">by {item.book.author}</p>

        <dl className="loan-facts">
          <div>
            <dt>Copy ID</dt>
            <dd>{item.copyCode}</dd>
          </div>
          <div>
            <dt>Issued</dt>
            <dd>{formatInstant(item.issuedAt, timezone)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{formatDate(item.dueDate)}</dd>
          </div>
          <div>
            <dt>Renewal</dt>
            <dd className={item.renewal.eligible ? '' : 'muted'}>{renewalText(item.renewal)}</dd>
          </div>
        </dl>

        {item.accruedFine > 0 && (
          <p className="loan-fine">
            Fine so far: <strong>{formatRupees(item.accruedFine)}</strong>{' '}
            <span className="loan-fine-note">
              ({plural(item.overdueDays, 'day')} × ₹{finePerDay}, growing until you return it)
            </span>
          </p>
        )}

        <div className="loan-actions">
          <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={(e) => onReturn(item, e)}>
            Return
          </button>
          {item.renewal.eligible && (
            <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={(e) => onRenew(item, e)}>
              Renew
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function HistoryRow({ item, timezone }) {
  return (
    <li>
      <BookCover book={{ id: item.book.id, ...item.book }} className="cover-xs" />
      <div>
        <Link to={`/books/${item.book.id}`}>{item.book.title}</Link>
        <p className="muted small">
          {item.book.author} · Copy {item.copyCode}
          {item.renewed ? ' · Renewed once' : ''}
        </p>
      </div>
      <div className="due-when">
        <strong>{item.status === 'LOST' ? 'Lost' : 'Returned'}</strong>
        <span className="muted small">{formatInstant(item.closedAt, timezone)}</span>
        {item.fine > 0 ? (
          <span className="small fine-text">
            Fine {formatRupees(item.fine)} · {plural(item.overdueDays, 'day')} late
          </span>
        ) : (
          <span className="small muted">No fine</span>
        )}
      </div>
    </li>
  );
}

function ReturnDialogBody({ item, finePerDay }) {
  const overdue = item.overdueDays > 0;
  return (
    <>
      <p className="muted">You are about to return this book to the library.</p>
      <dl className="dialog-facts">
        <div>
          <dt>Book</dt>
          <dd>
            {item.book.title}
            <span className="muted"> by {item.book.author}</span>
          </dd>
        </div>
        <div>
          <dt>Copy ID</dt>
          <dd>{item.copyCode}</dd>
        </div>
        <div>
          <dt>Due date</dt>
          <dd>{formatDate(item.dueDate)}</dd>
        </div>
      </dl>
      {overdue ? (
        <p className="dialog-note dialog-note-bad">
          Overdue by {plural(item.overdueDays, 'day')}. A fine of <strong>{formatRupees(item.accruedFine)}</strong> (
          {plural(item.overdueDays, 'day')} × ₹{finePerDay}) will be recorded when you return it.
        </p>
      ) : (
        <p className="dialog-note dialog-note-good">Returned on time, so no fine applies.</p>
      )}
      <p className="muted small">
        The copy goes to the library for inspection before anyone can borrow it again. This cannot be undone.
      </p>
    </>
  );
}

function RenewDialogBody({ item }) {
  return (
    <>
      <p className="muted">Extend your loan once, from its current due date.</p>
      <dl className="dialog-facts">
        <div>
          <dt>Book</dt>
          <dd>
            {item.book.title}
            <span className="muted"> by {item.book.author}</span>
          </dd>
        </div>
        <div>
          <dt>Copy ID</dt>
          <dd>{item.copyCode}</dd>
        </div>
        <div>
          <dt>Current due date</dt>
          <dd>{formatDate(item.dueDate)}</dd>
        </div>
        <div>
          <dt>New due date</dt>
          <dd>
            <strong>{formatDate(item.renewal.newDueDate)}</strong>
            <span className="muted"> (+{plural(item.renewal.extendsByDays, 'day')})</span>
          </dd>
        </div>
      </dl>
      <p className="muted small">A loan can be renewed only once, and only before it is overdue.</p>
    </>
  );
}

export default function MyBooksPage() {
  const { data, error, loading, reload } = useApi((signal) => api.myBooks(signal), []);
  const [dialog, setDialog] = useState(null); // { kind: 'return' | 'renew', item }
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [notice, setNotice] = useState('');

  const open = (kind) => (item) => {
    setNotice('');
    setDialogError('');
    setDialog({ kind, item });
  };
  const closeDialog = () => {
    if (busy) return;
    setDialog(null);
    setDialogError('');
  };

  async function confirm() {
    const { kind, item } = dialog;
    setBusy(true);
    setDialogError('');
    try {
      const result = kind === 'return' ? await api.returnBook(item.issueId) : await api.renewBook(item.issueId);
      setNotice(result.message);
      setDialog(null);
      reload(); // refreshes the lists in place; the page itself is not reloaded
    } catch (err) {
      setDialogError(err.message);
      // The page may be out of date (for example the book was returned from another tab): refresh behind the dialog.
      if (err.status === 404 || err.status === 409) reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>My Books</h1>
        <p>The books you currently have on loan.</p>
      </div>

      {notice && (
        <Banner kind="success">
          {notice}{' '}
          <button type="button" className="link-btn" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </Banner>
      )}

      {error && (
        <Banner>
          {error.message}{' '}
          <button type="button" className="link-btn" onClick={reload}>
            Try again
          </button>
        </Banner>
      )}

      {loading && !data && (
        <div className="loan-list" aria-hidden="true">
          {[0, 1].map((i) => (
            <div className="loan-card skeleton" key={i}>
              <div className="cover cover-sm skeleton-block" />
              <div className="loan-body">
                <div className="skeleton-line short" />
                <div className="skeleton-line" />
              </div>
            </div>
          ))}
        </div>
      )}

      {data && (
        <>
          <section>
            <h2 className="section-title">
              Currently borrowed{' '}
              <span className="muted small">
                {data.active.length} of {data.maxActiveIssues}
              </span>
            </h2>
            {data.active.length === 0 ? (
              <div className="empty-state">
                <h2>You have no books on loan</h2>
                <p className="muted">Find something to read and it will show up here once you issue it.</p>
                <Link to="/search" className="btn btn-primary btn-auto">
                  Search books
                </Link>
              </div>
            ) : (
              <div className="loan-list">
                {data.active.map((item) => (
                  <LoanCard
                    key={item.issueId}
                    item={item}
                    finePerDay={data.finePerDay}
                    timezone={data.timezone}
                    onReturn={open('return')}
                    onRenew={open('renew')}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="section-title">Borrowing history</h2>
            {data.history.length === 0 ? (
              <div className="empty-state">
                <p className="muted">Books you have returned will be listed here.</p>
              </div>
            ) : (
              <ul className="due-list panel">
                {data.history.map((item) => (
                  <HistoryRow key={item.issueId} item={item} timezone={data.timezone} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {dialog?.kind === 'return' && (
        <ConfirmDialog
          title="Return this book?"
          confirmLabel="Return book"
          onConfirm={confirm}
          onCancel={closeDialog}
          busy={busy}
          error={dialogError}
        >
          <ReturnDialogBody item={dialog.item} finePerDay={data?.finePerDay ?? 2} />
        </ConfirmDialog>
      )}
      {dialog?.kind === 'renew' && (
        <ConfirmDialog
          title="Renew this book?"
          confirmLabel="Renew book"
          onConfirm={confirm}
          onCancel={closeDialog}
          busy={busy}
          error={dialogError}
        >
          <RenewDialogBody item={dialog.item} />
        </ConfirmDialog>
      )}
    </div>
  );
}
