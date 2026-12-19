SELECT b.book_id, b.title, b.author, b.isbn, b.publisher_name, b.published_year, b.edition,
       COALESCE(array_agg(DISTINCT c.category_name) FILTER (WHERE c.category_name IS NOT NULL), ARRAY[]::varchar[]) AS categories,
       count(DISTINCT i.inventory_id) FILTER (WHERE i.current_status = 'Available') AS available_copies,
       count(DISTINCT i.inventory_id) AS total_copies
FROM "LibTrack".book b
LEFT JOIN "LibTrack".book_category bc ON bc.book_id = b.book_id
LEFT JOIN "LibTrack".category c ON c.category_id = bc.category_id
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
WHERE ($1::text IS NULL OR b.title ILIKE '%' || $1 || '%' OR b.author ILIKE '%' || $1 || '%' OR b.isbn ILIKE '%' || $1 || '%')
GROUP BY b.book_id
ORDER BY b.title
LIMIT $2 OFFSET $3;

SELECT b.book_id, b.title, b.isbn, b.author, b.publisher_name, b.published_year, b.edition, b.description,
       COALESCE(array_agg(DISTINCT c.category_name) FILTER (WHERE c.category_name IS NOT NULL), ARRAY[]::varchar[]) AS categories,
       count(DISTINCT i.inventory_id) FILTER (WHERE i.current_status = 'Available') AS available_copies,
       count(DISTINCT i.inventory_id) AS total_copies
FROM "LibTrack".book b
LEFT JOIN "LibTrack".book_category bc ON bc.book_id = b.book_id
LEFT JOIN "LibTrack".category c ON c.category_id = bc.category_id
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
WHERE b.book_id = $1
GROUP BY b.book_id;

SELECT inventory_id, book_id, location, current_status
FROM "LibTrack".inventory
WHERE book_id = $1 AND current_status = 'Available'
ORDER BY inventory_id;

SELECT category_id, category_name
FROM "LibTrack".category
ORDER BY category_name;

SELECT c.category_id, c.category_name
FROM "LibTrack".user_interest ui
JOIN "LibTrack".category c ON c.category_id = ui.category_id
WHERE ui.user_id = $1
ORDER BY c.category_name;

SELECT DISTINCT b.book_id, b.title, b.author
FROM "LibTrack".user_interest ui
JOIN "LibTrack".book_category bc ON bc.category_id = ui.category_id
JOIN "LibTrack".book b ON b.book_id = bc.book_id
WHERE ui.user_id = $1
ORDER BY b.title;

SELECT r.request_id, r.book_id, b.title, r.request_timestamp, r.expiry_date, r.status
FROM "LibTrack".libtrack_request r
JOIN "LibTrack".book b ON b.book_id = r.book_id
WHERE r.user_id = $1
ORDER BY r.request_timestamp DESC;

INSERT INTO "LibTrack".libtrack_request (user_id, book_id, request_type)
VALUES ($1, $2, 'Reserve')
RETURNING request_id, user_id, book_id, request_timestamp, expiry_date, status;



SELECT notification_id, request_id, transaction_id, message, sent_datetime, status
FROM "LibTrack".notification
WHERE user_id = $1
ORDER BY sent_datetime DESC NULLS LAST, notification_id DESC
LIMIT $2 OFFSET $3;

UPDATE "LibTrack".notification
SET status = 'Read'
WHERE notification_id = $1 AND user_id = $2 AND status = 'Sent'
RETURNING notification_id, status;

SELECT issue_transaction_id, user_id, name, inventory_id, book_id, title, borrow_date, current_due_date, days_late
FROM "LibTrack".open_loans
WHERE user_id = $1
ORDER BY current_due_date;

SELECT issue_transaction_id, user_id, name, inventory_id, book_id, title, borrow_date, current_due_date, days_late
FROM "LibTrack".open_loans
WHERE current_due_date < CURRENT_DATE
ORDER BY current_due_date;

SELECT t.transaction_id, t.transaction_type, t.inventory_id, i.book_id, b.title,
       t.borrow_date, t.due_date, t.return_date, t.fine_amount
FROM "LibTrack".libtrack_transaction t
JOIN "LibTrack".inventory i ON i.inventory_id = t.inventory_id
JOIN "LibTrack".book b ON b.book_id = i.book_id
WHERE t.user_id = $1
ORDER BY t.borrow_date DESC, t.transaction_id DESC
LIMIT $2 OFFSET $3;

SELECT r.request_id, r.user_id, u.name, r.request_timestamp, r.status
FROM "LibTrack".libtrack_request r
JOIN "LibTrack".libtrack_user u ON u.user_id = r.user_id
WHERE r.book_id = $1 AND r.status = 'Pending'
ORDER BY r.request_timestamp, r.request_id;

SELECT "LibTrack".issue_copy($1::varchar, $2::varchar, $3::integer) AS transaction_id;

SELECT "LibTrack".return_copy($1::varchar, $2::date) AS return_transaction_id;

SELECT "LibTrack".renew_copy($1::varchar, $2::integer) AS renewal_transaction_id;

SELECT "LibTrack".record_copy_condition($1::varchar, $2::varchar, $3::varchar) AS transaction_id;

SELECT count(*) FILTER (WHERE current_status = 'Available') AS available_copies,
       count(*) FILTER (WHERE current_status = 'Issued') AS issued_copies,
       count(*) FILTER (WHERE current_status = 'On Hold') AS on_hold_copies,
       count(*) FILTER (WHERE current_status = 'Damaged') AS damaged_copies,
       count(*) FILTER (WHERE current_status = 'Lost') AS lost_copies,
       count(*) AS total_copies
FROM "LibTrack".inventory
WHERE book_id = $1;

SELECT r.role_name
FROM "LibTrack".libtrack_user u
JOIN "LibTrack".role r ON r.role_id = u.role_id
WHERE u.user_id = $1;

SELECT user_id, username, name, department_name, email, phone, joining_year
FROM "LibTrack".libtrack_user
WHERE user_id = $1;

SELECT u.user_id, u.username, u.password AS password_hash, u.name, u.department_name, u.email, r.role_id, r.role_name
FROM "LibTrack".libtrack_user u
JOIN "LibTrack".role r ON r.role_id = u.role_id
WHERE lower(u.email) = lower($1) OR lower(u.username) = lower($1);

INSERT INTO "LibTrack".libtrack_user (role_id, name, department_name, email, password, phone, joining_year, username)
VALUES ((SELECT role_id FROM "LibTrack".role WHERE role_name = 'Student'), $1, $2, $3, $4, $5, $6, $7)
RETURNING user_id, role_id, name, email, username;

INSERT INTO "LibTrack".user_interest (user_id, category_id)
VALUES ($1, $2)
ON CONFLICT (user_id, category_id) DO NOTHING
RETURNING user_id, category_id;

DELETE FROM "LibTrack".user_interest
WHERE user_id = $1 AND category_id = $2
RETURNING user_id, category_id;

INSERT INTO "LibTrack".book (title, isbn, author, publisher_name, published_year, edition, description)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING book_id, title;

INSERT INTO "LibTrack".inventory (book_id, location, current_status)
VALUES ($1, $2, 'Available')
RETURNING inventory_id, book_id, location, current_status;

UPDATE "LibTrack".inventory
SET location = $2
WHERE inventory_id = $1
RETURNING inventory_id, location;

UPDATE "LibTrack".book
SET title = $2, isbn = $3, author = $4, publisher_name = $5, published_year = $6, edition = $7, description = $8
WHERE book_id = $1
RETURNING book_id, title;

SELECT r.request_id, r.user_id, u.name, r.book_id, b.title, r.request_timestamp, r.expiry_date, r.status
FROM "LibTrack".libtrack_request r
JOIN "LibTrack".libtrack_user u ON u.user_id = r.user_id
JOIN "LibTrack".book b ON b.book_id = r.book_id
WHERE ($1::varchar IS NULL OR r.status = $1)
ORDER BY r.request_timestamp, r.request_id;

SELECT t.transaction_id, t.user_id, u.name, t.inventory_id, i.book_id, b.title,
       t.transaction_type, t.borrow_date, t.due_date, t.return_date, t.fine_amount
FROM "LibTrack".libtrack_transaction t
JOIN "LibTrack".libtrack_user u ON u.user_id = t.user_id
JOIN "LibTrack".inventory i ON i.inventory_id = t.inventory_id
JOIN "LibTrack".book b ON b.book_id = i.book_id
ORDER BY t.borrow_date DESC, t.transaction_id DESC
LIMIT $1 OFFSET $2;




SELECT role_id, role_name
FROM "LibTrack".role
ORDER BY role_id;

SELECT r.role_name, count(u.user_id) AS member_count
FROM "LibTrack".role r
LEFT JOIN "LibTrack".libtrack_user u ON u.role_id = r.role_id
GROUP BY r.role_id, r.role_name
ORDER BY r.role_name;

UPDATE "LibTrack".libtrack_user
SET name = $2, department_name = $3, phone = $4
WHERE user_id = $1
RETURNING user_id, name, department_name, email, phone;

SELECT user_id, username, name, department_name, email, phone, joining_year
FROM "LibTrack".libtrack_user
WHERE role_id = $1 AND ($2::text IS NULL OR name ILIKE '%' || $2 || '%' OR email ILIKE '%' || $2 || '%')
ORDER BY name
LIMIT $3 OFFSET $4;

INSERT INTO "LibTrack".category (category_name)
VALUES ($1)
RETURNING category_id, category_name;

SELECT b.book_id, b.title, b.author
FROM "LibTrack".book_category bc
JOIN "LibTrack".book b ON b.book_id = bc.book_id
WHERE bc.category_id = $1
ORDER BY b.title
LIMIT $2 OFFSET $3;

INSERT INTO "LibTrack".book_category (book_id, category_id)
VALUES ($1, $2)
ON CONFLICT (book_id, category_id) DO NOTHING
RETURNING book_id, category_id;

DELETE FROM "LibTrack".book_category
WHERE book_id = $1 AND category_id = $2
RETURNING book_id, category_id;

DELETE FROM "LibTrack".book
WHERE book_id = $1
RETURNING book_id;

SELECT inventory_id, book_id, location, current_status
FROM "LibTrack".inventory
WHERE current_status = $1
ORDER BY book_id, inventory_id
LIMIT $2 OFFSET $3;

SELECT notification_id, request_id, transaction_id, message, sent_datetime
FROM "LibTrack".notification
WHERE user_id = $1 AND status = 'Sent'
ORDER BY sent_datetime DESC NULLS LAST, notification_id DESC
LIMIT $2 OFFSET $3;

SELECT count(*) AS unread_count
FROM "LibTrack".notification
WHERE user_id = $1 AND status = 'Sent';

UPDATE "LibTrack".notification
SET status = $2, sent_datetime = CASE WHEN $2 = 'Sent' THEN now() ELSE sent_datetime END
WHERE notification_id = $1 AND status IN ('Failed','Sent') AND $2 IN ('Sent','Failed')
RETURNING notification_id, status, sent_datetime;

SELECT current_status, count(*) AS copy_count
FROM "LibTrack".inventory
GROUP BY current_status
ORDER BY current_status;

SELECT b.book_id, b.title, count(t.transaction_id) AS issue_count
FROM "LibTrack".book b
JOIN "LibTrack".inventory i ON i.book_id = b.book_id
JOIN "LibTrack".libtrack_transaction t ON t.inventory_id = i.inventory_id
WHERE t.transaction_type = 'Issue'
GROUP BY b.book_id, b.title
ORDER BY issue_count DESC, b.title
LIMIT $1;

SELECT date_trunc('month', borrow_date)::date AS month, transaction_type, count(*) AS event_count
FROM "LibTrack".libtrack_transaction
WHERE borrow_date >= $1::date AND borrow_date < $2::date
GROUP BY date_trunc('month', borrow_date), transaction_type
ORDER BY month, transaction_type;

SELECT u.user_id, u.name, sum(t.fine_amount) AS total_fines
FROM "LibTrack".libtrack_user u
JOIN "LibTrack".libtrack_transaction t ON t.user_id = u.user_id
WHERE t.return_date IS NOT NULL
GROUP BY u.user_id, u.name
HAVING sum(t.fine_amount) > 0
ORDER BY total_fines DESC, u.name
LIMIT $1 OFFSET $2;

SELECT coalesce(u.department_name, 'No department') AS department, sum(t.fine_amount) AS total_fines
FROM "LibTrack".libtrack_user u
JOIN "LibTrack".libtrack_transaction t ON t.user_id = u.user_id
WHERE t.return_date IS NOT NULL
GROUP BY coalesce(u.department_name, 'No department')
ORDER BY total_fines DESC;

SELECT ui.user_id, count(*) AS interest_count,
       array_agg(c.category_name ORDER BY c.category_name) AS interests
FROM "LibTrack".user_interest ui
JOIN "LibTrack".category c ON c.category_id = ui.category_id
WHERE ui.user_id = $1
GROUP BY ui.user_id;

SELECT status, count(*) AS request_count
FROM "LibTrack".libtrack_request
GROUP BY status
ORDER BY status;

SELECT b.book_id, b.title, count(DISTINCT r.request_id) AS request_count,
       count(DISTINCT i.inventory_id) AS copy_count
FROM "LibTrack".book b
LEFT JOIN "LibTrack".libtrack_request r ON r.book_id = b.book_id
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
GROUP BY b.book_id, b.title
ORDER BY request_count DESC, b.title
LIMIT $1;

SELECT t.transaction_id, t.user_id, u.name, t.inventory_id, i.book_id, b.title,
       t.transaction_type, t.borrow_date, t.due_date, t.return_date, t.fine_amount
FROM "LibTrack".libtrack_transaction t
JOIN "LibTrack".libtrack_user u ON u.user_id = t.user_id
JOIN "LibTrack".inventory i ON i.inventory_id = t.inventory_id
JOIN "LibTrack".book b ON b.book_id = i.book_id
WHERE ($1::varchar IS NULL OR t.transaction_type = $1)
  AND t.borrow_date >= $2::date AND t.borrow_date < $3::date
ORDER BY t.borrow_date DESC, t.transaction_id DESC
LIMIT $4 OFFSET $5;

SELECT "LibTrack".cancel_request($1::varchar, $2::varchar) AS cancelled_request_id;

SELECT "LibTrack".expire_reservations() AS expired_request_count;


UPDATE "LibTrack".libtrack_user
SET password = $2
WHERE user_id = $1
RETURNING user_id;

SELECT b.book_id, b.title, count(i.inventory_id) AS physical_copies
FROM "LibTrack".book b
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
GROUP BY b.book_id, b.title
HAVING count(i.inventory_id) = 0
ORDER BY b.title;

SELECT b.book_id, b.title,
       count(DISTINCT r.request_id) AS request_count,
       count(DISTINCT i.inventory_id) AS copy_count,
       count(DISTINCT r.request_id)::numeric / NULLIF(count(DISTINCT i.inventory_id), 0) AS request_per_copy
FROM "LibTrack".book b
LEFT JOIN "LibTrack".libtrack_request r ON r.book_id = b.book_id
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
GROUP BY b.book_id, b.title
ORDER BY request_per_copy DESC NULLS LAST, request_count DESC
LIMIT $1;

SELECT c.category_id, c.category_name, count(DISTINCT b.book_id) AS title_count,
       count(DISTINCT i.inventory_id) FILTER (WHERE i.current_status = 'Available') AS available_copies
FROM "LibTrack".category c
LEFT JOIN "LibTrack".book_category bc ON bc.category_id = c.category_id
LEFT JOIN "LibTrack".book b ON b.book_id = bc.book_id
LEFT JOIN "LibTrack".inventory i ON i.book_id = b.book_id
GROUP BY c.category_id, c.category_name
ORDER BY c.category_name;

UPDATE "LibTrack".libtrack_user
SET email = $2
WHERE user_id = $1
RETURNING user_id, email;

UPDATE "LibTrack".libtrack_user
SET role_id = $2
WHERE user_id = $1
RETURNING user_id, role_id;

UPDATE "LibTrack".category
SET category_name = $2
WHERE category_id = $1
RETURNING category_id, category_name;

DELETE FROM "LibTrack".category
WHERE category_id = $1
RETURNING category_id;

SELECT transaction_type, sum(fine_amount) AS total_fines, count(*) AS return_count
FROM "LibTrack".libtrack_transaction
WHERE return_date IS NOT NULL AND return_date >= $1::date AND return_date < $2::date
GROUP BY transaction_type
ORDER BY transaction_type;

SELECT count(*) AS overdue_loan_count
FROM "LibTrack".open_loans
WHERE current_due_date < CURRENT_DATE;

SELECT b.book_id, b.title, count(DISTINCT t.user_id) AS current_borrowers
FROM "LibTrack".book b
JOIN "LibTrack".inventory i ON i.book_id = b.book_id
JOIN "LibTrack".libtrack_transaction t ON t.inventory_id = i.inventory_id
WHERE i.current_status = 'Issued' AND t.transaction_type = 'Issue' AND t.return_date IS NULL
GROUP BY b.book_id, b.title
HAVING count(DISTINCT t.user_id) > 1
ORDER BY current_borrowers DESC, b.title;
