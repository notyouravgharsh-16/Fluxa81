import test from "node:test";
import assert from "node:assert/strict";
import { createConnectorService } from "@/services/connector/connector-service";
import { logger } from "@/services/audit/logger";
import {
  CANONICAL_ERROR_STAGES,
  COMPLETION_CONFIDENCE_VALUES,
  normalizeCompletionConfidence,
  normalizeErrorStage,
  validateConnectorStatusTransition,
} from "@/services/print-jobs/status-machine";

function createContractDb(seed?: { printJobs?: any[]; printJobFiles?: any[]; printers?: any[] }) {
  const db = {
    connectors: [
      { id: "android_term_1", organizationId: "org_1", apiKeyId: "k1", status: "ONLINE" },
      { id: "win_term_1", organizationId: "org_1", apiKeyId: "k1", status: "ONLINE" },
    ],
    printers: seed?.printers ?? [
      { id: "prn_ipp", organizationId: "org_1", connectorId: "android_term_1", name: "HP IPP", status: "ONLINE", driver: "IPP" },
      { id: "prn_win", organizationId: "org_1", connectorId: "win_term_1", name: "Canon Win", status: "ONLINE", driver: "WINDOWS_SPOOLER" },
    ],
    printJobs: seed?.printJobs ?? [],
    printJobFiles: seed?.printJobFiles ?? [],
    printJobEvents: [] as any[],
  };

  function hydrate(job: any) {
    return {
      ...job,
      files: db.printJobFiles.filter((f) => f.printJobId === job.id),
      printer: job.printerId ? db.printers.find((p) => p.id === job.printerId) ?? null : null,
    };
  }

  const prisma = {
    $transaction: async (fn: any) => fn(prisma),
    connector: {
      findUnique: async ({ where }: any) => db.connectors.find((c) => c.id === where.id) ?? null,
    },
    printer: {
      findFirst: async ({ where }: any) =>
        db.printers.find((p) => p.organizationId === where.organizationId && (!where.id || p.id === where.id)) ?? null,
      findMany: async ({ where }: any) => db.printers.filter((p) => p.organizationId === where.organizationId),
      update: async ({ where, data }: any) => {
        const p = db.printers.find((item) => item.id === where.id);
        Object.assign(p, data);
        return p;
      },
    },
    printJob: {
      findFirst: async ({ where }: any) => {
        const found = db.printJobs.find(
          (j) => j.id === where.id && (!where.organizationId || j.organizationId === where.organizationId)
        );
        return found ? hydrate(found) : null;
      },
      count: async ({ where }: any) =>
        db.printJobs.filter(
          (j) =>
            j.organizationId === where.organizationId &&
            (!where.printerId || j.printerId === where.printerId) &&
            (!where.status?.in || where.status.in.includes(j.status))
        ).length,
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const j of db.printJobs) {
          if (where.id && j.id !== where.id) continue;
          if (where.organizationId && j.organizationId !== where.organizationId) continue;
          if (typeof where.status === "string" && j.status !== where.status) continue;
          if (where.status?.in && !where.status.in.includes(j.status)) continue;
          for (const [k, v] of Object.entries(data)) {
            if (v !== undefined) j[k] = v;
          }
          count++;
        }
        return { count };
      },
      update: async ({ where, data }: any) => {
        const j = db.printJobs.find((item) => item.id === where.id);
        for (const [k, v] of Object.entries(data)) {
          if (v !== undefined) j[k] = v;
        }
        return hydrate(j);
      },
    },
    printJobEvent: {
      create: async ({ data }: any) => {
        const ev = { id: `ev_${db.printJobEvents.length + 1}`, createdAt: new Date(), ...data };
        db.printJobEvents.push(ev);
        return ev;
      },
      findMany: async ({ where }: any) => db.printJobEvents.filter((e) => e.printJobId === where.printJobId),
    },
  };

  return { db, prisma };
}

function makeService(prisma: any) {
  return createConnectorService({
    prisma,
    logger,
    upsertPrinterFromDiscovery: async () => {
      throw new Error("unused");
    },
    updatePrinterTelemetry: async () => {
      throw new Error("unused");
    },
    createSignedFileUrl: async (key: string) => `https://storage.example/${key}?sig=ok`,
    now: () => new Date("2026-12-23T05:00:00Z"),
  });
}

test("unified error taxonomy and completion confidence normalization", () => {
  for (const stage of CANONICAL_ERROR_STAGES) {
    assert.equal(normalizeErrorStage(stage), stage);
  }
  assert.equal(normalizeErrorStage("CONNECTOR"), "REPORT");
  assert.equal(normalizeErrorStage("PHYSICAL_DISPATCH"), "SUBMIT");
  assert.equal(normalizeErrorStage("WINDOWS_SPOOLER"), "MONITOR");
  assert.equal(normalizeErrorStage("RENDER"), "NORMALIZE");
  assert.equal(normalizeErrorStage("CAPABILITIES"), "DISCOVERY");
  assert.equal(normalizeErrorStage("CHECKSUM"), "VERIFY");

  for (const conf of COMPLETION_CONFIDENCE_VALUES) {
    assert.equal(normalizeCompletionConfidence(conf), conf);
  }
  assert.equal(normalizeCompletionConfidence("UNKNOWN_VALUE"), undefined);
});

test("Windows and Android valid sequences succeed and reject backward terminal regressions", async () => {
  const { db, prisma } = createContractDb({
    printJobs: [
      { id: "job_win", organizationId: "org_1", printerId: "prn_win", status: "RELEASED" },
      { id: "job_and", organizationId: "org_1", printerId: "prn_ipp", status: "RELEASED" },
    ],
    printJobFiles: [
      { id: "f1", printJobId: "job_win", storageKey: "k1", checksumSha256: "a".repeat(64), storageVerifiedAt: new Date() },
      { id: "f2", printJobId: "job_and", storageKey: "k2", checksumSha256: "b".repeat(64), storageVerifiedAt: new Date() },
    ],
  });
  const service = makeService(prisma);

  // Windows verified spooler sequence
  await service.claimPrintJob("org_1", "win_term_1", "job_win", "prn_win");
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "CLAIMED");
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "PROCESSING");
  await service.recordJobEvent("org_1", "win_term_1", "job_win", "DOWNLOADED", { idempotencyKey: "win:dl" });
  await service.recordJobEvent("org_1", "win_term_1", "job_win", "VERIFIED", { idempotencyKey: "win:ver" });
  await service.recordJobEvent("org_1", "win_term_1", "job_win", "SPOOLED", { idempotencyKey: "att_win:sp" });
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "PRINT_SUBMITTED", {
    printAttemptId: "att_win",
    completionConfidence: "UNCONFIRMED_TRANSPORT",
  });
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "PRINTING", {
    printAttemptId: "att_win",
    spoolerJobId: "14",
  });
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "COMPLETED", {
    printAttemptId: "att_win",
    spoolerJobId: "14",
    completionConfidence: "VERIFIED_HARDWARE",
  });

  // Terminal regression rejected
  await assert.rejects(
    () => service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_win", "PROCESSING"),
    /TERMINAL_STATE_LOCKED/
  );
  assert.equal(validateConnectorStatusTransition("FAILED", "PRINTING").valid, false);
  assert.equal(validateConnectorStatusTransition("STUCK", "COMPLETED").valid, false);

  // Android verified IPP sequence
  await service.claimPrintJob("org_1", "android_term_1", "job_and", "prn_ipp");
  await service.updatePrintJobStatusFromConnector("org_1", "android_term_1", "job_and", "PROCESSING");
  await service.recordJobEvent("org_1", "android_term_1", "job_and", "DOWNLOADED", { idempotencyKey: "and:dl" });
  await service.recordJobEvent("org_1", "android_term_1", "job_and", "VERIFIED", { idempotencyKey: "and:ver" });
  await service.recordJobEvent("org_1", "android_term_1", "job_and", "SPOOLED", { idempotencyKey: "att_and:sp" });
  await service.updatePrintJobStatusFromConnector("org_1", "android_term_1", "job_and", "PRINT_SUBMITTED", {
    printAttemptId: "att_and",
    spoolerJobId: "77",
    completionConfidence: "VERIFIED_HARDWARE",
  });
  await service.updatePrintJobStatusFromConnector("org_1", "android_term_1", "job_and", "COMPLETED", {
    printAttemptId: "att_and",
    spoolerJobId: "77",
    completionConfidence: "VERIFIED_HARDWARE",
  });

  assert.equal(db.printJobs.find((j) => j.id === "job_win").status, "COMPLETED");
  assert.equal(db.printJobs.find((j) => j.id === "job_and").status, "COMPLETED");
});

test("duplicate idempotent status and event retries do not duplicate rows or regress state", async () => {
  const { db, prisma } = createContractDb({
    printJobs: [{ id: "job_idem", organizationId: "org_1", printerId: "prn_win", status: "RELEASED" }],
    printJobFiles: [
      { id: "f1", printJobId: "job_idem", storageKey: "k1", checksumSha256: "a".repeat(64), storageVerifiedAt: new Date() },
    ],
  });
  const service = makeService(prisma);

  await service.claimPrintJob("org_1", "win_term_1", "job_idem", "prn_win");
  await service.recordJobEvent("org_1", "win_term_1", "job_idem", "DOWNLOADED", { idempotencyKey: "k_dl_1" });
  await service.recordJobEvent("org_1", "win_term_1", "job_idem", "DOWNLOADED", { idempotencyKey: "k_dl_1" });
  const dlEvents = db.printJobEvents.filter((e) => e.metadata?.eventType === "DOWNLOADED");
  assert.equal(dlEvents.length, 1);

  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_idem", "PRINT_SUBMITTED", {
    printAttemptId: "att_1",
    completionConfidence: "UNCONFIRMED_TRANSPORT",
  });
  // Same printAttemptId retry is idempotent
  await service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_idem", "PRINT_SUBMITTED", {
    printAttemptId: "att_1",
    completionConfidence: "UNCONFIRMED_TRANSPORT",
  });

  // Conflicting second printAttemptId is rejected cleanly
  await assert.rejects(
    () =>
      service.updatePrintJobStatusFromConnector("org_1", "win_term_1", "job_idem", "PRINT_SUBMITTED", {
        printAttemptId: "att_2",
      }),
    /CONCURRENT_PRINT_ATTEMPT_CONFLICT/
  );
});

test("fire-and-forget unconfirmed delivery and partial multi-file failure route to RECONCILIATION_REQUIRED", async () => {
  const { db, prisma } = createContractDb({
    printJobs: [{ id: "job_partial", organizationId: "org_1", printerId: "prn_ipp", status: "RELEASED" }],
    printJobFiles: [
      { id: "f1", printJobId: "job_partial", storageKey: "k1", checksumSha256: "a".repeat(64), storageVerifiedAt: new Date() },
      { id: "f2", printJobId: "job_partial", storageKey: "k2", checksumSha256: "b".repeat(64), storageVerifiedAt: new Date() },
    ],
  });
  const service = makeService(prisma);

  await service.claimPrintJob("org_1", "android_term_1", "job_partial", "prn_ipp");
  await service.updatePrintJobStatusFromConnector("org_1", "android_term_1", "job_partial", "PRINT_SUBMITTED", {
    printAttemptId: "att_mf",
    errorStage: "PHYSICAL_DISPATCH", // Legacy alias normalized to SUBMIT
    errorCode: "SOCKET_ERROR",
    completionConfidence: "AMBIGUOUS_AFTER_SUBMIT",
  });
  await service.recordJobEvent("org_1", "android_term_1", "job_partial", "RECONCILIATION_REQUIRED", {
    idempotencyKey: "att_mf:rec",
    errorStage: "WINDOWS_SPOOLER", // Legacy alias normalized to MONITOR
    completionConfidence: "AMBIGUOUS_AFTER_SUBMIT",
  });

  const job = db.printJobs.find((j) => j.id === "job_partial");
  assert.equal(job.status, "PRINT_SUBMITTED"); // Never falsely COMPLETED or reset to RELEASED
  const submitEvent = db.printJobEvents.find((e) => e.toStatus === "PRINT_SUBMITTED");
  assert.equal(submitEvent.metadata.errorStage, "SUBMIT");
  assert.equal(submitEvent.metadata.completionConfidence, "AMBIGUOUS_AFTER_SUBMIT");

  const recEvent = db.printJobEvents.find((e) => e.metadata?.eventType === "RECONCILIATION_REQUIRED");
  assert.equal(recEvent.metadata.errorStage, "MONITOR");
  assert.equal(recEvent.metadata.completionConfidence, "AMBIGUOUS_AFTER_SUBMIT");
});
