import type { PrintJobStatus } from "@prisma/client";

export const CONNECTOR_MUTABLE_STATUSES = [
  "CLAIMED",
  "PROCESSING",
  "PRINT_SUBMITTED",
  "PRINTING",
  "COMPLETED",
  "FAILED",
] as const;

export type ConnectorMutableStatus = (typeof CONNECTOR_MUTABLE_STATUSES)[number];

export const ACTIVE_INFLIGHT_JOB_STATUSES = [
  "CLAIMED",
  "PROCESSING",
  "PRINT_SUBMITTED",
  "PRINTING",
] as const satisfies readonly PrintJobStatus[];

export const PRE_SUBMISSION_CLAIM_STATUSES = [
  "CLAIMED",
  "PROCESSING",
] as const satisfies readonly PrintJobStatus[];

export const POST_SUBMISSION_INFLIGHT_STATUSES = [
  "PRINT_SUBMITTED",
  "PRINTING",
] as const satisfies readonly PrintJobStatus[];

export const TERMINAL_JOB_STATUSES = [
  "PRINT_COMPLETED",
  "COLLECTED",
  "COMPLETED",
  "CANCELLED",
  "FAILED",
] as const satisfies readonly PrintJobStatus[];

export const CANONICAL_ERROR_STAGES = [
  "CLAIM",
  "DOWNLOAD",
  "VERIFY",
  "NORMALIZE",
  "DISCOVERY",
  "SUBMIT",
  "MONITOR",
  "REPORT",
] as const;

export type CanonicalErrorStage = (typeof CANONICAL_ERROR_STAGES)[number];

export const COMPLETION_CONFIDENCE_VALUES = [
  "VERIFIED_HARDWARE",
  "UNCONFIRMED_TRANSPORT",
  "AMBIGUOUS_AFTER_SUBMIT",
] as const;

export type CompletionConfidence = (typeof COMPLETION_CONFIDENCE_VALUES)[number];

export const CONNECTOR_TRACE_EVENTS = [
  "DOWNLOADED",
  "VERIFIED",
  "SPOOLED",
  "RECONCILIATION_REQUIRED",
] as const;

export type ConnectorTraceEvent = (typeof CONNECTOR_TRACE_EVENTS)[number];

/** Normalizes legacy/platform-specific stage labels onto the unified cross-platform taxonomy. */
export function normalizeErrorStage(raw?: string | null): CanonicalErrorStage | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper) return undefined;
  if ((CANONICAL_ERROR_STAGES as readonly string[]).includes(upper)) {
    return upper as CanonicalErrorStage;
  }
  switch (upper) {
    case "PHYSICAL_DISPATCH":
    case "TRANSFER":
    case "DISPATCH":
    case "SPOOL":
      return "SUBMIT";
    case "WINDOWS_SPOOLER":
    case "SPOOLER":
    case "PRINT_MONITOR":
      return "MONITOR";
    case "RENDER":
    case "CONVERSION":
    case "NORMALIZATION":
      return "NORMALIZE";
    case "CAPABILITIES":
    case "PRINTER_DISCOVERY":
    case "DRIVER":
      return "DISCOVERY";
    case "INTEGRITY":
    case "CHECKSUM":
    case "VALIDATION":
      return "VERIFY";
    case "CONNECTOR":
    case "STATUS_SYNC":
      return "REPORT";
    default:
      return undefined;
  }
}

export function normalizeCompletionConfidence(raw?: string | null): CompletionConfidence | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase();
  if ((COMPLETION_CONFIDENCE_VALUES as readonly string[]).includes(upper)) {
    return upper as CompletionConfidence;
  }
  return undefined;
}

const ALLOWED_CONNECTOR_TRANSITIONS: Record<string, readonly string[]> = {
  RELEASED: ["CLAIMED"],
  WAITING_FOR_PRINTER: ["CLAIMED"],
  CLAIMED: ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING", "COMPLETED", "FAILED"],
  PROCESSING: ["PROCESSING", "PRINT_SUBMITTED", "PRINTING", "COMPLETED", "FAILED"],
  PRINT_SUBMITTED: ["PRINT_SUBMITTED", "PRINTING", "COMPLETED", "FAILED"],
  PRINTING: ["PRINTING", "COMPLETED", "FAILED"],
  COMPLETED: ["COMPLETED"],
  PRINT_COMPLETED: ["PRINT_COMPLETED"],
  COLLECTED: ["COLLECTED"],
  FAILED: ["FAILED"],
  CANCELLED: ["CANCELLED"],
  STUCK: ["STUCK"],
};

export type StatusValidationResult =
  | { valid: true; idempotent: boolean }
  | { valid: false; reason: string; code: "INVALID_STATUS" | "INVALID_STATUS_TRANSITION" | "TERMINAL_STATE_LOCKED" };

export function validateConnectorStatusTransition(
  fromStatus: PrintJobStatus | string,
  toStatus: string
): StatusValidationResult {
  if (!CONNECTOR_MUTABLE_STATUSES.includes(toStatus as ConnectorMutableStatus)) {
    return {
      valid: false,
      code: "INVALID_STATUS",
      reason: `Unsupported connector status "${toStatus}".`,
    };
  }

  if (fromStatus === toStatus) {
    return { valid: true, idempotent: true };
  }

  if ((TERMINAL_JOB_STATUSES as readonly string[]).includes(fromStatus)) {
    return {
      valid: false,
      code: "TERMINAL_STATE_LOCKED",
      reason: `Cannot transition terminal job from ${fromStatus} to ${toStatus} without explicit recovery.`,
    };
  }

  const allowed = ALLOWED_CONNECTOR_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    return {
      valid: false,
      code: "INVALID_STATUS_TRANSITION",
      reason: `Invalid or backward transition from ${fromStatus} to ${toStatus}; explicit recovery is required.`,
    };
  }

  return { valid: true, idempotent: false };
}

export type ClaimDecision =
  | { action: "CLAIM" }
  | { action: "TAKEOVER_EXPIRED_LEASE"; previousConnectorId: string | null }
  | { action: "IDEMPOTENT_SAME_CONNECTOR" }
  | { action: "REJECT_NOT_FOUND" }
  | { action: "REJECT_TERMINAL" }
  | { action: "REJECT_REQUIRES_RECOVERY" }
  | { action: "REJECT_NOT_RELEASED" }
  | { action: "REJECT_ALREADY_CLAIMED" };

export function evaluateClaimDecision(
  job: {
    status: PrintJobStatus | string;
    claimedByConnectorId?: string | null;
    claimExpiresAt?: Date | null;
  },
  connectorId: string,
  now: Date = new Date()
): ClaimDecision {
  if ((TERMINAL_JOB_STATUSES as readonly string[]).includes(job.status)) {
    return { action: "REJECT_TERMINAL" };
  }

  if (job.status === "STUCK") {
    return { action: "REJECT_REQUIRES_RECOVERY" };
  }

  if (job.status === "RELEASED" || job.status === "WAITING_FOR_PRINTER") {
    return { action: "CLAIM" };
  }

  if ((ACTIVE_INFLIGHT_JOB_STATUSES as readonly string[]).includes(job.status)) {
    if (!job.claimedByConnectorId) {
      return { action: "CLAIM" };
    }

    if (job.claimedByConnectorId === connectorId) {
      return { action: "IDEMPOTENT_SAME_CONNECTOR" };
    }

    const isExpired = Boolean(job.claimExpiresAt && job.claimExpiresAt.getTime() <= now.getTime());
    if (!isExpired) {
      return { action: "REJECT_ALREADY_CLAIMED" };
    }

    // Only pre-submission claims can be safely auto-reclaimed after lease expiry.
    if ((PRE_SUBMISSION_CLAIM_STATUSES as readonly string[]).includes(job.status)) {
      return {
        action: "TAKEOVER_EXPIRED_LEASE",
        previousConnectorId: job.claimedByConnectorId,
      };
    }

    return { action: "REJECT_REQUIRES_RECOVERY" };
  }

  return { action: "REJECT_NOT_RELEASED" };
}

export const ALLOWED_RECOVERY_TARGET_STATUSES = [
  "RELEASED",
  "WAITING_FOR_PRINTER",
  "FAILED",
  "COMPLETED",
] as const;

export type RecoveryTargetStatus = (typeof ALLOWED_RECOVERY_TARGET_STATUSES)[number];

export function canRecoverPrintJob(
  fromStatus: PrintJobStatus | string,
  toStatus: RecoveryTargetStatus
): boolean {
  if (!ALLOWED_RECOVERY_TARGET_STATUSES.includes(toStatus)) {
    return false;
  }
  const recoverableSources = new Set<string>([
    "STUCK",
    "FAILED",
    "CANCELLED",
    "CLAIMED",
    "PROCESSING",
    "PRINT_SUBMITTED",
    "PRINTING",
    "WAITING_FOR_PRINTER",
    "RELEASED",
  ]);
  return recoverableSources.has(fromStatus);
}

export function resolveEffectiveHeartbeatPrinterStatus(params: {
  reportedStatus: string;
  activeJobCount: number;
}): string {
  const { reportedStatus, activeJobCount } = params;
  // Hardware discovery polling reports ONLINE; never clobber an active printing printer back to ONLINE.
  if (activeJobCount > 0 && reportedStatus === "ONLINE") {
    return "BUSY";
  }
  return reportedStatus;
}
