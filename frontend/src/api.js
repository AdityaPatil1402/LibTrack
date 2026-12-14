// Thin fetch wrapper for the LibTrack API.
// - Always sends the session cookie (same origin through the Vite proxy).
// - Adds the CSRF token header on every state-changing request.
// - Turns error responses into ApiError objects with per-field messages.

const CSRF_COOKIE = 'lt_csrf';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || 'Something went wrong. Please try again.');
    this.status = status;
    this.code = body?.code;
    this.fieldErrors = body?.fieldErrors || {};
  }
}

let unauthorizedHandler = null;
/** Called when the server says the session is gone (expired or signed out elsewhere). */
export const setUnauthorizedHandler = (fn) => {
  unauthorizedHandler = fn;
};

function readCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function csrfToken() {
  const existing = readCookie(CSRF_COOKIE);
  if (existing) return existing;
  const res = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
  return (await res.json()).csrfToken;
}

async function request(method, path, body, signal) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrfToken();

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, {
      error: 'Cannot reach the server. Check that the backend is running.',
      code: 'NETWORK',
    });
  }

  if (res.status === 204) return null;

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body */
  }

  if (!res.ok) {
    const error = new ApiError(res.status, data);
    if (res.status === 401 && (error.code === 'SESSION_EXPIRED' || error.code === 'UNAUTHENTICATED')) {
      unauthorizedHandler?.(error);
    }
    throw error;
  }
  return data;
}

export const api = {
  signup: (values) => request('POST', '/api/auth/signup', values),
  login: (identifier, password) => request('POST', '/api/auth/login', { identifier, password }),
  logout: () => request('POST', '/api/auth/logout'),
  me: () => request('GET', '/api/auth/me'),
  heartbeat: () => request('POST', '/api/auth/heartbeat'),
  updateProfile: (values) => request('PATCH', '/api/profile', values),
  changePassword: (values) => request('POST', '/api/profile/password', values),

  // Catalogue and dashboard (read-only)
  dashboardSummary: (signal) => request('GET', '/api/dashboard/summary', undefined, signal),
  recommendations: (signal) => request('GET', '/api/catalogue/recommendations', undefined, signal),
  filterOptions: (signal) => request('GET', '/api/catalogue/filters', undefined, signal),
  searchBooks: (params, signal) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    return request('GET', `/api/catalogue/books?${query}`, undefined, signal);
  },
  // Issuing and My Books
  issueEligibility: (bookId, signal) => request('GET', `/api/issues/eligibility?bookId=${encodeURIComponent(bookId)}`, undefined, signal),
  issueBook: (bookId) => request('POST', '/api/issues', { bookId }),
  myBooks: (signal) => request('GET', '/api/issues/mine', undefined, signal),
  returnBook: (issueId) => request('POST', `/api/issues/${encodeURIComponent(issueId)}/return`),
  renewBook: (issueId) => request('POST', `/api/issues/${encodeURIComponent(issueId)}/renew`),
  book: (id, signal) => request('GET', `/api/catalogue/books/${encodeURIComponent(id)}`, undefined, signal),
<<<<<<< HEAD

  // Staff (LIBRARIAN and ADMIN): dashboards, inventory, inspections, circulation. The server enforces roles.
  librarianDashboard: (signal) => request('GET', '/api/staff/librarian/dashboard', undefined, signal),
  adminDashboard: (signal) => request('GET', '/api/staff/admin/dashboard', undefined, signal),
  inventoryTitles: (p, signal) => request('GET', `/api/staff/inventory/titles${qs(p)}`, undefined, signal),
  inventoryCopies: (p, signal) => request('GET', `/api/staff/inventory/copies${qs(p)}`, undefined, signal),
  inventoryCopy: (id, signal) => request('GET', `/api/staff/inventory/copies/${id}`, undefined, signal),
  addCopy: (values) => request('POST', '/api/staff/inventory/copies', values),
  updateCopy: (id, values) => request('PATCH', `/api/staff/inventory/copies/${id}`, values),
  changeCopyStatus: (id, values) => request('POST', `/api/staff/inventory/copies/${id}/status`, values),
  inspections: (signal) => request('GET', '/api/staff/inventory/inspections', undefined, signal),
  inspectCopy: (id, values) => request('POST', `/api/staff/inventory/inspections/${id}`, values),
  staffIssues: (p, signal) => request('GET', `/api/staff/circulation/issues${qs(p)}`, undefined, signal),
  staffIssue: (id, signal) => request('GET', `/api/staff/circulation/issues/${id}`, undefined, signal),
  markLoanLost: (id, values) => request('POST', `/api/staff/circulation/issues/${id}/mark-lost`, values),
  staffFines: (p, signal) => request('GET', `/api/staff/circulation/fines${qs(p)}`, undefined, signal),
  adjustFine: (id, values) => request('POST', `/api/staff/circulation/fines/${id}/adjustments`, values),
  reverseAdjustment: (fineId, adjId, values) => request('POST', `/api/staff/circulation/fines/${fineId}/adjustments/${adjId}/reverse`, values),
  reservationQueues: (signal) => request('GET', '/api/staff/circulation/reservations', undefined, signal),
  staffEvents: (p, signal) => request('GET', `/api/staff/circulation/events${qs(p)}`, undefined, signal),

  // Administration (ADMIN)
  adminUsers: (p, signal) => request('GET', `/api/admin/users${qs(p)}`, undefined, signal),
  adminUser: (id, signal) => request('GET', `/api/admin/users/${id}`, undefined, signal),
  setUserStatus: (id, values) => request('POST', `/api/admin/users/${id}/status`, values),
  setUserRole: (id, values) => request('POST', `/api/admin/users/${id}/role`, values),
  adminBooks: (p, signal) => request('GET', `/api/admin/catalogue/books${qs(p)}`, undefined, signal),
  adminBook: (id, signal) => request('GET', `/api/admin/catalogue/books/${id}`, undefined, signal),
  createBook: (values) => request('POST', '/api/admin/catalogue/books', values),
  updateBook: (id, values) => request('PATCH', `/api/admin/catalogue/books/${id}`, values),
  archiveBook: (id, values) => request('POST', `/api/admin/catalogue/books/${id}/archive`, values),
  adminGenres: (signal) => request('GET', '/api/admin/catalogue/genres', undefined, signal),
  saveGenre: (id, name) => (id ? request('PATCH', `/api/admin/catalogue/genres/${id}`, { name }) : request('POST', '/api/admin/catalogue/genres', { name })),
  adminAuthors: (p, signal) => request('GET', `/api/admin/catalogue/authors${qs(p)}`, undefined, signal),
  saveAuthor: (id, name) => (id ? request('PATCH', `/api/admin/catalogue/authors/${id}`, { name }) : request('POST', '/api/admin/catalogue/authors', { name })),
  settings: (signal) => request('GET', '/api/admin/settings', undefined, signal),
  saveSettings: (values) => request('PATCH', '/api/admin/settings', values),
  auditLog: (p, signal) => request('GET', `/api/admin/audit${qs(p)}`, undefined, signal),
  reports: (signal) => request('GET', '/api/admin/reports', undefined, signal),
};

/** Builds "?a=1&b=2" from an object, skipping empty values. */
function qs(params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '' && value !== false) query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

=======
};

>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
/** Splits an ApiError into messages for individual fields and one general message. */
export function describeError(err) {
  const fieldErrors = { ...(err.fieldErrors || {}) };
  const formError = fieldErrors._form || (Object.keys(fieldErrors).length === 0 ? err.message : '');
  delete fieldErrors._form;
  return { fieldErrors, formError };
}
