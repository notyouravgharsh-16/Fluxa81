import { prisma } from "@/database/client";
import { deleteFileFromStorage } from "@/services/storage/supabase-storage";

export async function runRetentionCleanup() {
  const now = new Date();
  const cutoffCompleted24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const cutoffAbandoned24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  // 1. Completed jobs older than 24 hours with active storageKey
  const expiredCompletedFiles = await prisma.printJobFile.findMany({
    where: {
      storageKey: { not: null },
      printJob: {
        status: "COMPLETED",
        completedAt: { lte: cutoffCompleted24h },
      },
    },
    take: 50,
  });

  // 2. Abandoned/uncompleted jobs older than 24 hours with active storageKey
  const expiredAbandonedFiles = await prisma.printJobFile.findMany({
    where: {
      storageKey: { not: null },
      printJob: {
        status: { in: ["DRAFT", "UPLOADED", "CANCELLED", "FAILED"] },
        createdAt: { lte: cutoffAbandoned24h },
      },
    },
    take: 50,
  });

  const filesToDelete = [...expiredCompletedFiles, ...expiredAbandonedFiles];
  let cleanedCount = 0;
  let errorsCount = 0;

  for (const file of filesToDelete) {
    if (!file.storageKey) continue;
    try {
      await deleteFileFromStorage(file.storageKey);
      await prisma.printJobFile.update({
        where: { id: file.id },
        data: {
          storageKey: null,
          previewUrl: null,
          status: "FAILED",
          validationError: "BINARY_EXPIRED",
        },
      });
      cleanedCount++;
    } catch (err) {
      console.error(`[RETENTION_CLEANUP_ERROR] Failed to delete file ${file.id} (${file.storageKey}):`, err);
      errorsCount++;
    }
  }

  return {
    scanned: filesToDelete.length,
    cleanedCount,
    errorsCount,
  };
}
