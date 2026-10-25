import type { PrintJobStatus } from "@prisma/client";

export const printJobLifecycle: PrintJobStatus[] = [
  "DRAFT",
  "UPLOADED",
  "VALIDATING",
  "QUEUED",
  "ASSIGNED",
  "WAITING_FOR_PRINTER",
  "RELEASED",
  "CLAIMED",
  "PROCESSING",
  "PRINT_SUBMITTED",
  "PRINTING",
  "READY",
  "OTP_GENERATED",
  "COLLECTED",
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "STUCK",
];

export function getPrintJobLifecycle() {
  return printJobLifecycle;
}
