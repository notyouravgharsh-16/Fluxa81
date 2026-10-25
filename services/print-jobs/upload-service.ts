import { redirect } from "next/navigation";
import { prisma } from "@/database/client";
import { uploadFileSchema } from "@/features/print-jobs/schemas";
import type { UploadFileInput } from "@/features/print-jobs/schemas";
import { createAuditLog } from "@/services/audit/log";
import { requireCustomerContext } from "@/services/customer/customer-service";
import { transitionPrintJob } from "@/services/print-jobs/print-job-service";

const allowedMimeTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

export async function addPrintJobUpload(input: UploadFileInput) {
  // This legacy server action receives metadata only. Keeping it would create an
  // unprintable row, so callers must use POST /api/files/upload first.
  throw new Error("BINARY_REQUIRED: legacy metadata-only upload is disabled; use the multipart upload endpoint.");
}
