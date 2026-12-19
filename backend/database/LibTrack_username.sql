BEGIN;
ALTER TABLE "LibTrack".libtrack_user ADD COLUMN IF NOT EXISTS username varchar(30);
LOCK TABLE "LibTrack".libtrack_user IN SHARE ROW EXCLUSIVE MODE;
DO $names$
DECLARE
  member record;
  base text;
  candidate text;
  suffix text;
  n integer;
BEGIN
  FOR member IN
    SELECT user_id, name FROM "LibTrack".libtrack_user
    WHERE username IS NULL OR username = user_id OR username !~ '[A-Za-z]'
    ORDER BY user_id
  LOOP
    base := trim(both '.' from regexp_replace(lower(member.name), '[^a-z]+', '.', 'g'));
    IF length(base) < 3 OR base IN ('admin','administrator','root','system','libtrack','support','librarian') THEN
      base := 'member.' || base || lower(member.user_id);
    END IF;
    n := 1;
    LOOP
      suffix := CASE WHEN n = 1 THEN '' ELSE n::text END;
      candidate := rtrim(left(base, 30 - length(suffix)), '.') || suffix;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "LibTrack".libtrack_user WHERE lower(username) = candidate
      );
      n := n + 1;
    END LOOP;
    UPDATE "LibTrack".libtrack_user SET username = candidate WHERE user_id = member.user_id;
  END LOOP;
END
$names$;
ALTER TABLE "LibTrack".libtrack_user ALTER COLUMN username SET NOT NULL;
ALTER TABLE "LibTrack".libtrack_user DROP CONSTRAINT IF EXISTS libtrack_username_format;
ALTER TABLE "LibTrack".libtrack_user ADD CONSTRAINT libtrack_username_format
  CHECK (username ~ '^[A-Za-z0-9_.]{3,30}$');
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_uq
  ON "LibTrack".libtrack_user (lower(username));
COMMIT;
