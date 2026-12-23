import { z } from "zod";
import { customerUploadConfigurationSchema } from "@/features/customer/upload-schemas";

export const printJobStatusValues = [
  "DRAFT",
  "UPLOADED",
  "VALIDATING",
  "QUEUED",
  "ASSIGNED",
  "READY",
  "OTP_GENERATED",
  "OTP_VERIFIED",
  "WAITING_FOR_PRINTER",
  "RELEASED",
  "CLAIMED",
  "PROCESSING",
  "PRINT_SUBMITTED",
  "PRINTING",
  "PRINT_COMPLETED",
  "COLLECTED",
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "STUCK",
] as const;

export const printJobQuerySchema = z.object({
  q: z.string().trim().optional(),
  status: z.enum([...printJobStatusValues, "all"]).default("all"),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(10),
});

export const createPrintJobSchema = customerUploadConfigurationSchema.extend({
  id: z.string().trim().optional(),
  organizationId: z.string().trim().optional(),
  title: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).optional().or(z.literal("")),
  pageCount: z.coerce.number().int().positive().optional(),
  estimatedCost: z.coerce.number().nonnegative().optional(),
  fileHistory: z.string().trim().max(1000).optional().or(z.literal("")),
  files: z
    .array(
      z.object({
        fileName: z.string().min(1),
        fileSize: z.number().int().positive(),
        mimeType: z.string().min(1),
        pageCount: z.number().int().positive().optional(),
        previewUrl: z.string().optional().nullable(),
        storageKey: z.string().max(512).optional().nullable(),
        checksumSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional().nullable(),
      }),
    )
    .optional(),
});

export const uploadFileSchema = z.object({
  printJobId: z.string().min(1),
  fileName: z.string().trim().min(1).max(240),
  fileSize: z.coerce
    .number()
    .int()
    .positive()
    .max(100 * 1024 * 1024),
  mimeType: z.string().trim().min(3).max(120),
});

export type PrintJobQuery = z.infer<typeof printJobQuerySchema>;
export type CreatePrintJobInput = z.infer<typeof createPrintJobSchema>;
export type UploadFileInput = z.infer<typeof uploadFileSchema>;
