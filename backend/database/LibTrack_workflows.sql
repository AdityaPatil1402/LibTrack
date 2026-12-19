BEGIN;
SET search_path TO "LibTrack", public;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".user_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".category_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".book_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".inventory_id_seq START WITH 1;
ALTER TABLE "LibTrack".libtrack_user ALTER COLUMN user_id SET DEFAULT ('US' || lpad(nextval('"LibTrack".user_id_seq')::text, 6, '0'));
ALTER TABLE "LibTrack".category ALTER COLUMN category_id SET DEFAULT ('CA' || lpad(nextval('"LibTrack".category_id_seq')::text, 6, '0'));
ALTER TABLE "LibTrack".book ALTER COLUMN book_id SET DEFAULT ('BK' || lpad(nextval('"LibTrack".book_id_seq')::text, 6, '0'));
ALTER TABLE "LibTrack".inventory ALTER COLUMN inventory_id SET DEFAULT ('IV' || lpad(nextval('"LibTrack".inventory_id_seq')::text, 6, '0'));

CREATE OR REPLACE FUNCTION "LibTrack".check_inventory_limits()
RETURNS trigger LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_total integer;
    v_on_hold integer;
    v_copy_count integer;
    v_hold_limit integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.book_id, 0));

    SELECT count(*) INTO v_total FROM "LibTrack".inventory WHERE book_id = NEW.book_id;
    IF TG_OP = 'INSERT' THEN
        v_copy_count := v_total + 1;
    ELSIF NEW.book_id IS DISTINCT FROM OLD.book_id THEN
        v_copy_count := v_total;
    ELSE
        v_copy_count := v_total;
    END IF;
    IF v_copy_count > 10 THEN
        RAISE EXCEPTION 'A title cannot have more than 10 physical copies';
    END IF;

    IF NEW.current_status = 'On Hold' AND
       (TG_OP = 'INSERT' OR OLD.current_status IS DISTINCT FROM 'On Hold' OR NEW.book_id IS DISTINCT FROM OLD.book_id) THEN
        SELECT count(*) INTO v_on_hold
        FROM "LibTrack".inventory
        WHERE book_id = NEW.book_id AND current_status = 'On Hold'
          AND inventory_id IS DISTINCT FROM NEW.inventory_id;
        IF TG_OP = 'INSERT' THEN v_total := v_total + 1; END IF;
        v_hold_limit := floor(v_total * 0.70);
        IF v_on_hold + 1 > v_hold_limit THEN
            RAISE EXCEPTION 'Reservation limit reached for book %; at least 30%% of copies stay outside On Hold', NEW.book_id;
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".calculate_fine()
RETURNS trigger LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
BEGIN
    IF NEW.transaction_type = 'Issue' THEN
        NEW.fine_amount := 0;
    ELSIF NEW.return_date IS NOT NULL THEN
        NEW.fine_amount := greatest(NEW.return_date - NEW.due_date, 0) * 10;
    ELSE
        NEW.fine_amount := 0;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".sync_inventory_from_transaction()
RETURNS trigger LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_book_id varchar(10);
    v_request_id varchar(10);
    v_request_user varchar(10);
    v_requester_name varchar(100);
    v_title varchar(200);
    v_total integer;
    v_on_hold integer;
    v_hold_limit integer;
    v_rows integer;
    v_copy_was_on_hold boolean;
BEGIN
    IF NEW.transaction_type = 'Issue' THEN
        SELECT current_status = 'On Hold' INTO v_copy_was_on_hold
        FROM "LibTrack".inventory WHERE inventory_id = NEW.inventory_id FOR UPDATE;
        UPDATE "LibTrack".inventory i
        SET current_status = 'Issued'
        WHERE i.inventory_id = NEW.inventory_id
          AND (i.current_status = 'Available'
               OR (i.current_status = 'On Hold' AND EXISTS (
                   SELECT 1 FROM "LibTrack".libtrack_request r
                   WHERE r.book_id = i.book_id AND r.user_id = NEW.user_id AND r.status = 'Approved'
               )));
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows <> 1 THEN RAISE EXCEPTION 'This copy is not available to this member'; END IF;
        IF v_copy_was_on_hold THEN
            UPDATE "LibTrack".libtrack_request r
            SET status = 'Fulfilled'
            FROM "LibTrack".inventory i
            WHERE i.inventory_id = NEW.inventory_id AND r.book_id = i.book_id
              AND r.user_id = NEW.user_id AND r.status = 'Approved';
        END IF;
    ELSIF NEW.transaction_type = 'Return' THEN
        SELECT book_id INTO v_book_id FROM "LibTrack".inventory WHERE inventory_id = NEW.inventory_id FOR UPDATE;
        PERFORM pg_advisory_xact_lock(hashtextextended(v_book_id, 0));
        SELECT request_id, user_id INTO v_request_id, v_request_user
        FROM "LibTrack".libtrack_request
        WHERE book_id = v_book_id AND status = 'Pending'
        ORDER BY request_timestamp, request_id
        FOR UPDATE SKIP LOCKED LIMIT 1;
        IF FOUND THEN
            SELECT count(*) INTO v_total FROM "LibTrack".inventory WHERE book_id = v_book_id;
            SELECT count(*) INTO v_on_hold FROM "LibTrack".inventory WHERE book_id = v_book_id AND current_status = 'On Hold';
            v_hold_limit := floor(v_total * 0.70);
        ELSE
            v_hold_limit := 0;
        END IF;
        IF v_request_id IS NOT NULL AND v_on_hold < v_hold_limit THEN
            UPDATE "LibTrack".inventory SET current_status = 'On Hold' WHERE inventory_id = NEW.inventory_id;
            UPDATE "LibTrack".libtrack_request
            SET status = 'Approved', expiry_date = current_date + 7
            WHERE request_id = v_request_id;
            SELECT name, title INTO v_requester_name, v_title
            FROM "LibTrack".libtrack_user u CROSS JOIN "LibTrack".book b
            WHERE u.user_id = v_request_user AND b.book_id = v_book_id;
            INSERT INTO "LibTrack".notification(user_id, request_id, transaction_id, message, sent_datetime, status)
            VALUES (v_request_user, v_request_id, NEW.transaction_id,
                    format('Your requested book "%s" is ready for pickup.', v_title), now(), 'Sent');
        ELSE
            UPDATE "LibTrack".inventory SET current_status = 'Available' WHERE inventory_id = NEW.inventory_id;
        END IF;
    ELSIF NEW.transaction_type = 'Damage' THEN
        UPDATE "LibTrack".inventory SET current_status = 'Damaged' WHERE inventory_id = NEW.inventory_id;
    ELSIF NEW.transaction_type = 'Loss' THEN
        UPDATE "LibTrack".inventory SET current_status = 'Lost' WHERE inventory_id = NEW.inventory_id;
    ELSIF NEW.transaction_type = 'Replacement' THEN
        UPDATE "LibTrack".inventory SET current_status = 'Available' WHERE inventory_id = NEW.inventory_id;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".notify_current_borrowers_on_request()
RETURNS trigger LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_title varchar(200);
    v_inventory_id varchar(10);
    v_total integer;
    v_on_hold integer;
    v_hold_limit integer;
    v_borrow_date date;
    v_due_date date;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.book_id, 0));
    SELECT title INTO v_title FROM "LibTrack".book WHERE book_id = NEW.book_id;

    INSERT INTO "LibTrack".notification(user_id, request_id, transaction_id, message, sent_datetime, status)
    SELECT DISTINCT ON (t.user_id) t.user_id, NEW.request_id, t.transaction_id,
           format('Book "%s" has been requested. Please return your copy by the due date.', v_title), now(), 'Sent'
    FROM "LibTrack".libtrack_transaction t
    JOIN "LibTrack".inventory i ON i.inventory_id = t.inventory_id
    WHERE i.book_id = NEW.book_id AND i.current_status = 'Issued'
      AND t.transaction_type = 'Issue' AND t.return_date IS NULL
    ORDER BY t.user_id, t.transaction_id;

    SELECT inventory_id INTO v_inventory_id
    FROM "LibTrack".inventory
    WHERE book_id = NEW.book_id AND current_status = 'Available'
    ORDER BY inventory_id
    FOR UPDATE SKIP LOCKED LIMIT 1;
    IF v_inventory_id IS NOT NULL THEN
        SELECT count(*) INTO v_total FROM "LibTrack".inventory WHERE book_id = NEW.book_id;
        SELECT count(*) INTO v_on_hold FROM "LibTrack".inventory WHERE book_id = NEW.book_id AND current_status = 'On Hold';
        v_hold_limit := floor(v_total * 0.70);
        IF v_on_hold < v_hold_limit THEN
            UPDATE "LibTrack".inventory SET current_status = 'On Hold' WHERE inventory_id = v_inventory_id;
            UPDATE "LibTrack".libtrack_request SET status = 'Approved', expiry_date = current_date + 7
            WHERE request_id = NEW.request_id;
            INSERT INTO "LibTrack".notification(user_id, request_id, transaction_id, message, sent_datetime, status)
            VALUES (NEW.user_id, NEW.request_id, NULL,
                    format('Your requested book "%s" is ready for pickup.', v_title), now(), 'Sent');
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".reassign_or_release_hold(p_book_id varchar, p_inventory_id varchar)
RETURNS void LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_request_id varchar(10);
    v_user_id varchar(10);
    v_title varchar(200);
BEGIN
    SELECT request_id, user_id INTO v_request_id, v_user_id
    FROM "LibTrack".libtrack_request
    WHERE book_id = p_book_id AND status = 'Pending'
    ORDER BY request_timestamp, request_id
    FOR UPDATE SKIP LOCKED LIMIT 1;
    IF FOUND THEN
        UPDATE "LibTrack".libtrack_request
        SET status = 'Approved', expiry_date = current_date + 7
        WHERE request_id = v_request_id;
        SELECT title INTO v_title FROM "LibTrack".book WHERE book_id = p_book_id;
        INSERT INTO "LibTrack".notification(user_id, request_id, message, sent_datetime, status)
        VALUES (v_user_id, v_request_id,
                format('Your requested book "%s" is ready for pickup.', v_title), now(), 'Sent');
    ELSE
        UPDATE "LibTrack".inventory
        SET current_status = 'Available'
        WHERE inventory_id = p_inventory_id AND current_status = 'On Hold';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".cancel_request(p_request_id varchar, p_user_id varchar)
RETURNS varchar LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_book_id varchar(10);
    v_status varchar(20);
    v_inventory_id varchar(10);
BEGIN
    SELECT book_id INTO v_book_id
    FROM "LibTrack".libtrack_request
    WHERE request_id = p_request_id AND user_id = p_user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Request was not found for this member'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_book_id, 0));
    SELECT status INTO v_status
    FROM "LibTrack".libtrack_request
    WHERE request_id = p_request_id AND user_id = p_user_id
    FOR UPDATE;
    IF v_status NOT IN ('Pending','Approved') THEN
        RAISE EXCEPTION 'Only a pending or approved request can be cancelled';
    END IF;
    UPDATE "LibTrack".libtrack_request SET status = 'Cancelled' WHERE request_id = p_request_id;
    IF v_status = 'Approved' THEN
        SELECT inventory_id INTO v_inventory_id
        FROM "LibTrack".inventory
        WHERE book_id = v_book_id AND current_status = 'On Hold'
        ORDER BY inventory_id
        FOR UPDATE SKIP LOCKED LIMIT 1;
        IF v_inventory_id IS NOT NULL THEN
            PERFORM "LibTrack".reassign_or_release_hold(v_book_id, v_inventory_id);
        END IF;
    END IF;
    RETURN p_request_id;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".expire_reservations()
RETURNS integer LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_request record;
    v_inventory_id varchar(10);
    v_expired_count integer := 0;
BEGIN
    FOR v_request IN
        SELECT request_id, user_id, book_id
        FROM "LibTrack".libtrack_request
        WHERE status = 'Approved' AND expiry_date < current_date
        ORDER BY expiry_date, request_timestamp, request_id
        FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended(v_request.book_id, 0));
        UPDATE "LibTrack".libtrack_request SET status = 'Expired'
        WHERE request_id = v_request.request_id;
        SELECT inventory_id INTO v_inventory_id
        FROM "LibTrack".inventory
        WHERE book_id = v_request.book_id AND current_status = 'On Hold'
        ORDER BY inventory_id
        FOR UPDATE SKIP LOCKED LIMIT 1;
        IF v_inventory_id IS NOT NULL THEN
            PERFORM "LibTrack".reassign_or_release_hold(v_request.book_id, v_inventory_id);
        END IF;
        v_expired_count := v_expired_count + 1;
    END LOOP;
    RETURN v_expired_count;
END $$;
CREATE OR REPLACE FUNCTION "LibTrack".issue_copy(p_user_id varchar, p_inventory_id varchar, p_loan_days integer DEFAULT 14)
RETURNS varchar LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_transaction_id varchar(10);
BEGIN
    IF p_loan_days < 1 OR p_loan_days > 60 THEN
        RAISE EXCEPTION 'Loan days must be between 1 and 60';
    END IF;
    INSERT INTO "LibTrack".libtrack_transaction(user_id, inventory_id, transaction_type, borrow_date, due_date)
    VALUES (p_user_id, p_inventory_id, 'Issue', current_date, current_date + p_loan_days)
    RETURNING transaction_id INTO v_transaction_id;
    RETURN v_transaction_id;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".return_copy(p_issue_transaction_id varchar, p_return_date date DEFAULT current_date)
RETURNS varchar LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_issue "LibTrack".libtrack_transaction%ROWTYPE;
    v_return_id varchar(10);
BEGIN
    SELECT * INTO v_issue
    FROM "LibTrack".libtrack_transaction
    WHERE transaction_id = p_issue_transaction_id AND transaction_type = 'Issue' AND return_date IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Open Issue transaction was not found'; END IF;
    IF p_return_date < v_issue.borrow_date THEN RAISE EXCEPTION 'Return date cannot be before borrow date'; END IF;

    UPDATE "LibTrack".libtrack_transaction SET return_date = p_return_date
    WHERE transaction_id = p_issue_transaction_id;

    INSERT INTO "LibTrack".libtrack_transaction(user_id, inventory_id, transaction_type, borrow_date, due_date, return_date)
    VALUES (v_issue.user_id, v_issue.inventory_id, 'Return', v_issue.borrow_date, v_issue.due_date, p_return_date)
    RETURNING transaction_id INTO v_return_id;
    RETURN v_return_id;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".renew_copy(p_issue_transaction_id varchar, p_extra_days integer DEFAULT 14)
RETURNS varchar LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_issue "LibTrack".libtrack_transaction%ROWTYPE;
    v_latest_due date;
    v_renew_id varchar(10);
BEGIN
    IF p_extra_days < 1 OR p_extra_days > 30 THEN RAISE EXCEPTION 'Renewal days must be between 1 and 30'; END IF;
    SELECT * INTO v_issue
    FROM "LibTrack".libtrack_transaction
    WHERE transaction_id = p_issue_transaction_id AND transaction_type = 'Issue' AND return_date IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Open Issue transaction was not found'; END IF;

    SELECT coalesce(max(due_date), v_issue.due_date) INTO v_latest_due
    FROM "LibTrack".libtrack_transaction
    WHERE transaction_type = 'Renew' AND inventory_id = v_issue.inventory_id
      AND user_id = v_issue.user_id AND transaction_id > v_issue.transaction_id;

    INSERT INTO "LibTrack".libtrack_transaction(user_id, inventory_id, transaction_type, borrow_date, due_date)
    VALUES (v_issue.user_id, v_issue.inventory_id, 'Renew', current_date,
            greatest(v_latest_due, current_date) + p_extra_days)
    RETURNING transaction_id INTO v_renew_id;
    RETURN v_renew_id;
END $$;

CREATE OR REPLACE FUNCTION "LibTrack".record_copy_condition(p_inventory_id varchar, p_new_status varchar, p_staff_user_id varchar)
RETURNS varchar LANGUAGE plpgsql SET search_path = "LibTrack", public AS $$
DECLARE
    v_book_status varchar(20);
    v_event_type varchar(15);
    v_transaction_id varchar(10);
BEGIN
    IF p_new_status NOT IN ('Damaged','Lost','Available') THEN
        RAISE EXCEPTION 'Use Damaged, Lost, or Available as the new copy status';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM "LibTrack".libtrack_user u JOIN "LibTrack".role r USING (role_id)
        WHERE u.user_id = p_staff_user_id AND r.role_name IN ('Librarian','Admin')
    ) THEN RAISE EXCEPTION 'Only a librarian or admin can change a copy condition'; END IF;

    SELECT current_status INTO v_book_status FROM "LibTrack".inventory WHERE inventory_id = p_inventory_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory copy was not found'; END IF;
    IF v_book_status = 'Issued' THEN RAISE EXCEPTION 'Return the issued copy before changing its condition'; END IF;

    v_event_type := CASE p_new_status WHEN 'Damaged' THEN 'Damage' WHEN 'Lost' THEN 'Loss' ELSE 'Replacement' END;
    INSERT INTO "LibTrack".libtrack_transaction(user_id, inventory_id, transaction_type, borrow_date, due_date)
    VALUES (p_staff_user_id, p_inventory_id, v_event_type, current_date, current_date)
    RETURNING transaction_id INTO v_transaction_id;
    RETURN v_transaction_id;
END $$;

DROP TRIGGER IF EXISTS inventory_limits_before_write ON "LibTrack".inventory;
CREATE TRIGGER inventory_limits_before_write
BEFORE INSERT OR UPDATE OF book_id, current_status ON "LibTrack".inventory
FOR EACH ROW EXECUTE FUNCTION "LibTrack".check_inventory_limits();

DROP TRIGGER IF EXISTS transaction_fine_before_write ON "LibTrack".libtrack_transaction;
CREATE TRIGGER transaction_fine_before_write
BEFORE INSERT OR UPDATE OF transaction_type, due_date, return_date, fine_amount ON "LibTrack".libtrack_transaction
FOR EACH ROW EXECUTE FUNCTION "LibTrack".calculate_fine();

DROP TRIGGER IF EXISTS transaction_inventory_after_insert ON "LibTrack".libtrack_transaction;
CREATE TRIGGER transaction_inventory_after_insert
AFTER INSERT ON "LibTrack".libtrack_transaction
FOR EACH ROW EXECUTE FUNCTION "LibTrack".sync_inventory_from_transaction();

DROP TRIGGER IF EXISTS request_borrower_notice_after_insert ON "LibTrack".libtrack_request;
CREATE TRIGGER request_borrower_notice_after_insert
AFTER INSERT ON "LibTrack".libtrack_request
FOR EACH ROW EXECUTE FUNCTION "LibTrack".notify_current_borrowers_on_request();

CREATE OR REPLACE VIEW "LibTrack".open_loans AS
SELECT i.transaction_id AS issue_transaction_id, i.user_id, u.name, i.inventory_id,
       c.book_id, b.title, i.borrow_date,
       coalesce((SELECT max(rn.due_date)
                 FROM "LibTrack".libtrack_transaction rn
                 WHERE rn.transaction_type = 'Renew' AND rn.inventory_id = i.inventory_id
                   AND rn.user_id = i.user_id AND rn.transaction_id > i.transaction_id
                   AND rn.borrow_date >= i.borrow_date), i.due_date) AS current_due_date,
       greatest(current_date - coalesce((SELECT max(rn.due_date)
                 FROM "LibTrack".libtrack_transaction rn
                 WHERE rn.transaction_type = 'Renew' AND rn.inventory_id = i.inventory_id
                   AND rn.user_id = i.user_id AND rn.transaction_id > i.transaction_id
                   AND rn.borrow_date >= i.borrow_date), i.due_date), 0) AS days_late
FROM "LibTrack".libtrack_transaction i
JOIN "LibTrack".libtrack_user u ON u.user_id = i.user_id
JOIN "LibTrack".inventory c ON c.inventory_id = i.inventory_id
JOIN "LibTrack".book b ON b.book_id = c.book_id
WHERE i.transaction_type = 'Issue' AND i.return_date IS NULL AND c.current_status = 'Issued';

SELECT setval('"LibTrack".user_id_seq', COALESCE((SELECT max(substring(user_id from 3)::bigint) FROM "LibTrack".libtrack_user WHERE user_id ~ '^US[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".category_id_seq', COALESCE((SELECT max(substring(category_id from 3)::bigint) FROM "LibTrack".category WHERE category_id ~ '^CA[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".book_id_seq', COALESCE((SELECT max(substring(book_id from 3)::bigint) FROM "LibTrack".book WHERE book_id ~ '^BK[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".inventory_id_seq', COALESCE((SELECT max(substring(inventory_id from 3)::bigint) FROM "LibTrack".inventory WHERE inventory_id ~ '^IV[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".transaction_id_seq', COALESCE((SELECT max(substring(transaction_id from 3)::bigint) FROM "LibTrack".libtrack_transaction WHERE transaction_id ~ '^TX[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".request_id_seq', COALESCE((SELECT max(substring(request_id from 3)::bigint) FROM "LibTrack".libtrack_request WHERE request_id ~ '^RQ[0-9]{6}$'), 0) + 1, false);
SELECT setval('"LibTrack".notification_id_seq', COALESCE((SELECT max(substring(notification_id from 3)::bigint) FROM "LibTrack".notification WHERE notification_id ~ '^NT[0-9]{6}$'), 0) + 1, false);

COMMIT;


