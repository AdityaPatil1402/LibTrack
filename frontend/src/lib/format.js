const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const formatRupees = (amount) => rupees.format(amount);

/** Formats a calendar date string ('YYYY-MM-DD') without any timezone shift. */
export function formatDate(dateString) {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Formats a moment in time as a calendar date in the library's timezone (not the browser's). */
export function formatInstant(iso, timeZone) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone });
}

export function dueLabel(daysUntilDue) {
  if (daysUntilDue === 0) return 'Due today';
  if (daysUntilDue === 1) return 'Due tomorrow';
  return `Due in ${daysUntilDue} days`;
}

export function initials(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}
<<<<<<< HEAD

/** Date and time in the library timezone, for audit-style displays. */
export function formatDateTime(iso, timeZone) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });
}

export const titleCase = (text) => String(text).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** A timestamp shown as a calendar date (for fields that carry a time, unlike plain due dates). */
export const formatDay = (iso, timeZone) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone }) : '');
=======
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
