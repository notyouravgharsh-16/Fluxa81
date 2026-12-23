import type { PrintJobStatus } from "@prisma/client";

export const printJobLifecycle: PrintJobStatus[] = [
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
];

export function getPrintJobLifecycle() {
  return printJobLifecycle;
}
