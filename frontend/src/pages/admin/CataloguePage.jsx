import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { ActionDialog, DataState, Pager, SearchBox, Tabs, useFlash } from '../../components/staff.jsx';

const bookFields = (genres, creating) => [
  { name: 'title', label: 'Title', required: true, maxLength: 200 },
  { name: 'authorName', label: 'Author (an existing name is matched automatically)', required: true, maxLength: 120 },
  { name: 'genreId', label: 'Genre', type: 'select', options: genres.map((g) => ({ value: g.id, label: g.name })) },
  { name: 'isbn', label: creating ? 'ISBN (leave blank for a demo identifier)' : 'ISBN', maxLength: 30 },
  { name: 'description', label: 'Description', type: 'textarea', required: true, maxLength: 4000 },
  { name: 'publicationYear', label: 'Publication year', type: 'number' },
  { name: 'pageCount', label: 'Pages', type: 'number' },
  { name: 'language', label: 'Language', maxLength: 40 },
  { name: 'publisher', label: 'Publisher', maxLength: 120 },
  { name: 'edition', label: 'Edition', maxLength: 60 },
  { name: 'coverUrl', label: 'Cover image URL (http/https; blank = placeholder cover)', maxLength: 500 },
  { name: 'isCurated', label: 'Curated pick', type: 'select', options: [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes: eligible for curated recommendations' }] },
];
function toBody(v, creating) {
  const body = { title: v.title, authorName: v.authorName, genreId: Number(v.genreId), description: v.description, language: v.language || 'English',
    publicationYear: v.publicationYear === '' ? null : Number(v.publicationYear), pageCount: v.pageCount === '' ? null : Number(v.pageCount),
    publisher: v.publisher, edition: v.edition, coverUrl: v.coverUrl, isCurated: v.isCurated === 'true' };
  if (v.isbn) body.isbn = v.isbn;
  if (creating && !v.isbn) delete body.isbn;
  return body;
}

export default function CataloguePage() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState('titles');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [state, setState] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState(null);
  const [flash, setFlash] = useFlash();
  const search = useDebouncedValue(q, 300);
  useEffect(() => { setQ(params.get('q') ?? ''); }, [params]);
  useEffect(() => setPage(1), [search, state, tab]);

  const genres = useApi((s) => api.adminGenres(s), []);
  const books = useApi((s) => (tab === 'titles' ? api.adminBooks({ q: search, state, page }, s) : Promise.resolve(null)), [tab, search, state, page]);
  const authors = useApi((s) => (tab === 'authors' ? api.adminAuthors({ q: search, page }, s) : Promise.resolve(null)), [tab, search, page]);
  const reloadAll = () => { books.reload(); authors.reload(); genres.reload(); };
  const done = (r) => { setDialog(null); setFlash(r.message); reloadAll(); };
  const genreList = genres.data?.genres ?? [];

  return (
    <div className="stack-lg">
      <div className="page-head"><h1>Catalogue</h1><p>Titles, genres and authors. Physical copies are added by librarians from Inventory. Archived titles vanish from search and cannot be issued.</p></div>
      {flash}
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'titles', label: 'Titles' }, { value: 'genres', label: 'Genres' }, { value: 'authors', label: 'Authors' }]} />
      <div className="toolbar">
        {tab !== 'genres' && <SearchBox value={q} onChange={setQ} placeholder={tab === 'titles' ? 'Search title, author, ISBN' : 'Search authors'} />}
        {tab === 'titles' && (
          <>
            <select value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter"><option value="">Active and archived</option><option value="active">Active only</option><option value="archived">Archived only</option></select>
            <span className="grow" />
            <button type="button" className="btn btn-primary btn-sm btn-auto" disabled={!genreList.length} onClick={() => setDialog({ kind: 'create' })}>New title</button>
          </>
        )}
        {tab === 'genres' && <button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setDialog({ kind: 'genre' })}>New genre</button>}
        {tab === 'authors' && <><span className="grow" /><button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setDialog({ kind: 'author' })}>New author</button></>}
      </div>

      {tab === 'titles' && (
        <DataState loading={books.loading} error={books.error} onRetry={books.reload} empty={books.data && books.data.books.length === 0} emptyText="No titles match.">
          {books.data && (
            <>
              <div className="table-wrap"><table className="data-table">
                <thead><tr><th>Title</th><th>Genre</th><th>ISBN</th><th className="num">Copies</th><th>State</th><th /></tr></thead>
                <tbody>
                  {books.data.books.map((b) => (
                    <tr key={b.id}>
                      <td><div className="cell-title">{b.title}</div><div className="cell-sub">{b.author} · prefix {b.prefix}</div></td>
                      <td>{b.genre}</td><td className="mono">{b.isbn}{b.isbnIsDemo && <div className="cell-sub">demo ID</div>}</td>
                      <td className="num">{b.copies}</td>
                      <td>{b.isArchived ? <span className="badge badge-muted">Archived</span> : <span className="badge badge-good">Active</span>}{b.activeLoans > 0 && <div className="cell-sub">{b.activeLoans} on loan</div>}</td>
                      <td className="actions">
                        <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog({ kind: 'edit', book: b })}>Edit</button>
                        <button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog({ kind: 'archive', book: b })}>{b.isArchived ? 'Restore' : 'Archive'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager data={books.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}
      {tab === 'genres' && (
        <DataState loading={genres.loading} error={genres.error} onRetry={genres.reload} empty={genreList.length === 0} emptyText="No genres.">
          <div className="table-wrap"><table className="data-table"><thead><tr><th>Genre</th><th className="num">Titles</th><th /></tr></thead>
            <tbody>{genreList.map((g) => <tr key={g.id}><td className="cell-title">{g.name}</td><td className="num">{g.books}</td><td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog({ kind: 'genre', item: g })}>Rename</button></td></tr>)}</tbody></table></div>
        </DataState>
      )}
      {tab === 'authors' && (
        <DataState loading={authors.loading} error={authors.error} onRetry={authors.reload} empty={authors.data && authors.data.authors.length === 0} emptyText="No authors match.">
          {authors.data && (
            <>
              <div className="table-wrap"><table className="data-table"><thead><tr><th>Author</th><th className="num">Titles</th><th /></tr></thead>
                <tbody>{authors.data.authors.map((a) => <tr key={a.id}><td className="cell-title">{a.name}</td><td className="num">{a.books}</td><td className="actions"><button type="button" className="btn btn-ghost btn-sm btn-auto" onClick={() => setDialog({ kind: 'author', item: a })}>Rename</button></td></tr>)}</tbody></table></div>
              <Pager data={authors.data} onPage={setPage} />
            </>
          )}
        </DataState>
      )}

      {dialog?.kind === 'create' && (
        <ActionDialog title="New title" intro="Adds the title only. A librarian then adds physical copies from Inventory." confirmLabel="Create title" onCancel={() => setDialog(null)}
          initial={{ language: 'English', isCurated: 'false' }} fields={bookFields(genreList, true)} onSubmit={async (v) => done(await api.createBook(toBody(v, true)))} />
      )}
      {dialog?.kind === 'edit' && (
        <ActionDialog title={`Edit “${dialog.book.title}”`} intro="The copy-ID prefix cannot be changed." confirmLabel="Save changes" onCancel={() => setDialog(null)}
          initial={{ ...dialog.book, authorName: dialog.book.author, genreId: dialog.book.genreId, publicationYear: dialog.book.publicationYear ?? '', pageCount: dialog.book.pageCount ?? '', publisher: dialog.book.publisher ?? '', edition: dialog.book.edition ?? '', coverUrl: dialog.book.coverUrl ?? '', isCurated: String(dialog.book.isCurated) }}
          fields={bookFields(genreList, false)} onSubmit={async (v) => done(await api.updateBook(dialog.book.id, toBody(v, false)))} />
      )}
      {dialog?.kind === 'archive' && (
        <ActionDialog title={dialog.book.isArchived ? 'Restore this title?' : 'Archive this title?'}
          intro={dialog.book.isArchived ? 'It will appear in search again.' : `It disappears from search and cannot be issued. ${dialog.book.activeLoans} current loan(s) can still be returned.`}
          confirmLabel={dialog.book.isArchived ? 'Restore' : 'Archive'} onCancel={() => setDialog(null)}
          fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => done(await api.archiveBook(dialog.book.id, { archived: !dialog.book.isArchived, reason: v.reason }))} />
      )}
      {(dialog?.kind === 'genre' || dialog?.kind === 'author') && (
        <ActionDialog title={`${dialog.item ? 'Rename' : 'New'} ${dialog.kind}`} confirmLabel="Save" onCancel={() => setDialog(null)} initial={{ name: dialog.item?.name ?? '' }}
          fields={[{ name: 'name', label: 'Name', required: true, maxLength: dialog.kind === 'genre' ? 60 : 120 }]}
          onSubmit={async (v) => done(await (dialog.kind === 'genre' ? api.saveGenre(dialog.item?.id, v.name) : api.saveAuthor(dialog.item?.id, v.name)))} />
      )}
    </div>
  );
}
