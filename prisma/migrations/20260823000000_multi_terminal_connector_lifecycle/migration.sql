-- Forward migration: allow multiple independent connector terminals (e.g. Android + Windows)
-- to authenticate under the same organization API key while preserving per-terminal identity
-- and atomic job claim/lease recovery indexing.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Connector_apiKeyId_key'
  ) THEN
    ALTER TABLE "Connector" DROP CONSTRAINT "Connector_apiKeyId_key";
  END IF;
END $$;

DROP INDEX IF EXISTS "Connector_apiKeyId_key";

CREATE INDEX IF NOT EXISTS "Connector_organizationId_apiKeyId_idx"
  ON "Connector" ("organizationId", "apiKeyId");

CREATE INDEX IF NOT EXISTS "PrintJob_organizationId_status_claimExpiresAt_idx"
  ON "PrintJob" ("organizationId", "status", "claimExpiresAt");
