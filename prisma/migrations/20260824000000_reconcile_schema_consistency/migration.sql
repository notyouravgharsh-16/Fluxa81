-- Reconcile historical migration drift from 20260719170000_phase_13c_intelligence_platform
-- and 20260725000000_otp_expiry_queue_indexes so deployed database objects match prisma/schema.prisma 1:1.

-- DropForeignKey
ALTER TABLE "SavedSearch" DROP CONSTRAINT "SavedSearch_userId_fkey";

-- DropForeignKey
ALTER TABLE "SearchHistory" DROP CONSTRAINT "SearchHistory_userId_fkey";

-- DropIndex
DROP INDEX "AiAnalyticsSnapshot_organizationId_periodStart_key";

-- DropIndex
DROP INDEX "AutomationExecution_printJobId_createdAt_idx";

-- DropIndex
DROP INDEX "AutomationExecution_ruleId_createdAt_idx";

-- DropIndex
DROP INDEX "PrintJob_org_status_updated_idx";

-- DropIndex
DROP INDEX "PrintJobOtp_status_expires_printJob_idx";

-- DropIndex
DROP INDEX "SavedSearch_organizationId_userId_createdAt_idx";

-- DropIndex
DROP INDEX "SavedSearch_scope_idx";

-- DropIndex
DROP INDEX "SearchHistory_organizationId_userId_createdAt_idx";

-- DropIndex
DROP INDEX "SearchHistory_query_idx";

-- AlterTable
ALTER TABLE "AiAnalyticsSnapshot" DROP COLUMN "costOptimization",
DROP COLUMN "customerInsights",
DROP COLUMN "employeeProductivity",
DROP COLUMN "inkUsage",
DROP COLUMN "ocrPerformance",
DROP COLUMN "organizationInsights",
DROP COLUMN "paperSavings",
DROP COLUMN "printTrends",
DROP COLUMN "queueEfficiency",
DROP COLUMN "recommendationStats",
DROP COLUMN "systemHealth",
DROP COLUMN "updatedAt",
ADD COLUMN "metrics" JSONB NOT NULL;

-- AlterTable
ALTER TABLE "AutomationExecution" DROP COLUMN "actionsApplied",
DROP COLUMN "errorCode",
DROP COLUMN "errorMessage",
DROP COLUMN "matched",
ADD COLUMN "error" TEXT,
ADD COLUMN "logs" JSONB,
ADD COLUMN "triggeredBy" TEXT,
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "SavedSearch" DROP COLUMN "sort",
ADD COLUMN "isGlobal" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "organizationId" DROP NOT NULL,
ALTER COLUMN "userId" SET NOT NULL;

-- AlterTable
ALTER TABLE "SearchHistory" ALTER COLUMN "userId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "AutomationExecution_ruleId_status_idx" ON "AutomationExecution"("ruleId", "status");

-- CreateIndex
CREATE INDEX "SavedSearch_organizationId_idx" ON "SavedSearch"("organizationId");

-- CreateIndex
CREATE INDEX "SavedSearch_userId_isGlobal_idx" ON "SavedSearch"("userId", "isGlobal");

-- CreateIndex
CREATE INDEX "SearchHistory_organizationId_createdAt_idx" ON "SearchHistory"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "SearchHistory_userId_createdAt_idx" ON "SearchHistory"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "SavedSearch" ADD CONSTRAINT "SavedSearch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchHistory" ADD CONSTRAINT "SearchHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "AiUsageStatistic_organizationId_providerId_modelId_featureKey_p" RENAME TO "AiUsageStatistic_organizationId_providerId_modelId_featureK_key";
