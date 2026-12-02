BEGIN;
-- Read safe integration projections only through permission-checked server actions.
-- Old plaintext configurations must be re-saved with the server encryption key.
REVOKE ALL ON integration_connections FROM PUBLIC,anon,authenticated;
GRANT ALL ON integration_connections TO service_role;
COMMIT;
