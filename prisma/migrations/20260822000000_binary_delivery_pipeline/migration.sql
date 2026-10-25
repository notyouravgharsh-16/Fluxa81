-- Additive migration for the binary-delivery and connector-claim contract.
ALTER TABLE "Membership" ADD COLUMN IF NOT EXISTS "defaultPrinterId" TEXT;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimedByConnectorId" TEXT;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimedAt" TIMESTAMP(3);
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimExpiresAt" TIMESTAMP(3);
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimToken" TEXT;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "currentPrintAttemptId" TEXT;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "lastSpoolerJobId" TEXT;
ALTER TABLE "PrintJobFile" ADD COLUMN IF NOT EXISTS "checksumSha256" TEXT;
ALTER TABLE "PrintJobFile" ADD COLUMN IF NOT EXISTS "storageVerifiedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Membership_organizationId_defaultPrinterId_idx"
  ON "Membership" ("organizationId", "defaultPrinterId");
CREATE INDEX IF NOT EXISTS "PrintJobFile_storageKey_idx" ON "PrintJobFile" ("storageKey");
