# LibTrack: multi-role integration status

Scope: add LIBRARIAN and ADMIN to the existing Phase 1-5 app without regressing STUDENT.
Verified in a sandbox with PostgreSQL 16 (the project targets 18; not tested on 18).

## Decisions confirmed with you
- Role USER renamed to STUDENT (migration 007), LIBRARIAN added.
- Staff are circulation-only: Student borrowing APIs return 403 for them, and a DB trigger refuses loans for non-students.
- Admin UI only moves users between STUDENT and LIBRARIAN. ADMIN cannot be granted or removed from the UI. Admin accounts come from the seed.
- Librarian and Admin may both record fine adjustments. Both may mark an active loan lost.

## Test results (actual)
- Backend suite: **142 tests, 142 pass, 0 fail**. This is 109 original tests (the role rename needed one test edit, USER to STUDENT) plus 33 new in `backend/tests/multirole.test.js`.
- The 4 failures from the first multi-role run were fixed (SQL parameter in issue search count query; genre id out of smallint range returned 500; one wrong last-admin test assertion; wrong response key in a test).
- Fresh database: 7 migrations apply; seed runs twice with no duplicates (30 titles, 107 copies, 3 demo accounts).
- Frontend: production build succeeds. UI verified with headless-browser scripts in `e2e/` (not part of `npm test`): every nav page for all three roles loaded with no console errors or unexpected API failures; wrong-role URLs redirect to the dashboard; and one end-to-end flow passed (17 checks: admin creates/archives/restores a title and changes a setting, librarian adds a copy, student issues and returns it, librarian inspects it, student borrows it again, admin deactivates and reactivates a librarian, whose live session ended).

## Complete and tested
- Roles, central RBAC (`auth/permissions.js`, `requirePermission`), role-based nav/dashboard routing, guarded routes.
- Privilege escalation: signup and profile ignore `role`; ADMIN not assignable; self change blocked; admin-on-admin changes blocked; last active admin cannot be deactivated (service-level test, concurrency-locked); non-staff roles get 403 everywhere (forbidden attempts are audit-logged).
- Account deactivation: blocks login, ends live sessions, reversible, audited.
- Librarian: dashboard; inventory (titles, copies, add copy with generated IDs and concurrency-safe numbering, edit notes, status changes by an explicit transition table); inspection queue and outcomes AVAILABLE/DAMAGED/LOST (the only route back to AVAILABLE); circulation search and overdue filter; loan details; mark loan lost; fine adjustments and reversals (append-only, new correcting event); activity feed.
- Admin: dashboard; users (search, profile, activity, role toggle, activate/deactivate); catalogue (create, edit metadata and cover URL, archive/restore, genres and authors create/rename); settings (5 defined settings with ranges and purposes); audit log with filters; reports.
- `audit_logs` is immutable (update, delete and truncate blocked by trigger); inventory and fine changes also write immutable transaction events.
- Student regression: issue, renew, return, data isolation, fines still pass.

## Implemented but only lightly tested
- Frontend pages have no unit/component tests; coverage is the browser scripts above. Edit-title dialog, genre/author dialogs, fine adjust/reverse dialogs, mark-lost dialog, status-change dialog, copy edit dialog and the Reports page were loaded or covered through the API tests but not clicked through in the browser.
- Responsive layout of the new staff/admin pages was not checked on phone widths.
- Admin dashboard and Reports numbers are checked against the database in API tests; the charts (CSS bars) are only visually unverified.

## Not implemented / pending
- Reservations (Phase 6) and notifications (Phase 7). Staff reservation queue page is read-only and empty until reservations exist. Student Reservations pages remain the existing "coming soon" placeholders. Notification bell is hidden for staff.
- Creating or removing ADMIN accounts from the UI; password reset for others; user deletion (by design).
- Operational report CSV export; date-range filters on reports and audit log.
- Settings for reminder days and reservation hold hours (nothing consumes them yet, so they are not exposed).

## Known limitations
- Staff see member name and username in circulation views; email and phone are visible to admins only (user management).
- Deactivating a student with active loans is allowed; the loans stay on record and the student cannot sign in to return them.
- A student cannot be promoted while holding loans or open reservations.
- Demo passwords are for local demos; the seed skips demo accounts when `NODE_ENV=production`.
- `frontend/node_modules` was reinstalled in the sandbox (the uploaded copy had binaries for another OS); run `npm install` on your machine.

## Remaining integration risk
- PostgreSQL 18 untested. Tests that touch settings change and restore `fine_per_day_inr` on the live DB; do not run the suite against a production database.
