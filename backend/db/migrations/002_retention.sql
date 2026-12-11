-- 002_retention.sql: Retention index and pruning helper for threat_events.
-- Rollback: DROP FUNCTION IF EXISTS cta.prune_old_events(integer); DROP INDEX IF EXISTS cta.idx_events_collected_at;

CREATE INDEX IF NOT EXISTS idx_events_collected_at ON cta.threat_events (collected_at);

CREATE OR REPLACE FUNCTION cta.prune_old_events(retain_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    deleted_count integer;
BEGIN
    DELETE FROM cta.threat_events
    WHERE observed_at < (NOW() AT TIME ZONE 'UTC') - make_interval(days => retain_days);
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;
