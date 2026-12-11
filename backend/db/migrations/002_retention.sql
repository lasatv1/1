-- 002: retention helper. Tables are unqualified, like 001 (resolved via the app role's search_path).
-- Rollback: DROP FUNCTION IF EXISTS prune_old_events(integer); DROP INDEX IF EXISTS threat_events_collected_idx;

CREATE INDEX IF NOT EXISTS threat_events_collected_idx ON threat_events (collected_at);

-- Deletes events last observed more than retain_days ago. Versions and indicator links cascade.
CREATE OR REPLACE FUNCTION prune_old_events(retain_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    deleted_count integer;
BEGIN
    IF retain_days < 1 THEN
        RAISE EXCEPTION 'retain_days must be >= 1';
    END IF;
    DELETE FROM threat_events WHERE last_seen < now() - make_interval(days => retain_days);
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;
