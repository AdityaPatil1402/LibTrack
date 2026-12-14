// Central authorization table. Every staff/admin route is guarded by requirePermission(...) (middleware/auth.js),
// so what each role may do is defined here and nowhere else. The frontend only mirrors it for navigation.
// Least privilege: a role gets a permission only if its job needs it.

export const ROLES = Object.freeze({ STUDENT: 'STUDENT', LIBRARIAN: 'LIBRARIAN', ADMIN: 'ADMIN' });

export const PERMISSIONS = Object.freeze({
  // Student borrowing workflow (own records only; the member id always comes from the session)
  'borrowing:self': [ROLES.STUDENT],
  // Read-only catalogue browsing is open to every signed-in role
  'catalogue:browse': [ROLES.STUDENT, ROLES.LIBRARIAN, ROLES.ADMIN],
  // Physical-copy inventory
  'inventory:read': [ROLES.LIBRARIAN, ROLES.ADMIN],
  'inventory:write': [ROLES.LIBRARIAN], // add copies, edit notes, change status, inspect returns
  // Circulation (all members' loans, queues and fines)
  'circulation:read': [ROLES.LIBRARIAN, ROLES.ADMIN],
  'circulation:manage': [ROLES.LIBRARIAN, ROLES.ADMIN], // mark an active loan lost, adjust finalised fines
  // Dashboards
  'dashboard:librarian': [ROLES.LIBRARIAN],
  'dashboard:admin': [ROLES.ADMIN],
  // Administration
  'users:read': [ROLES.ADMIN],
  'users:manage': [ROLES.ADMIN],
  'catalogue:write': [ROLES.ADMIN],
  'system:config': [ROLES.ADMIN],
  'audit:read': [ROLES.ADMIN],
  'reports:read': [ROLES.ADMIN],
});

export const can = (role, permission) => PERMISSIONS[permission]?.includes(role) ?? false;
