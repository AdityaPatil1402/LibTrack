import { Icon } from '../components/icons.jsx';

/** What each role sees in the sidebar. The server enforces access; this only decides what to show. */
export const NAV = {
  STUDENT: [
    { to: '/dashboard', label: 'Dashboard', icon: Icon.Dashboard },
    { to: '/search', label: 'Search Books', icon: Icon.Search },
    { to: '/my-books', label: 'My Books', icon: Icon.Books },
    { to: '/reservations', label: 'Reservations', icon: Icon.Bookmark },
    { to: '/reservation-history', label: 'Reservation History', icon: Icon.History },
    { to: '/profile', label: 'Profile', icon: Icon.User },
  ],
  LIBRARIAN: [
    { to: '/dashboard', label: 'Dashboard', icon: Icon.Dashboard },
    { to: '/staff/inventory', label: 'Inventory', icon: Icon.Books },
    { to: '/staff/inspections', label: 'Inspections', icon: Icon.Check },
    { to: '/staff/circulation', label: 'Circulation', icon: Icon.Swap },
    { to: '/staff/reservations', label: 'Reservation Queues', icon: Icon.Bookmark },
    { to: '/staff/activity', label: 'Activity', icon: Icon.History },
    { to: '/profile', label: 'Profile', icon: Icon.User },
  ],
  ADMIN: [
    { to: '/dashboard', label: 'Dashboard', icon: Icon.Dashboard },
    { to: '/admin/users', label: 'Users', icon: Icon.Users },
    { to: '/admin/catalogue', label: 'Catalogue', icon: Icon.Books },
    { to: '/staff/inventory', label: 'Inventory', icon: Icon.Box },
    { to: '/staff/circulation', label: 'Circulation', icon: Icon.Swap },
    { to: '/staff/reservations', label: 'Reservation Queues', icon: Icon.Bookmark },
    { to: '/admin/reports', label: 'Reports', icon: Icon.Chart },
    { to: '/admin/audit', label: 'Audit Log', icon: Icon.Shield },
    { to: '/admin/settings', label: 'Settings', icon: Icon.Gear },
    { to: '/profile', label: 'Profile', icon: Icon.User },
  ],
};

export const ROLE_LABEL = { STUDENT: 'Student', LIBRARIAN: 'Librarian', ADMIN: 'Administrator' };

/** Where the topbar search box sends a query for each role. */
export const SEARCH_TARGET = {
  STUDENT: { path: '/search', placeholder: 'Search by title or ISBN' },
  LIBRARIAN: { path: '/staff/inventory', placeholder: 'Search titles, authors, copy IDs' },
  ADMIN: { path: '/admin/catalogue', placeholder: 'Search titles, authors, ISBN' },
};
