-- 006: Phase 5. Database-level safeguards for returns, renewals and fines.
-- No tables or columns are added: Phases 1-4 already hold everything Phase 5 needs.

-- 1. A retried request can never create a second lifecycle event for the same issue.
--    An issue is issued once, renewed at most once (renewal_count is capped at 1), returned or lost
--    once, and its fine is assessed once. Other event types (for example FINE_ADJUSTED) can repeat.
CREATE UNIQUE INDEX transaction_events_once_per_issue_uq
  ON transaction_events (issue_id, event_type)
  WHERE issue_id IS NOT NULL
    AND event_type IN ('BOOK_ISSUED', 'BOOK_RENEWED', 'BOOK_RETURNED', 'BOOK_LOST', 'FINE_ASSESSED');

-- 2. A finalised fine is final. Corrections are rows in fine_adjustments, never edits of the fine itself.
CREATE OR REPLACE FUNCTION reject_finalized_fine_changes() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'fine % is finalized and cannot be changed; record a fine adjustment instead', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER fines_finalized_are_final
  BEFORE UPDATE ON fines
  FOR EACH ROW EXECUTE FUNCTION reject_finalized_fine_changes();
