import test from "node:test";
import assert from "node:assert/strict";
import { createConnectorService } from "@/services/connector/connector-service";
import { createTestPrintService } from "@/services/printers/test-print-service";
import {
  createPrismaClient,
  validateDatabaseConfig,
} from "@/database/client";
import { validateMongoConfig, getDb, getGridFSBucket } from "@/lib/mongodb";
import {
  createSignedFileUrl,
  getStorageSecret,
  verifyStorageSignature,
} from "@/services/storage/supabase-storage";
import { logger } from "@/services/audit/logger";
import {
  evaluateClaimDecision,
  validateConnectorStatusTransition,
  resolveEffectiveHeartbeatPrinterStatus,
} from "@/services/print-jobs/status-machine";

type InMemoryDb = {
  connectors: any[];
  printers: any[];
  printJobs: any[];
  printJobFiles: any[];
  printJobEvents: any[];
  apiKeys: any[];
  organizations: any[];
};

function matchesWhere(row: Record<string, any>, where: Record<string, any> | undefined): boolean {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (key === "OR" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesWhere(row, sub))) return false;
      continue;
    }
    if (key === "AND" && Array.isArray(cond)) {
      if (!cond.every((sub) => matchesWhere(row, sub))) return false;
      continue;
    }
    if (key === "printer" && cond && typeof cond === "object") {
      if (!row._printer || !matchesWhere(row._printer, cond)) return false;
      continue;
    }
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond && Array.isArray(cond.in)) {
        if (!cond.in.includes(row[key])) return false;
      }
      if ("notIn" in cond && Array.isArray(cond.notIn)) {
        if (cond.notIn.includes(row[key])) return false;
      }
      if ("not" in cond) {
        if (row[key] === cond.not) return false;
      }
      if ("lt" in cond) {
        if (!row[key] || new Date(row[key]).getTime() >= new Date(cond.lt).getTime()) return false;
      }
      if ("startsWith" in cond) {
        if (!String(row[key] ?? "").startsWith(String(cond.startsWith))) return false;
      }
      continue;
    }
    if (cond === null) {
      if ((row[key] ?? null) !== null) return false;
      continue;
    }
    if (row[key] !== cond) return false;
  }
  return true;
}

function createInMemoryPrisma(seed: Partial<InMemoryDb> = {}) {
  const db: InMemoryDb = {
    connectors: seed.connectors ? [...seed.connectors] : [],
    printers: seed.printers ? [...seed.printers] : [],
    printJobs: seed.printJobs ? [...seed.printJobs] : [],
    printJobFiles: seed.printJobFiles ? [...seed.printJobFiles] : [],
    printJobEvents: seed.printJobEvents ? [...seed.printJobEvents] : [],
    apiKeys: seed.apiKeys ? [...seed.apiKeys] : [],
    organizations: seed.organizations ? [...seed.organizations] : [],
  };

  let txLock = Promise.resolve();

  function attachRelations(job: any) {
    return {
      ...job,
      files: db.printJobFiles.filter((f) => f.printJobId === job.id),
      printer: job.printerId ? db.printers.find((p) => p.id === job.printerId) ?? null : null,
      _printer: job.printerId ? db.printers.find((p) => p.id === job.printerId) ?? null : null,
    };
  }

  function hydratePrinter(printer: any) {
    return {
      ...printer,
      connector: printer.connectorId
        ? db.connectors.find((c) => c.id === printer.connectorId) ?? null
        : null,
    };
  }

  const client: any = {
    $db: db,
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      let result: any;
      const run = txLock.then(async () => {
        // Yield microtask to preserve genuine async race testing between concurrent callers.
        await Promise.resolve();
        result = await fn(client);
      });
      txLock = run.catch(() => undefined);
      await run;
      return result;
    },
    organizationApiKey: {
      findUnique: async ({ where }: any) => {
        const key = db.apiKeys.find((k) => k.key === where.key || k.id === where.id) ?? null;
        if (!key) return null;
        const organization = db.organizations.find((o) => o.id === key.organizationId) ?? null;
        return { ...key, organization };
      },
      update: async ({ where, data }: any) => {
        const k = db.apiKeys.find((x) => x.id === where.id);
        if (k) Object.assign(k, data);
        return k;
      },
    },
    connector: {
      findUnique: async ({ where }: any) => {
        return db.connectors.find((c) => c.id === where.id) ?? null;
      },
      findFirst: async ({ where }: any) => {
        return db.connectors.find((c) => matchesWhere(c, where)) ?? null;
      },
      create: async ({ data }: any) => {
        const created = { createdAt: new Date(), updatedAt: new Date(), ...data };
        db.connectors.push(created);
        return created;
      },
      update: async ({ where, data }: any) => {
        const c = db.connectors.find((x) => x.id === where.id);
        if (!c) throw new Error("Connector not found");
        Object.assign(c, data, { updatedAt: new Date() });
        return c;
      },
    },
    printer: {
      findFirst: async ({ where, include }: any) => {
        const p = db.printers.find((x) => matchesWhere(x, where)) ?? null;
        if (!p) return null;
        return include?.connector ? hydratePrinter(p) : p;
      },
      findUnique: async ({ where }: any) => {
        if (where.id) return db.printers.find((x) => x.id === where.id) ?? null;
        if (where.organizationId_macAddress) {
          return (
            db.printers.find(
              (x) =>
                x.organizationId === where.organizationId_macAddress.organizationId &&
                x.macAddress === where.organizationId_macAddress.macAddress
            ) ?? null
          );
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const p = db.printers.find((x) => x.id === where.id);
        if (!p) throw new Error("Printer not found");
        Object.assign(p, data, { updatedAt: new Date() });
        return p;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const p of db.printers) {
          if (matchesWhere(p, where)) {
            Object.assign(p, data, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      },
    },
    printJob: {
      findFirst: async ({ where, include }: any) => {
        const job = db.printJobs.find((j) => matchesWhere(attachRelations(j), where)) ?? null;
        if (!job) return null;
        return include ? attachRelations(job) : job;
      },
      findMany: async ({ where, include }: any) => {
        const matched = db.printJobs.filter((j) => matchesWhere(attachRelations(j), where));
        return include ? matched.map(attachRelations) : matched;
      },
      count: async ({ where }: any) => {
        return db.printJobs.filter((j) => matchesWhere(attachRelations(j), where)).length;
      },
      create: async ({ data, include }: any) => {
        const { files, events, ...jobData } = data;
        const job = {
          id: jobData.id || `job_${db.printJobs.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...jobData,
        };
        db.printJobs.push(job);
        if (files?.create) {
          const list = Array.isArray(files.create) ? files.create : [files.create];
          for (const f of list) {
            db.printJobFiles.push({
              id: `file_${db.printJobFiles.length + 1}`,
              printJobId: job.id,
              createdAt: new Date(),
              ...f,
            });
          }
        }
        if (events?.create) {
          const list = Array.isArray(events.create) ? events.create : [events.create];
          for (const e of list) {
            db.printJobEvents.push({
              id: `evt_${db.printJobEvents.length + 1}`,
              printJobId: job.id,
              createdAt: new Date(),
              ...e,
            });
          }
        }
        return include ? attachRelations(job) : job;
      },
      update: async ({ where, data, include }: any) => {
        const job = db.printJobs.find((j) => j.id === where.id);
        if (!job) throw new Error("Job not found");
        const cleanData = Object.fromEntries(
          Object.entries(data).filter(([, v]) => v !== undefined)
        );
        Object.assign(job, cleanData, { updatedAt: new Date() });
        return include ? attachRelations(job) : job;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        const cleanData = Object.fromEntries(
          Object.entries(data).filter(([, v]) => v !== undefined)
        );
        for (const job of db.printJobs) {
          if (matchesWhere(attachRelations(job), where)) {
            Object.assign(job, cleanData, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      },
    },
    printJobEvent: {
      create: async ({ data }: any) => {
        const evt = {
          id: `evt_${db.printJobEvents.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        db.printJobEvents.push(evt);
        return evt;
      },
    },
  };

  return client;
}

function makeDeps(prisma: any, currentNow: () => Date) {
  const capturedLogs: Array<{ level: string; event: string; data: any }> = [];
  const captureLogger = {
    info: (event: string, data: any = {}) => capturedLogs.push({ level: "info", event, data }),
    warn: (event: string, data: any = {}) => capturedLogs.push({ level: "warn", event, data }),
    error: (event: string, data: any = {}) => capturedLogs.push({ level: "error", event, data }),
    debug: (event: string, data: any = {}) => capturedLogs.push({ level: "debug", event, data }),
  };

  const upsertPrinterFromDiscovery = async (organizationId: string, data: any) => {
    let existing = await prisma.printer.findUnique({
      where: { organizationId_macAddress: { organizationId, macAddress: data.macAddress } },
    });
    if (!existing) {
      existing = {
        id: `prn_${prisma.$db.printers.length + 1}`,
        organizationId,
        ...data,
        status: "ONLINE",
        health: "GOOD",
        deletedAt: null,
        isColor: true,
        supportsDuplex: true,
        maxPageSize: "A4",
        lastSeenAt: currentNow(),
      };
      prisma.$db.printers.push(existing);
    } else {
      Object.assign(existing, {
        ...data,
        lastSeenAt: currentNow(),
      });
    }
    return existing;
  };

  const service = createConnectorService({
    prisma,
    logger: captureLogger as any,
    upsertPrinterFromDiscovery: upsertPrinterFromDiscovery as any,
    createSignedFileUrl: async (storageKey, _expires, options) =>
      `https://fluxa.test/api/files/download?key=${storageKey}&fileId=${options?.fileId ?? ""}&jobId=${options?.jobId ?? ""}`,
    now: currentNow,
  });

  return { service, capturedLogs };
}

test("1. Single claim succeeds and duplicate same-connector claim is idempotent without regressing PROCESSING", async () => {
  let clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    printers: [
      {
        id: "prn_1",
        organizationId: "org_1",
        name: "Receipt-1",
        status: "ONLINE",
        connectorId: "android_1",
        driver: "ESC_POS",
        connectionType: "USB",
        deletedAt: null,
      },
    ],
    printJobs: [
      {
        id: "job_1",
        organizationId: "org_1",
        printerId: "prn_1",
        title: "Invoice.pdf",
        status: "RELEASED",
        copies: 1,
        color: false,
        duplex: false,
        pageCount: 1,
      },
    ],
    printJobFiles: [
      {
        id: "file_1",
        printJobId: "job_1",
        fileName: "Invoice.pdf",
        fileSize: 1024,
        mimeType: "application/pdf",
        storageKey: "65f000000000000000000001",
        checksumSha256: "a".repeat(64),
        storageVerifiedAt: clock,
      },
    ],
  });

  const { service } = makeDeps(prisma, () => clock);

  const claimed = await service.claimPrintJob("org_1", "android_1", "job_1");
  assert.equal(claimed.status, "CLAIMED");

  // Advance job to PROCESSING after download/spool
  await service.updatePrintJobStatusFromConnector("org_1", "android_1", "job_1", "PROCESSING", {
    notes: "Spooled cleanly",
  });
  assert.equal(prisma.$db.printJobs[0].status, "PROCESSING");

  // Duplicate claim by SAME connector refreshes lease without regressing back to CLAIMED
  clock = new Date("2026-11-30T10:01:00Z");
  const reclaim = await service.claimPrintJob("org_1", "android_1", "job_1");
  assert.equal(reclaim.status, "PROCESSING");
  assert.equal(prisma.$db.printJobs[0].status, "PROCESSING");
});

test("2. Concurrent claims from different connectors allow exactly one winner and reject the loser", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    printers: [
      {
        id: "prn_shared",
        organizationId: "org_1",
        name: "Shop Printer",
        status: "ONLINE",
        connectorId: null,
        deletedAt: null,
      },
    ],
    printJobs: [
      {
        id: "job_race",
        organizationId: "org_1",
        printerId: null,
        title: "RaceDoc.pdf",
        status: "RELEASED",
        copies: 1,
        color: false,
        duplex: false,
        pageCount: 1,
      },
    ],
    printJobFiles: [
      {
        id: "file_race",
        printJobId: "job_race",
        fileName: "RaceDoc.pdf",
        fileSize: 2048,
        mimeType: "application/pdf",
        storageKey: "65f000000000000000000002",
        checksumSha256: "b".repeat(64),
        storageVerifiedAt: clock,
      },
    ],
  });

  const { service } = makeDeps(prisma, () => clock);

  const results = await Promise.allSettled([
    service.claimPrintJob("org_1", "android_1", "job_race"),
    service.claimPrintJob("org_1", "windows_1", "job_race"),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.message, "JOB_ALREADY_CLAIMED");
});

test("3. Lease expiry recovers pre-submission jobs safely and isolates post-submission jobs as STUCK until explicit recovery", async () => {
  let clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    printers: [
      {
        id: "prn_a",
        organizationId: "org_1",
        name: "Printer A",
        status: "ONLINE",
        connectorId: "android_1",
        deletedAt: null,
      },
      {
        id: "prn_b",
        organizationId: "org_1",
        name: "Printer B",
        status: "BUSY",
        connectorId: "windows_1",
        deletedAt: null,
      },
    ],
    printJobs: [
      {
        id: "job_pre",
        organizationId: "org_1",
        printerId: "prn_a",
        title: "PreSubmit.pdf",
        status: "PROCESSING",
        claimedByConnectorId: "android_1",
        claimExpiresAt: new Date("2026-11-30T09:55:00Z"), // already expired
        copies: 1,
        color: false,
        duplex: false,
        pageCount: 1,
      },
      {
        id: "job_post",
        organizationId: "org_1",
        printerId: "prn_b",
        title: "PostSubmit.pdf",
        status: "PRINT_SUBMITTED",
        claimedByConnectorId: "windows_1",
        claimExpiresAt: new Date("2026-11-30T09:50:00Z"), // already expired
        copies: 1,
        color: false,
        duplex: false,
        pageCount: 1,
      },
    ],
    printJobFiles: [
      {
        id: "f_pre",
        printJobId: "job_pre",
        fileName: "PreSubmit.pdf",
        fileSize: 512,
        mimeType: "application/pdf",
        storageKey: "65f000000000000000000003",
        checksumSha256: "c".repeat(64),
        storageVerifiedAt: clock,
      },
      {
        id: "f_post",
        printJobId: "job_post",
        fileName: "PostSubmit.pdf",
        fileSize: 512,
        mimeType: "application/pdf",
        storageKey: "65f000000000000000000004",
        checksumSha256: "d".repeat(64),
        storageVerifiedAt: clock,
      },
    ],
  });

  const { service } = makeDeps(prisma, () => clock);

  // Post-submission expired lease refuses silent reclaim by another connector
  await assert.rejects(
    () => service.claimPrintJob("org_1", "android_1", "job_post"),
    /JOB_REQUIRES_MANUAL_RECOVERY/
  );

  const recoverySummary = await service.recoverExpiredJobLeases("org_1");
  assert.equal(recoverySummary.recovered.length, 1);
  assert.equal(recoverySummary.recovered[0].id, "job_pre");
  assert.equal(recoverySummary.recovered[0].status, "RELEASED");
  assert.equal(recoverySummary.recovered[0].claimedByConnectorId, null);

  assert.equal(recoverySummary.movedToStuck.length, 1);
  assert.equal(recoverySummary.movedToStuck[0].id, "job_post");
  assert.equal(recoverySummary.movedToStuck[0].status, "STUCK");

  // Explicit recovery unlocks STUCK job safely
  const manuallyRecovered = await service.recoverPrintJob("org_1", "job_post", {
    targetStatus: "RELEASED",
    reason: "Verified paper tray empty, no pages printed; safe to reprint.",
    actorUserId: "emp_1",
  });
  assert.equal(manuallyRecovered.status, "RELEASED");
  assert.equal(manuallyRecovered.claimedByConnectorId, null);
});

test("4. Multi-terminal isolation allows Android and Windows terminals to share org API key cleanly without cross-offline wipes", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    organizations: [{ id: "org_1", name: "Shop One" }],
    apiKeys: [{ id: "key_org_1", organizationId: "org_1", key: "FLX-TOK-SHARED", name: "Primary" }],
  });

  const { service } = makeDeps(prisma, () => clock);

  const androidConn = await service.processCompositeHeartbeat("org_1", "key_org_1", {
    connectorId: "android-term-1",
    hostname: "Android-Counter",
    status: "ONLINE",
    printers: [
      {
        name: "Epson Bluetooth POS",
        macAddress: "AA:BB:CC:DD:EE:01",
        connectionType: "BLUETOOTH",
        status: "ONLINE",
        capabilities: {
          protocol: "ESC_POS",
          bluetoothHasRenderService: true,
          serviceUuids: ["00001101-0000-1000-8000-00805F9B34FB"],
        },
      },
    ],
  });

  const windowsConn = await service.processCompositeHeartbeat("org_1", "key_org_1", {
    connectorId: "windows-term-1",
    hostname: "WIN-DESK-01",
    status: "ONLINE",
    printers: [
      {
        name: "HP LaserJet Pro",
        macAddress: "HP LaserJet Pro",
        connectionType: "USB",
        status: "ONLINE",
      },
    ],
  });

  assert.equal(androidConn.id, "android-term-1");
  assert.equal(windowsConn.id, "windows-term-1");
  assert.equal(prisma.$db.connectors.length, 2);

  // Repeat Windows heartbeat without Android printer must keep Android printer ONLINE
  await service.processCompositeHeartbeat("org_1", "key_org_1", {
    connectorId: "windows-term-1",
    hostname: "WIN-DESK-01",
    status: "ONLINE",
    printers: [
      {
        name: "HP LaserJet Pro",
        macAddress: "HP LaserJet Pro",
        connectionType: "USB",
        status: "ONLINE",
      },
    ],
  });

  const btPrinter = prisma.$db.printers.find((p: any) => p.macAddress === "AA:BB:CC:DD:EE:01");
  const winPrinter = prisma.$db.printers.find((p: any) => p.macAddress === "HP LaserJet Pro");
  assert.equal(btPrinter.status, "ONLINE");
  assert.equal(btPrinter.connectorId, "android-term-1");
  assert.equal(winPrinter.status, "ONLINE");
  assert.equal(winPrinter.connectorId, "windows-term-1");
});

test("5. Heartbeats preserve BUSY status while printer has an active job and unlock to ONLINE upon completion", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    connectors: [
      { id: "android_1", organizationId: "org_1", name: "Android", status: "ONLINE", apiKeyId: "k1" },
    ],
    printers: [
      {
        id: "prn_busy",
        organizationId: "org_1",
        connectorId: "android_1",
        name: "Canon IPP",
        macAddress: "192.168.1.40",
        status: "BUSY",
        connectionType: "IPP",
        driver: "IPP",
        deletedAt: null,
      },
    ],
    printJobs: [
      {
        id: "job_busy",
        organizationId: "org_1",
        printerId: "prn_busy",
        title: "Contract.pdf",
        status: "PRINTING",
        claimedByConnectorId: "android_1",
        claimExpiresAt: new Date("2026-11-30T10:15:00Z"),
      },
    ],
  });

  const { service, capturedLogs } = makeDeps(prisma, () => clock);

  await service.processCompositeHeartbeat("org_1", "k1", {
    connectorId: "android_1",
    status: "ONLINE",
    printers: [
      {
        name: "Canon IPP",
        macAddress: "192.168.1.40",
        connectionType: "IPP",
        status: "ONLINE", // Discovery reports ONLINE while active job is printing
        capabilities: { protocol: "IPP", documentFormats: ["application/pdf"] },
      },
    ],
  });

  assert.equal(prisma.$db.printers[0].status, "BUSY");
  assert.ok(capturedLogs.some((l) => l.event === "HEARTBEAT_BUSY_PRESERVED"));

  await service.updatePrintJobStatusFromConnector("org_1", "android_1", "job_busy", "COMPLETED");
  assert.equal(prisma.$db.printers[0].status, "ONLINE");
});

test("6. QUEUED test-print lifecycle transitions QUEUED -> RELEASED cleanly and rolls back on storage failure", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    connectors: [
      {
        id: "conn_live",
        organizationId: "org_1",
        name: "Counter PC",
        status: "ONLINE",
        lastSeenAt: clock,
      },
    ],
    printers: [
      {
        id: "prn_online",
        organizationId: "org_1",
        connectorId: "conn_live",
        name: "Online Printer",
        status: "ONLINE",
        health: "GOOD",
        isColor: true,
        supportsDuplex: true,
        connectionType: "IPP",
        driver: "IPP",
        deletedAt: null,
      },
      {
        id: "prn_offline",
        organizationId: "org_1",
        connectorId: "conn_live",
        name: "Offline Printer",
        status: "OFFLINE",
        health: "GOOD",
        isColor: false,
        supportsDuplex: false,
        connectionType: "USB",
        driver: "ESC_POS",
        deletedAt: null,
      },
    ],
  });

  const deletedKeys: string[] = [];
  const testPrintSvc = createTestPrintService({
    prisma,
    now: () => clock,
    generateId: () => `test_job_${prisma.$db.printJobs.length + 1}`,
    generatePdfBuffer: async () => Buffer.from("%PDF-1.4 test"),
    uploadPrintJobFileToStorage: async ({ fileBuffer }) => ({
      storageKey: "65f000000000000000000099",
      bucket: "gridfs",
      checksumSha256: "e".repeat(64),
      size: fileBuffer.length,
    }),
    deleteFileFromStorage: async (k) => {
      deletedKeys.push(k);
    },
    createAuditLog: async () => null,
  });

  const onlineRes = await testPrintSvc.triggerTestPrint({
    organizationId: "org_1",
    printerId: "prn_online",
    actorUserId: "emp_1",
  });
  assert.equal(onlineRes.status, "RELEASED");

  const events = prisma.$db.printJobEvents.filter((e: any) => e.printJobId === onlineRes.jobId);
  assert.deepEqual(
    events.map((e: any) => `${e.fromStatus ?? "NEW"}->${e.toStatus}`),
    ["NEW->QUEUED", "QUEUED->RELEASED"]
  );

  // Connector poll now discovers the online test print
  const { service } = makeDeps(prisma, () => clock);
  const pending = await service.getPendingJobsForOrganization("org_1", "conn_live");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, onlineRes.jobId);

  // Offline printer enters WAITING_FOR_PRINTER cleanly
  const offlineRes = await testPrintSvc.triggerTestPrint({
    organizationId: "org_1",
    printerId: "prn_offline",
    actorUserId: "emp_1",
  });
  assert.equal(offlineRes.status, "WAITING_FOR_PRINTER");

  // Legacy QUEUED diagnostic job transitions -> RELEASED once printer comes online
  prisma.$db.printJobs.push({
    id: "legacy_queued_test",
    organizationId: "org_1",
    printerId: "prn_online",
    title: "FLUXA Diagnostic Test Page - Online Printer",
    status: "QUEUED",
    copies: 1,
    color: false,
    duplex: false,
    pageCount: 1,
  });
  prisma.$db.printJobFiles.push({
    id: "legacy_test_file",
    printJobId: "legacy_queued_test",
    fileName: "legacy-test.pdf",
    fileSize: 256,
    mimeType: "application/pdf",
    storageKey: "65f000000000000000000088",
    checksumSha256: "f".repeat(64),
    storageVerifiedAt: clock,
  });

  const releasedQueued = await testPrintSvc.releaseQueuedTestPrints("org_1");
  assert.equal(releasedQueued.length, 1);
  assert.equal(releasedQueued[0].status, "RELEASED");

  // Storage failure must fail explicitly without leaving a phantom PrintJob in DB
  const failingTestSvc = createTestPrintService({
    prisma,
    now: () => clock,
    generateId: () => "test_job_fail",
    generatePdfBuffer: async () => Buffer.from("%PDF-1.4 test"),
    uploadPrintJobFileToStorage: async () => {
      throw new Error("GRIDFS_UNAVAILABLE");
    },
    deleteFileFromStorage: async (k) => {
      deletedKeys.push(k);
    },
    createAuditLog: async () => null,
  });

  await assert.rejects(
    () =>
      failingTestSvc.triggerTestPrint({
        organizationId: "org_1",
        printerId: "prn_online",
        actorUserId: "emp_1",
      }),
    /GRIDFS_UNAVAILABLE/
  );
  assert.equal(
    prisma.$db.printJobs.some((j: any) => j.id === "test_job_fail"),
    false
  );
});

test("7. Multi-file job preserves every file with individual checksum and signed URL across poll and claim", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    printers: [
      { id: "prn_1", organizationId: "org_1", name: "MF Printer", status: "ONLINE", deletedAt: null },
    ],
    printJobs: [
      {
        id: "job_multi",
        organizationId: "org_1",
        printerId: "prn_1",
        title: "Bundle",
        status: "RELEASED",
        copies: 2,
        color: true,
        duplex: false,
        pageCount: 5,
      },
    ],
    printJobFiles: [
      {
        id: "f1",
        printJobId: "job_multi",
        fileName: "part1.pdf",
        fileSize: 1000,
        mimeType: "application/pdf",
        storageKey: "65f000000000000000000101",
        checksumSha256: "1".repeat(64),
        storageVerifiedAt: clock,
        createdAt: new Date("2026-11-30T10:00:01Z"),
      },
      {
        id: "f2",
        printJobId: "job_multi",
        fileName: "part2.png",
        fileSize: 2000,
        mimeType: "image/png",
        storageKey: "65f000000000000000000102",
        checksumSha256: "2".repeat(64),
        storageVerifiedAt: clock,
        createdAt: new Date("2026-11-30T10:00:02Z"),
      },
    ],
  });

  const { service } = makeDeps(prisma, () => clock);

  const jobs = await service.getPendingJobsForOrganization("org_1", "android_1");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].fileCount, 2);
  assert.equal(jobs[0].files.length, 2);
  assert.deepEqual(
    jobs[0].files.map((f: any) => f.id),
    ["f1", "f2"]
  );
  assert.ok(jobs[0].files[0].url.includes("fileId=f1"));
  assert.ok(jobs[0].files[1].url.includes("fileId=f2"));

  const claimed = await service.claimPrintJob("org_1", "android_1", "job_multi");
  assert.equal(claimed.files.length, 2);
  assert.equal(claimed.files[1].checksumSha256, "2".repeat(64));
});

test("8. Missing production database, GridFS, or AUTH_SECRET configuration fails explicitly without mocks", async () => {
  assert.throws(
    () => validateDatabaseConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: DATABASE_URL is missing/
  );
  assert.throws(
    () => createPrismaClient({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: DATABASE_URL is missing/
  );

  assert.throws(
    () => validateMongoConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: MONGODB_URI is missing/
  );
  await assert.rejects(
    () => getDb({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: MONGODB_URI is missing/
  );
  await assert.rejects(
    () => getGridFSBucket({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: MONGODB_URI is missing/
  );

  assert.throws(
    () => getStorageSecret({ NODE_ENV: "production" } as NodeJS.ProcessEnv),
    /CONFIGURATION_ERROR: AUTH_SECRET is required in production/
  );

  // Default deferred proxy fails closed on query (no silent mock arrays/objects)
  const { prisma: defaultPrisma } = await import("@/database/client");
  await assert.rejects(
    () => defaultPrisma.printJob.findMany(),
    /CONFIGURATION_ERROR: DATABASE_URL is missing/
  );

  // Production runtime throws immediately on database/client import when DATABASE_URL is unset
  const { spawnSync } = await import("node:child_process");
  const child = spawnSync(
    process.execPath,
    ["./node_modules/tsx/dist/cli.mjs", "-e", "import './database/client.ts'"],
    {
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: "" },
      encoding: "utf8",
    }
  );
  assert.notEqual(child.status, 0);
  assert.match(child.stderr + child.stdout, /CONFIGURATION_ERROR: DATABASE_URL is missing/);
});

test("9. Invalid and backward status transitions are rejected and structured logs redact secrets", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    printers: [
      {
        id: "prn_1",
        organizationId: "org_1",
        connectorId: "android_1",
        name: "IPP-1",
        status: "BUSY",
        driver: "IPP",
        connectionType: "IPP",
        deletedAt: null,
      },
    ],
    printJobs: [
      {
        id: "job_trans",
        organizationId: "org_1",
        printerId: "prn_1",
        title: "Manual.pdf",
        status: "PRINT_SUBMITTED",
        claimedByConnectorId: "android_1",
        claimExpiresAt: new Date("2026-11-30T10:15:00Z"),
      },
    ],
  });

  const { service, capturedLogs } = makeDeps(prisma, () => clock);

  // Backward transition rejected
  await assert.rejects(
    () =>
      service.updatePrintJobStatusFromConnector("org_1", "android_1", "job_trans", "PROCESSING"),
    /INVALID_STATUS_TRANSITION/
  );
  await assert.rejects(
    () =>
      service.updatePrintJobStatusFromConnector("org_1", "android_1", "job_trans", "CLAIMED"),
    /INVALID_STATUS_TRANSITION/
  );

  // Idempotent update succeeds cleanly
  const same = await service.updatePrintJobStatusFromConnector(
    "org_1",
    "android_1",
    "job_trans",
    "PRINT_SUBMITTED"
  );
  assert.equal(same.status, "PRINT_SUBMITTED");

  // Forward to terminal COMPLETED succeeds
  const done = await service.updatePrintJobStatusFromConnector(
    "org_1",
    "android_1",
    "job_trans",
    "COMPLETED"
  );
  assert.equal(done.status, "COMPLETED");

  // Post-terminal transition to FAILED rejected cleanly
  await assert.rejects(
    () => service.updatePrintJobStatusFromConnector("org_1", "android_1", "job_trans", "FAILED"),
    /TERMINAL_STATE_LOCKED/
  );

  // Structured logs include jobId, connectorId, printerId, protocol, transition
  const completedLog = capturedLogs.find((l) => l.event === "JOB_EVENT_COMPLETED");
  assert.ok(completedLog);
  assert.equal(completedLog.data.jobId, "job_trans");
  assert.equal(completedLog.data.connectorId, "android_1");
  assert.equal(completedLog.data.printerId, "prn_1");
  assert.equal(completedLog.data.protocol, "IPP");
  assert.equal(completedLog.data.transition, "PRINT_SUBMITTED -> COMPLETED");

  // Pure unit sanity check on state machine & logger redaction
  assert.equal(validateConnectorStatusTransition("QUEUED", "PRINTING").valid, false);
  assert.equal(
    evaluateClaimDecision({ status: "RELEASED" }, "c1", clock).action,
    "CLAIM"
  );
  assert.equal(
    resolveEffectiveHeartbeatPrinterStatus({ reportedStatus: "ONLINE", activeJobCount: 2 }),
    "BUSY"
  );

  const consoleLines: string[] = [];
  const origLog = console.log;
  console.log = (line: string) => consoleLines.push(line);
  try {
    logger.info("SECRET_REDACTION_CHECK", {
      apiKey: "FLX-TOK-ABCD-PRN",
      signedUrl: "/api/files/download?key=1&expires=2&signature=deadbeef",
      fileBuffer: Buffer.from("secret document text"),
      rawPayload: Buffer.from("secret document bytes"),
    });
  } finally {
    console.log = origLog;
  }
  const parsed = JSON.parse(consoleLines[0]);
  assert.equal(parsed.apiKey, "[REDACTED]");
  assert.equal(parsed.signedUrl, "[REDACTED]");
  assert.equal(parsed.fileBuffer, "[REDACTED]");
  assert.match(parsed.rawPayload, /^\[REDACTED_BINARY:/);
});

test("10. Terminal impersonation and cross-organization access are rejected cleanly", async () => {
  const clock = new Date("2026-11-30T10:00:00Z");
  const prisma = createInMemoryPrisma({
    organizations: [
      { id: "org_1", name: "Org One" },
      { id: "org_2", name: "Org Two" },
    ],
    apiKeys: [
      { id: "k_org1_a", organizationId: "org_1", key: "FLX-TOK-ORG1-A", name: "Android Key" },
      { id: "k_org1_b", organizationId: "org_1", key: "FLX-TOK-ORG1-B", name: "Windows Key" },
      { id: "k_org2", organizationId: "org_2", key: "FLX-TOK-ORG2", name: "Other Org Key" },
    ],
    connectors: [
      {
        id: "android-term-1",
        organizationId: "org_1",
        name: "Android Station",
        status: "ONLINE",
        apiKeyId: "k_org1_a",
      },
    ],
    printJobs: [
      {
        id: "job_org1_active",
        organizationId: "org_1",
        printerId: null,
        title: "SecretOrg1.pdf",
        status: "PROCESSING",
        claimedByConnectorId: "android-term-1",
        claimExpiresAt: new Date("2026-11-30T10:15:00Z"),
      },
    ],
  });

  const { service } = makeDeps(prisma, () => clock);

  // Cross-org terminal using same connectorId is rejected
  await assert.rejects(
    () =>
      service.resolveConnectorTerminal("org_2", "k_org2", "android-term-1", {
        status: "ONLINE",
      }),
    /CONNECTOR_ORGANIZATION_MISMATCH/
  );

  // Different active API key in same org cannot impersonate existing active connectorId
  await assert.rejects(
    () =>
      service.resolveConnectorTerminal("org_1", "k_org1_b", "android-term-1", {
        status: "ONLINE",
      }),
    /CONNECTOR_IDENTITY_CONFLICT/
  );

  // Different connector in same org cannot mutate or inject events into claimed job
  await assert.rejects(
    () => service.updatePrintJobStatusFromConnector("org_1", "rogue-term-2", "job_org1_active", "COMPLETED"),
    /JOB_CLAIMED_BY_ANOTHER_CONNECTOR/
  );
  await assert.rejects(
    () => service.recordJobEvent("org_1", "rogue-term-2", "job_org1_active", "FAKE_EVENT"),
    /JOB_CLAIMED_BY_ANOTHER_CONNECTOR/
  );

  // Legitimate API key rotation succeeds once prior key is revoked/expired
  prisma.$db.apiKeys = prisma.$db.apiKeys.filter((k: any) => k.id !== "k_org1_a");
  const rotated = await service.resolveConnectorTerminal("org_1", "k_org1_b", "android-term-1", {
    status: "ONLINE",
  });
  assert.equal(rotated.apiKeyId, "k_org1_b");
});

test("11. Signed download URL validation rejects tampered, expired, non-finite, and swapped keys", async () => {
  const signedUrl = await createSignedFileUrl("65f000000000000000000199", 300, {
    fileId: "file_199",
    jobId: "job_199",
  });
  const parsed = new URL(signedUrl, "https://fluxa.test");
  const key = parsed.searchParams.get("key")!;
  const expires = Number(parsed.searchParams.get("expires")!);
  const signature = parsed.searchParams.get("signature")!;

  assert.equal(verifyStorageSignature(key, expires, signature), true);
  assert.equal(verifyStorageSignature("65f000000000000000000200", expires, signature), false);
  assert.equal(verifyStorageSignature(key, Number.NaN, signature), false);
  assert.equal(verifyStorageSignature(key, Math.floor(Date.now() / 1000) - 10, signature), false);
  assert.equal(verifyStorageSignature(key, expires, `${signature.slice(0, -4)}0000`), false);
});
