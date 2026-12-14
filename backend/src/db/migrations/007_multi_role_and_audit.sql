-- 007: Multi-role support (STUDENT, LIBRARIAN, ADMIN), audit log, inventory event types.

-- 1. Roles. The member role was called USER; it is STUDENT from now on. Existing users keep their role_id.
UPDATE roles SET name = 'STUDENT', description = 'Library member who borrows books'
 WHERE name = 'USER' AND NOT EXISTS (SELECT 1 FROM roles WHERE name = 'STUDENT');
INSERT INTO roles (name, description) VALUES
  ('STUDENT',   'Library member who borrows books'),
  ('LIBRARIAN', 'Library staff: inventory, return inspection and circulation'),
  ('ADMIN',     'Administrator: users, catalogue, settings and audit')
ON CONFLICT (name) DO NOTHING;
UPDATE roles SET description = 'Administrator: users, catalogue, settings and audit' WHERE name = 'ADMIN';

-- 2. New inventory event: a physical copy was added to the collection.
ALTER TABLE transaction_events DROP CONSTRAINT transaction_events_event_type_check;
ALTER TABLE transaction_events ADD CONSTRAINT transaction_events_event_type_check CHECK (event_type IN (
  'BOOK_ISSUED', 'BOOK_RETURNED', 'BOOK_RENEWED', 'BOOK_LOST',
  'RESERVATION_CREATED', 'RESERVATION_READY', 'RESERVATION_FULFILLED',
  'RESERVATION_CANCELLED', 'RESERVATION_EXPIRED', 'RESERVATION_TERMINATED',
  'COPY_ADDED', 'COPY_DETAILS_UPDATED', 'COPY_STATUS_CHANGED', 'COPY_INSPECTED',
  'FINE_ASSESSED', 'FINE_ADJUSTED'));

-- 3. Audit log: staff and security actions that are not borrowing transactions
--    (account changes, catalogue edits, settings, sign-in security events). Append-only, like transaction_events.
CREATE TABLE audit_logs (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  category      TEXT NOT NULL CHECK (category IN ('SECURITY', 'USER_ADMIN', 'CATALOGUE', 'SYSTEM')),
  action        TEXT NOT NULL,
  actor_user_id BIGINT REFERENCES users (id),
  target_type   TEXT,
  target_id     TEXT,
  details       JSONB,
  ip_address    INET
);
CREATE INDEX audit_logs_time_idx ON audit_logs (occurred_at DESC, id DESC);
CREATE INDEX audit_logs_category_idx ON audit_logs (category, occurred_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_user_id, occurred_at DESC);
CREATE INDEX audit_logs_target_idx ON audit_logs (target_type, target_id);

CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION reject_event_changes();
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION reject_event_changes();

-- 4. Staff accounts never borrow: a user who is not a STUDENT cannot hold an active loan.
CREATE OR REPLACE FUNCTION require_student_for_issue() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = NEW.user_id AND r.name = 'STUDENT') THEN
    RAISE EXCEPTION 'only STUDENT accounts can borrow books (user id %)', NEW.user_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER issues_student_only BEFORE INSERT ON issues FOR EACH ROW EXECUTE FUNCTION require_student_for_issue();
