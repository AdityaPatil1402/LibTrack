 

BEGIN;

CREATE SCHEMA IF NOT EXISTS "LibTrack";
SET search_path TO "LibTrack", public;

CREATE SEQUENCE IF NOT EXISTS "LibTrack".user_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".category_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".book_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".inventory_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".transaction_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".request_id_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS "LibTrack".notification_id_seq START WITH 1;

CREATE TABLE IF NOT EXISTS "LibTrack".role (
    role_id varchar(10) PRIMARY KEY,
    role_name varchar(30) NOT NULL UNIQUE
      CHECK (role_name IN ('Student','Librarian','Admin'))
);

CREATE TABLE IF NOT EXISTS "LibTrack".libtrack_user (
    user_id varchar(10) PRIMARY KEY DEFAULT ('US' || lpad(nextval('"LibTrack".user_id_seq')::text, 6, '0')),
    role_id varchar(10) NOT NULL REFERENCES "LibTrack".role(role_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    department_name varchar(100),
    email varchar(100) NOT NULL UNIQUE CHECK (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    password text NOT NULL CHECK (btrim(password) <> ''),
    phone varchar(20) CHECK (phone IS NULL OR phone ~ '^[0-9+() -]{7,20}$'),
    joining_year smallint CHECK (joining_year IS NULL OR joining_year BETWEEN 1900 AND 2200)
);

CREATE TABLE IF NOT EXISTS "LibTrack".category (
    category_id varchar(10) PRIMARY KEY DEFAULT ('CA' || lpad(nextval('"LibTrack".category_id_seq')::text, 6, '0')),
    category_name varchar(50) NOT NULL UNIQUE CHECK (btrim(category_name) <> '')
);

CREATE TABLE IF NOT EXISTS "LibTrack".book (
    book_id varchar(10) PRIMARY KEY DEFAULT ('BK' || lpad(nextval('"LibTrack".book_id_seq')::text, 6, '0')),
    title varchar(200) NOT NULL CHECK (btrim(title) <> ''),
    isbn varchar(20) UNIQUE,
    author varchar(150),
    publisher_name varchar(100),
    published_year smallint CHECK (published_year IS NULL OR published_year BETWEEN 1000 AND 2200),
    edition varchar(20),
    description text
);

CREATE TABLE IF NOT EXISTS "LibTrack".book_category (
    book_id varchar(10) NOT NULL REFERENCES "LibTrack".book(book_id) ON DELETE CASCADE,
    category_id varchar(10) NOT NULL REFERENCES "LibTrack".category(category_id) ON DELETE RESTRICT,
    PRIMARY KEY (book_id, category_id)
);

CREATE TABLE IF NOT EXISTS "LibTrack".user_interest (
    user_id varchar(10) NOT NULL REFERENCES "LibTrack".libtrack_user(user_id) ON DELETE CASCADE,
    category_id varchar(10) NOT NULL REFERENCES "LibTrack".category(category_id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, category_id)
);

CREATE TABLE IF NOT EXISTS "LibTrack".inventory (
    inventory_id varchar(10) PRIMARY KEY DEFAULT ('IV' || lpad(nextval('"LibTrack".inventory_id_seq')::text, 6, '0')),
    book_id varchar(10) NOT NULL REFERENCES "LibTrack".book(book_id) ON DELETE RESTRICT,
    location varchar(50) CHECK (location IS NULL OR location ~ '^Shelf [0-9]{2}$'),
    current_status varchar(20) NOT NULL DEFAULT 'Available'
      CHECK (current_status IN ('Available','Issued','On Hold','Damaged','Lost'))
);

CREATE TABLE IF NOT EXISTS "LibTrack".libtrack_transaction (
    transaction_id varchar(10) PRIMARY KEY DEFAULT
      ('TX' || lpad(nextval('"LibTrack".transaction_id_seq')::text, 6, '0')),
    user_id varchar(10) NOT NULL REFERENCES "LibTrack".libtrack_user(user_id) ON DELETE RESTRICT,
    inventory_id varchar(10) NOT NULL REFERENCES "LibTrack".inventory(inventory_id) ON DELETE RESTRICT,
    transaction_type varchar(15) NOT NULL
      CHECK (transaction_type IN ('Issue','Return','Renew','Damage','Loss','Replacement')),
    borrow_date date NOT NULL,
    due_date date NOT NULL,
    return_date date,
    fine_amount numeric(8,2) NOT NULL DEFAULT 0
      CHECK (fine_amount >= 0 AND mod(fine_amount, 10) = 0),
    CHECK (due_date >= borrow_date),
    CHECK (return_date IS NULL OR return_date >= borrow_date)
);

CREATE TABLE IF NOT EXISTS "LibTrack".libtrack_request (
    request_id varchar(10) PRIMARY KEY DEFAULT
      ('RQ' || lpad(nextval('"LibTrack".request_id_seq')::text, 6, '0')),
    user_id varchar(10) NOT NULL REFERENCES "LibTrack".libtrack_user(user_id) ON DELETE RESTRICT,
    book_id varchar(10) NOT NULL REFERENCES "LibTrack".book(book_id) ON DELETE RESTRICT,
    request_timestamp timestamp NOT NULL DEFAULT now(),
    request_type varchar(20) NOT NULL DEFAULT 'Reserve' CHECK (request_type = 'Reserve'),
    expiry_date date,
    status varchar(20) NOT NULL DEFAULT 'Pending'
      CHECK (status IN ('Pending','Approved','Fulfilled','Cancelled','Expired')),
    CHECK (expiry_date IS NULL OR expiry_date >= request_timestamp::date)
);

CREATE TABLE IF NOT EXISTS "LibTrack".notification (
    notification_id varchar(10) PRIMARY KEY DEFAULT
      ('NT' || lpad(nextval('"LibTrack".notification_id_seq')::text, 6, '0')),
    user_id varchar(10) NOT NULL REFERENCES "LibTrack".libtrack_user(user_id) ON DELETE RESTRICT,
    request_id varchar(10) REFERENCES "LibTrack".libtrack_request(request_id) ON DELETE SET NULL,
    transaction_id varchar(10) REFERENCES "LibTrack".libtrack_transaction(transaction_id) ON DELETE SET NULL,
    message text NOT NULL CHECK (btrim(message) <> ''),
    sent_datetime timestamp,
    status varchar(10) NOT NULL CHECK (status IN ('Sent','Failed','Read'))
);

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS book_title_trgm_idx ON "LibTrack".book USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS book_author_trgm_idx ON "LibTrack".book USING gin (author gin_trgm_ops);
CREATE INDEX IF NOT EXISTS book_isbn_trgm_idx ON "LibTrack".book USING gin (isbn gin_trgm_ops);
CREATE UNIQUE INDEX IF NOT EXISTS libtrack_user_email_lower_uq ON "LibTrack".libtrack_user (lower(email));
CREATE INDEX IF NOT EXISTS transaction_user_history_idx ON "LibTrack".libtrack_transaction(user_id, borrow_date DESC, transaction_id DESC);
CREATE INDEX IF NOT EXISTS transaction_copy_history_idx ON "LibTrack".libtrack_transaction(inventory_id, borrow_date DESC, transaction_id DESC);
CREATE INDEX IF NOT EXISTS request_waitlist_idx ON "LibTrack".libtrack_request(book_id, request_timestamp, request_id) WHERE status = 'Pending';
CREATE INDEX IF NOT EXISTS notification_inbox_idx ON "LibTrack".notification(user_id, sent_datetime DESC, notification_id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_issue_per_copy_idx
  ON "LibTrack".libtrack_transaction(inventory_id)
  WHERE transaction_type = 'Issue' AND return_date IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_active_request_per_member_book_idx
  ON "LibTrack".libtrack_request(user_id, book_id)
  WHERE status IN ('Pending','Approved');

COMMIT;




