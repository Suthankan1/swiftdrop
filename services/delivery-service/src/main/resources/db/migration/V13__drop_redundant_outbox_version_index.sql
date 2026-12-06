-- The aggregate/version uniqueness constraint owns an equivalent B-tree.
-- Fail and retry the migration if an active writer keeps the table lock busy.
SET LOCAL lock_timeout = '2s';
DROP INDEX idx_outbox_aggregate_version;
