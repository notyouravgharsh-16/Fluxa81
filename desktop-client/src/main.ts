import { app, BrowserWindow, ipcMain } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Store from 'electron-store';
import { autoUpdater } from 'electron-updater';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  cleanupJobTempDir,
  cleanupStaleTempFiles,
  downloadAndVerifyFile,
  getJobTempDir,
  verifyBinarySignature,
} from './download';
import { JobJournal, type JournalFileEntry } from './journal';
import { normalizeDocument } from './normalization';
import { executeWindowsSilentPrint } from './print-engine';
import {
  buildStableHardwareKey,
  detectPrinterBrand,
  inferConnectionType,
  isVirtualNonPhysicalPrinter,
  mapWindowsPrinterStatus,
  mergeSystemPrinterLists,
  queryPrinterSupportedPaperSizes,
  queryWindowsPrintersViaPowerShell,
  toLogicalPrinter,
} from './printer-discovery';
import {
  DEFAULT_BACKEND_URL,
  migrateLegacyBackendUrl,
  redact,
  sanitizeFileSegment,
  sanitizeLogMessage,
  sanitizePrinterUpdate,
  validateBackendUrl,
} from './security';
import {
  matchesSpoolerDocumentName,
  monitorPrintJob,
  queryWindowsPrintJobs,
  type PrintStatusResult,
  type SpoolerStatusDetails,
} from './spooler';
import type {
  Analytics,
  CanonicalErrorStage,
  CanonicalJobStatus,
  CompletionConfidence,
  ConnectorStore,
  Job,
  JobFileDescriptor,
  LogEntry,
  Printer,
  SystemPrinterInfo,
} from './types';

const store = new Store<ConnectorStore>({
  encryptionKey: process.env.FLUXA_ENCRYPTION_KEY || 'FLUXA_SECURE_ENCLAVE_KEY_2026',
  name: 'fluxa-secure-db',
  defaults: {
    printers: [],
    jobs: [],
    analytics: { totalPrints: 0, revenue: 0, color: 0, bw: 0, pages: 0, totalTime: 0 },
    logs: [],
    workspaceToken: '',
    organizationName: '',
    organizationId: '',
    connectorId: crypto.randomUUID(),
    connectorStatus: 'STARTING',
    lastSync: '',
    backendUrl: process.env.FLUXA_API_URL || DEFAULT_BACKEND_URL,
  },
});

const getStoreValue = <Key extends keyof ConnectorStore>(key: Key): ConnectorStore[Key] => store.store[key];
const setStoreValue = <Key extends keyof ConnectorStore>(key: Key, value: ConnectorStore[Key]) => {
  store.store = { ...store.store, [key]: value };
};

const getPrinters = () => getStoreValue('printers');
const getJobs = () => getStoreValue('jobs');
const getAnalytics = () => getStoreValue('analytics');
const getLogs = () => getStoreValue('logs');

let syncInterval: NodeJS.Timeout | null = null;
let mainWindow: BrowserWindow | null = null;
let journal: JobJournal;
let isSyncInFlight = false;
let consecutiveFailures = 0;

const activeJobIds = new Set<string>();
const printerQueues = new Map<string, Promise<void>>();

function getTempRoot(): string {
  return path.join(app.getPath('userData'), 'temp');
}

function getJournalPath(): string {
  return path.join(app.getPath('userData'), 'job-journal.json');
}

function addLog(msg: string, type = 'info', component = 'System', status = 'OK', details: Record<string, unknown> = {}) {
  const cleanMsg = sanitizeLogMessage(msg);
  const redactedDetails = redact(details) as Record<string, unknown>;
  const logs = [...getLogs()];
  logs.push({
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    message: cleanMsg,
    type,
    component,
    status,
    details: redactedDetails,
  });
  setStoreValue('logs', logs.slice(-500));
}

function updateLocalJob(jobId: string, updater: (job: Job) => Job): Job | undefined {
  let updated: Job | undefined;
  const next = getJobs().map((j) => {
    if (j.id !== jobId) return j;
    updated = { ...updater(j), updatedAt: new Date().toISOString() };
    return updated;
  });
  setStoreValue('jobs', next);
  syncRendererState();
  return updated;
}

function serializeOnPrinter(printerSystemName: string, task: () => Promise<void>): Promise<void> {
  const prev = printerQueues.get(printerSystemName) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (printerQueues.get(printerSystemName) === next) {
        printerQueues.delete(printerSystemName);
      }
    });
  printerQueues.set(printerSystemName, next);
  return next;
}

function getWorkspaceConfigObj() {
  const token = getStoreValue('workspaceToken');
  const printers = getPrinters() || [];
  return {
    token: token ? '[PAIRED]' : '',
    organizationName: getStoreValue('organizationName'),
    organizationId: getStoreValue('organizationId'),
    connectorId: getStoreValue('connectorId'),
    lastSync: getStoreValue('lastSync'),
    backendUrl: getStoreValue('backendUrl'),
    printerCount: printers.length,
    isPaired: Boolean(token),
    connectorStatus: getStoreValue('connectorStatus'),
  };
}

function syncRendererState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('sync-state', {
    printers: getPrinters(),
    jobs: getJobs(),
    analytics: getAnalytics(),
    logs: getLogs().slice(-100),
    workspaceConfig: getWorkspaceConfigObj(),
  });
}

function inferCanonicalErrorStage(errorCode: string): CanonicalErrorStage {
  const code = String(errorCode || '').toUpperCase();
  if (code.includes('CLAIM')) return 'CLAIM';
  if (code.includes('CHECKSUM') || code.includes('VALIDATION') || code.includes('SIGNATURE') || code.includes('INVALID_CONTENT_TYPE')) return 'VERIFY';
  if (code.includes('DOWNLOAD') || code.includes('DISK_SPACE') || code.includes('FILE_TOO_LARGE') || code.includes('FILE_SIZE_EXCEEDED') || code.includes('URL_MISSING')) return 'DOWNLOAD';
  if (code.includes('NORMALIZ') || code.includes('PDF_') || code.includes('IMAGE_') || code.includes('WEBP_') || code.includes('CONVERTER') || code.includes('FORMAT')) return 'NORMALIZE';
  if (code.includes('PRINTER_NOT_FOUND') || code.includes('PRINTER_DISABLED') || code.includes('PRINTER_AMBIGUOUS')) return 'DISCOVERY';
  if (code.includes('SPOOLER') || code.includes('PAPER_') || code.includes('USER_INTERVENTION') || code.includes('OFFLINE') || code.includes('MONITOR') || code.includes('TIMEOUT')) return 'MONITOR';
  if (code.includes('SUMATRA') || code.includes('PRINT_SUBMISSION') || code.includes('RENDER_') || code.includes('LOAD_FAILED') || code.includes('PAGE_RANGE')) return 'SUBMIT';
  return 'REPORT';
}

async function updateCloudStatus(
  jobId: string,
  status: CanonicalJobStatus,
  options: {
    notes?: string;
    printAttemptId?: string;
    spoolerJobId?: string;
    errorStage?: CanonicalErrorStage;
    errorCode?: string;
    completionConfidence?: CompletionConfidence;
    idempotencyKey?: string;
  } = {}
): Promise<boolean> {
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  const connectorId = getStoreValue('connectorId');
  if (!token || !connectorId) return false;

  try {
    const response = await fetch(`${backendUrl}/api/v1/connector/jobs/${encodeURIComponent(jobId)}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': token,
        'x-connector-id': connectorId,
      },
      body: JSON.stringify({
        status,
        connectorId,
        notes: options.notes ? sanitizeLogMessage(options.notes) : `Status update: ${status}`,
        ...(options.printAttemptId ? { printAttemptId: options.printAttemptId } : {}),
        ...(options.spoolerJobId ? { spoolerJobId: String(options.spoolerJobId) } : {}),
        ...(options.errorStage ? { errorStage: options.errorStage } : {}),
        ...(options.errorCode ? { errorCode: options.errorCode } : {}),
        ...(options.completionConfidence ? { completionConfidence: options.completionConfidence } : {}),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      }),
    });
    if (!response.ok) {
      addLog(`Cloud status update (${status}) rejected: HTTP ${response.status}`, 'warn', 'Cloud', 'Warning', {
        jobId,
        status,
        httpStatus: response.status,
      });
      return false;
    }
    return true;
  } catch (err: any) {
    addLog(`Cloud status update (${status}) failed: ${err?.message || err}`, 'warn', 'Cloud', 'Warning', { jobId });
    return false;
  }
}

async function recordCloudEvent(
  jobId: string,
  event: string,
  note: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  const connectorId = getStoreValue('connectorId');
  if (!token || !connectorId) return;

  try {
    await fetch(`${backendUrl}/api/v1/connector/jobs/${encodeURIComponent(jobId)}/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': token,
        'x-connector-id': connectorId,
      },
      body: JSON.stringify({
        connectorId,
        event,
        note: sanitizeLogMessage(note),
        ...(metadata ? { metadata: redact(metadata) } : {}),
      }),
    });
  } catch {
    // Event tracing is best-effort alongside authoritative status & local journal
  }
}

async function discoverSystemPrinters(win: BrowserWindow | null): Promise<SystemPrinterInfo[]> {
  let electronPrinters: SystemPrinterInfo[] = [];
  if (win && !win.isDestroyed()) {
    try {
      const rawList = await win.webContents.getPrintersAsync();
      electronPrinters = rawList.map((p: any) => ({
        name: p.name,
        displayName: p.displayName || p.name,
        description: p.description || undefined,
        status: p.status,
        rawStatus: p.status,
        isDefault: Boolean(p.isDefault),
        options: p.options,
      }));
    } catch (err: any) {
      addLog(`Electron printer enumeration failed: ${err?.message || err}`, 'warn', 'Scanner', 'Warning');
    }
  }

  let psPrinters: SystemPrinterInfo[] = [];
  if (process.platform === 'win32') {
    const psRes = await queryWindowsPrintersViaPowerShell();
    if (psRes.ok) {
      psPrinters = psRes.printers;
    } else if (psRes.error) {
      addLog(`PowerShell Get-Printer unavailable (${psRes.error}); using Electron printer list`, 'warn', 'Scanner', 'Warning');
    }
  }

  return mergeSystemPrinterLists(electronPrinters, psPrinters);
}

async function registerSingleSystemPrinter(
  p: SystemPrinterInfo,
  token: string,
  backendUrl: string,
  connectorId: string
): Promise<Printer | null> {
  const hardwareKey = buildStableHardwareKey(p);
  const brand = detectPrinterBrand(p.name, p.driverName);
  const connectionType = inferConnectionType(p.portName);
  const ipMatch = (p.portName || '').match(/(\d{1,3}(?:\.\d{1,3}){3})/);

  const response = await fetch(`${backendUrl}/api/v1/connector/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': token,
      'x-connector-id': connectorId,
    },
    body: JSON.stringify({
      name: p.displayName || p.name,
      macAddress: hardwareKey,
      ipAddress: ipMatch ? ipMatch[1] : 'local',
      brand,
      model: p.driverName || p.name,
      connectorId,
    }),
  });

  if (!response.ok) {
    const errData = (await response.json().catch(() => ({}))) as any;
    addLog(`Register failed for ${p.name}: ${errData.error || `HTTP ${response.status}`}`, 'warn', 'Provisioning', 'Failed');
    return null;
  }

  const result = (await response.json().catch((err: any) => {
    addLog(`Register response JSON parse failed for ${p.name}: ${err?.message || err}`, 'warn', 'Provisioning', 'Warning');
    return null;
  })) as any;
  if (!result) return null;
  const supportedSizes =
    process.platform === 'win32' ? await queryPrinterSupportedPaperSizes(p.name) : [];
  const enriched: SystemPrinterInfo = {
    ...p,
    supportedSizes: supportedSizes.length > 0 ? supportedSizes : p.supportedSizes,
  };

  const printers = [...getPrinters()];
  const existingIdx = printers.findIndex(
    (item) => item.hardwareKey === hardwareKey || item.systemName === p.name || item.macAddress === hardwareKey
  );
  const existing = existingIdx >= 0 ? printers[existingIdx] : undefined;
  const logical = toLogicalPrinter(enriched, result.printer?.id || crypto.randomUUID(), existing);

  if (existingIdx >= 0) {
    printers[existingIdx] = logical;
  } else {
    printers.push(logical);
  }
  setStoreValue('printers', printers);
  addLog(`Paired printer ${logical.name} (system: ${logical.systemName}) with FLUXA Cloud.`, 'success', 'Provisioning', 'Success', {
    printerId: logical.id,
    driverName: logical.driverName,
    portName: logical.portName,
  });
  return logical;
}

async function triggerAutomaticDeviceScan(token: string, backendUrl: string, win: BrowserWindow | null) {
  addLog('Initializing Automatic Device Scan via Windows Print Spooler + Electron API...', 'info', 'Scanner', 'In Progress');
  const connectorId = getStoreValue('connectorId');
  const systemPrinters = await discoverSystemPrinters(win);

  let uploadedCount = 0;
  for (const p of systemPrinters) {
    if (isVirtualNonPhysicalPrinter(p)) {
      addLog(`Skipping virtual printer during auto-scan: ${p.name}`, 'info', 'Scanner', 'Skipped');
      continue;
    }
    try {
      const registered = await registerSingleSystemPrinter(p, token, backendUrl, connectorId);
      if (registered) uploadedCount++;
    } catch (err: any) {
      addLog(`Failed to pair ${p.name}: ${err?.message || err}`, 'error', 'Provisioning', 'Failed');
    }
  }

  setStoreValue('lastSync', new Date().toISOString());
  addLog(`Automatic Device Scan completed. ${uploadedCount} printer(s) synchronized.`, 'success', 'Scanner', 'Completed');
  syncRendererState();
}

function resolveTargetPrinter(job: Job): { printer?: Printer; reason?: string; errorCode?: string } {
  const printers = getPrinters();
  const explicitKey = job.overridePrinterId || job.printerId;

  if (explicitKey) {
    const matched = printers.find(
      (p) =>
        p.id === explicitKey ||
        p.hardwareKey === explicitKey ||
        p.macAddress === explicitKey ||
        p.systemName === explicitKey ||
        p.name === explicitKey
    );
    if (!matched) {
      return {
        errorCode: 'PRINTER_NOT_FOUND',
        reason: `Assigned printer "${explicitKey}" is not installed on this Windows connector.`,
      };
    }
    if (!matched.enabled) {
      return {
        errorCode: 'PRINTER_DISABLED',
        reason: `Assigned printer "${matched.name}" is disabled locally.`,
      };
    }
    return { printer: matched };
  }

  const eligible = printers
    .filter(
      (p) =>
        p.enabled &&
        (job.requiresColor ? p.supportsColor : true) &&
        (!job.paperSize || p.supportedSizes.length === 0 || p.supportedSizes.some((s) => s.toLowerCase().includes(job.paperSize.toLowerCase())))
    )
    .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)) || b.priority - a.priority);

  const online = eligible.filter((p) => p.status === 'ONLINE');
  if (online.length === 1) return { printer: online[0] };
  const explicitDefault = online.find((p) => p.isDefault);
  if (explicitDefault) return { printer: explicitDefault };
  if (online.length > 1) {
    return {
      errorCode: 'PRINTER_AMBIGUOUS',
      reason: `Multiple online printers (${online.length}) match job requirements and no default printer is designated.`,
    };
  }
  if (eligible.length > 0) {
    return { printer: eligible[0] }; // Checked for ONLINE/OFFLINE/PAUSED/BUSY before dispatch
  }
  return {
    errorCode: 'PRINTER_NOT_FOUND',
    reason: 'No compatible Windows printer configured on this connector.',
  };
}

function extractJobFiles(rawJob: any): JobFileDescriptor[] {
  if (Array.isArray(rawJob.files) && rawJob.files.length > 0) {
    return rawJob.files.map((f: any, idx: number) => ({
      id: String(f.id || `file_${idx}`),
      fileIndex: idx,
      fileName: String(f.fileName || `document_${idx + 1}.pdf`),
      fileSize: typeof f.fileSize === 'number' ? f.fileSize : undefined,
      mimeType: String(f.mimeType || 'application/pdf'),
      checksumSha256: typeof f.checksumSha256 === 'string' ? f.checksumSha256 : undefined,
      url: typeof f.url === 'string' ? f.url : idx === 0 ? rawJob.documentUrl : undefined,
    }));
  }
  if (typeof rawJob.documentUrl === 'string' && rawJob.documentUrl.trim()) {
    return [
      {
        id: String(`${rawJob.id}_f0`),
        fileIndex: 0,
        fileName: String(rawJob.title || 'document.pdf'),
        fileSize: typeof rawJob.expectedSize === 'number' ? rawJob.expectedSize : undefined,
        mimeType: String(rawJob.mimeType || 'application/pdf'),
        checksumSha256: typeof rawJob.checksumSha256 === 'string' ? rawJob.checksumSha256 : undefined,
        url: rawJob.documentUrl,
      },
    ];
  }
  return [];
}

function extensionForMime(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower === 'image/png') return 'png';
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'jpg';
  if (lower === 'image/webp') return 'webp';
  return 'pdf';
}

function handleMonitorUpdate(jobId: string, status: PrintStatusResult, details?: SpoolerStatusDetails) {
  if (status === 'PRINTING') {
    journal.upsert(jobId, {
      phase: 'PRINTING',
      spoolerJobId: details?.spoolerJobId != null ? String(details.spoolerJobId) : undefined,
    });
    updateLocalJob(jobId, (j) => ({
      ...j,
      status: 'Printing',
      spoolerJobId: details?.spoolerJobId != null ? String(details.spoolerJobId) : j.spoolerJobId,
    }));
  } else if (status === 'COMPLETED') {
    addLog('[TRACE_CLIENT_PRINT] SPOOLER_JOB_COMPLETED', 'success', 'SpoolerMonitor', 'Success', {
      jobId,
      ...details,
    });
  } else if (status === 'FAILED') {
    journal.upsert(jobId, {
      phase: 'FAILED',
      spoolerJobId: details?.spoolerJobId != null ? String(details.spoolerJobId) : undefined,
      errorCode: details?.errorCode,
      errorMessage: details?.message,
    });
    addLog('[TRACE_CLIENT_PRINT] SPOOLER_JOB_FAILED', 'error', 'SpoolerMonitor', 'Failed', {
      jobId,
      ...details,
    });
  } else if (status === 'NEEDS_RECONCILIATION' || status === 'TIMEOUT') {
    journal.upsert(jobId, {
      phase: 'NEEDS_RECONCILIATION',
      spoolerJobId: details?.spoolerJobId != null ? String(details.spoolerJobId) : undefined,
      errorCode: details?.errorCode,
      errorMessage: details?.message,
    });
    addLog('[TRACE_CLIENT_PRINT] SPOOLER_OUTCOME_AMBIGUOUS', 'warn', 'SpoolerMonitor', 'Ambiguous', {
      jobId,
      ...details,
    });
  }
}

async function reconcileJobs() {
  addLog('Reconciling persisted in-flight jobs against Windows Print Spooler...', 'info', 'Recovery');
  const inFlight = journal.getInFlightReconciliationJobs();
  const printers = getPrinters();

  for (const entry of inFlight) {
    const printerSystemName =
      entry.targetSystemName ||
      printers.find((p) => p.id === entry.targetPrinterId)?.systemName;

    if (!printerSystemName) {
      journal.upsert(entry.jobId, {
        phase: 'NEEDS_RECONCILIATION',
        errorCode: 'PRINTER_NOT_FOUND_ON_RECOVERY',
        errorMessage: 'Target printer missing after restart; verify physical output before reprinting.',
      });
      updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true }));
      await recordCloudEvent(entry.jobId, 'RECONCILIATION_REQUIRED', 'Target printer missing after connector restart.');
      continue;
    }

    const queryResult = await queryWindowsPrintJobs(printerSystemName);
    if (!queryResult.ok) {
      journal.upsert(entry.jobId, {
        phase: 'NEEDS_RECONCILIATION',
        errorCode: 'SPOOLER_QUERY_FAILED_ON_RECOVERY',
        errorMessage: `Spooler query failed on restart (${queryResult.error || 'unknown'}). Outcome ambiguous.`,
      });
      updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true }));
      await recordCloudEvent(entry.jobId, 'RECONCILIATION_REQUIRED', 'Windows Spooler unavailable after restart; manual check required.');
      continue;
    }

    const tokens = entry.files
      .map((f) => f.spoolerDocumentToken)
      .filter((t): t is string => Boolean(t));
    const fallbackToken = `FLUXA_JOB_${sanitizeFileSegment(entry.jobId, 'job')}`;
    const matchedJob = queryResult.jobs.find(
      (sj) =>
        (entry.spoolerJobId && String(sj.id) === entry.spoolerJobId) ||
        tokens.some((tok) => matchesSpoolerDocumentName(sj.documentName, tok)) ||
        matchesSpoolerDocumentName(sj.documentName, fallbackToken)
    );

    if (matchedJob) {
      addLog(`Job ${entry.jobId} active in spooler (#${matchedJob.id}); resuming monitor without reprinting.`, 'info', 'Recovery');
      const tokenToWatch = tokens[0] || fallbackToken;
      void monitorPrintJob({
        jobId: entry.jobId,
        printerName: printerSystemName,
        documentToken: tokenToWatch,
        alreadySeen: true,
        knownSpoolerJobId: matchedJob.id,
        onStatusUpdate: async (st, details) => {
          handleMonitorUpdate(entry.jobId, st, details);
          if (st === 'COMPLETED') {
            journal.upsert(entry.jobId, { phase: 'COMPLETED' });
            updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Completed', needsReconciliation: false }));
            await updateCloudStatus(entry.jobId, 'COMPLETED', {
              printAttemptId: entry.printAttemptId,
              spoolerJobId: String(details?.spoolerJobId ?? matchedJob.id),
              completionConfidence: 'VERIFIED_HARDWARE',
              idempotencyKey: `${entry.printAttemptId || entry.jobId}:COMPLETED`,
              notes: 'Confirmed departed Windows Print Spooler without error after connector restart.',
            });
            await cleanupJobTempDir(getTempRoot(), entry.jobId);
          } else if (st === 'FAILED') {
            journal.upsert(entry.jobId, {
              phase: 'FAILED',
              errorCode: details?.errorCode || 'SPOOLER_FAILED',
              errorMessage: details?.message,
            });
            updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Failed', errorCode: details?.errorCode, errorMessage: details?.message }));
            await updateCloudStatus(entry.jobId, 'FAILED', {
              printAttemptId: entry.printAttemptId,
              spoolerJobId: String(details?.spoolerJobId ?? matchedJob.id),
              errorStage: 'MONITOR',
              errorCode: details?.errorCode,
              idempotencyKey: `${entry.printAttemptId || entry.jobId}:FAILED:${details?.errorCode || 'SPOOLER_FAILED'}`,
              notes: details?.message,
            });
            await cleanupJobTempDir(getTempRoot(), entry.jobId);
          } else if (st === 'NEEDS_RECONCILIATION' || st === 'TIMEOUT') {
            journal.upsert(entry.jobId, {
              phase: 'NEEDS_RECONCILIATION',
              errorCode: details?.errorCode,
              errorMessage: details?.message,
            });
            updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true, errorMessage: details?.message }));
            await recordCloudEvent(entry.jobId, 'RECONCILIATION_REQUIRED', details?.message || 'Ambiguous spooler outcome on restart.');
          }
        },
      });
    } else {
      // Ambiguous: do NOT falsely mark COMPLETED and do NOT auto-reprint!
      addLog(`Job ${entry.jobId} not found in spooler after restart. Flagging NEEDS_RECONCILIATION (no duplicate reprint).`, 'warn', 'Recovery', 'Ambiguous');
      journal.upsert(entry.jobId, {
        phase: 'NEEDS_RECONCILIATION',
        errorCode: 'MISSING_AFTER_RESTART',
        errorMessage: 'Job already entered submission before restart and is no longer in spooler. Verify physical output manually.',
      });
      updateLocalJob(entry.jobId, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true }));
      await recordCloudEvent(
        entry.jobId,
        'RECONCILIATION_REQUIRED',
        'Job was in flight before connector restart and is no longer in Windows Spooler. Verify physical output before any manual reprint.'
      );
    }
  }
}

async function claimJobOnCloud(
  jobId: string,
  printerId?: string
): Promise<{ ok: boolean; status?: number; job?: any; error?: string }> {
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  const connectorId = getStoreValue('connectorId');
  if (!token || !connectorId) return { ok: false, error: 'Connector not paired.' };

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await fetch(`${backendUrl}/api/v1/connector/jobs/${encodeURIComponent(jobId)}/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': token,
        'x-connector-id': connectorId,
      },
      body: JSON.stringify({
        connectorId,
        ...(printerId ? { printerId } : {}),
      }),
    });

    const body = (await response.json().catch(() => ({}))) as any;
    if (response.ok) {
      return { ok: true, status: response.status, job: body.job };
    }

    const errText = String(body.error || response.statusText || '');
    const isTransientTxTimeout =
      response.status >= 500 ||
      /transaction already closed|expired transaction|timed? out/i.test(errText);
    if (isTransientTxTimeout && attempt < maxAttempts) {
      addLog(
        `Claim attempt ${attempt}/${maxAttempts} hit transient backend error for job ${jobId} (HTTP ${response.status}); retrying in ${attempt * 1000}ms...`,
        'warn',
        'Cloud',
        'Retrying'
      );
      await new Promise((r) => setTimeout(r, attempt * 1000));
      continue;
    }

    return { ok: false, status: response.status, error: errText };
  }
  return { ok: false, error: 'CLAIM_RETRY_EXHAUSTED' };
}

async function processJobOnPrinter(job: Job, targetPrinter: Printer): Promise<void> {
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  const connectorId = getStoreValue('connectorId');
  const tempRoot = getTempRoot();
  const jobTempDir = getJobTempDir(tempRoot, job.id);

  let leaseRenewalTimer: NodeJS.Timeout | null = null;
  const startLeaseRenewal = () => {
    leaseRenewalTimer = setInterval(async () => {
      try {
        const res = await claimJobOnCloud(job.id, targetPrinter.id);
        if (!res.ok) {
          addLog(
            `Lease renewal failed for job ${job.id} (${res.status ?? 'network'}): ${res.error || 'unknown'}`,
            res.status === 409 ? 'error' : 'warn',
            'Lease',
            res.status === 409 ? 'Lost' : 'Warning'
          );
          if (res.status === 409 || res.status === 404) {
            stopLeaseRenewal();
          }
        }
      } catch (err: any) {
        addLog(`Lease renewal exception for job ${job.id}: ${err?.message || err}`, 'warn', 'Lease', 'Warning');
      }
    }, 3 * 60 * 1000);
  };
  const stopLeaseRenewal = () => {
    if (leaseRenewalTimer) {
      clearInterval(leaseRenewalTimer);
      leaseRenewalTimer = null;
    }
  };

  try {
    // 1. Atomic claim (lease acquisition)
    updateLocalJob(job.id, (j) => ({ ...j, status: 'Claiming', printerId: targetPrinter.id, printerSystemName: targetPrinter.systemName }));
    const claimRes = await claimJobOnCloud(job.id, targetPrinter.id);
    if (!claimRes.ok) {
      if (claimRes.status === 409) {
        addLog(`Claim conflict (409) for job ${job.id}; another connector owns it.`, 'warn', 'Cloud', 'Conflict');
        setStoreValue('jobs', getJobs().filter((j) => j.id !== job.id));
        syncRendererState();
        return;
      }
      if (claimRes.status === 422) {
        updateLocalJob(job.id, (j) => ({ ...j, status: 'Waiting for Printer', errorMessage: claimRes.error }));
        return;
      }
      throw new Error(`CLAIM_FAILED: ${claimRes.error || `HTTP ${claimRes.status}`}`);
    }

    journal.upsert(job.id, {
      phase: 'CLAIMED',
      targetPrinterId: targetPrinter.id,
      targetSystemName: targetPrinter.systemName,
      printAttemptId: claimRes.job?.currentPrintAttemptId || undefined,
    });
    startLeaseRenewal();
    await updateCloudStatus(job.id, 'CLAIMED', {
      notes: `Claimed by Windows Connector ${connectorId}.`,
      idempotencyKey: `${job.id}:CLAIMED:${connectorId}`,
    });

    const freshFiles = claimRes.job ? extractJobFiles(claimRes.job) : job.files || [];
    const filesToProcess = freshFiles.length > 0 ? freshFiles : extractJobFiles(job);
    if (filesToProcess.length === 0) {
      throw new Error('JOB_FILES_MISSING: No downloadable files provided by backend.');
    }

    // Re-check target Windows printer status cleanly right before downloading/printing
    const currentSysPrinters = await discoverSystemPrinters(mainWindow);
    const liveSysPrinter = currentSysPrinters.find((sp) => sp.name === targetPrinter.systemName);
    if (liveSysPrinter) {
      const liveStatus = mapWindowsPrinterStatus(liveSysPrinter.rawStatus ?? liveSysPrinter.status);
      if (liveStatus === 'OFFLINE' || liveStatus === 'PAUSED' || liveStatus === 'ERROR') {
        updateLocalJob(job.id, (j) => ({
          ...j,
          status: 'Waiting for Printer',
          errorCode: `PRINTER_${liveStatus}`,
          errorMessage: `Windows printer "${targetPrinter.systemName}" is currently ${liveStatus}.`,
        }));
        addLog(`Deferring job ${job.id}: printer "${targetPrinter.systemName}" is ${liveStatus}.`, 'warn', 'PrintSpooler', 'Waiting');
        return;
      }
    } else if (currentSysPrinters.length > 0) {
      throw new Error(`PRINTER_NOT_FOUND: Windows printer "${targetPrinter.systemName}" is not installed.`);
    }

    await updateCloudStatus(job.id, 'PROCESSING', {
      notes: `Claimed by Windows Connector ${connectorId}. Downloading ${filesToProcess.length} file(s).`,
    });

    // 2. Download, SHA-256 verify, binary signature verify, and normalize EVERY file sequentially
    updateLocalJob(job.id, (j) => ({ ...j, status: 'Downloading', files: filesToProcess }));
    journal.upsert(job.id, { phase: 'DOWNLOADING' });

    const journalFiles: JournalFileEntry[] = [];
    const tempFiles: string[] = [];
    let totalPages = 0;

    for (const file of filesToProcess) {
      if (!file.url) {
        throw new Error(`DOCUMENT_URL_MISSING: File #${file.fileIndex + 1} (${file.fileName}) has no download URL.`);
      }
      const ext = extensionForMime(file.mimeType);
      const safeJob = sanitizeFileSegment(job.id, 'job');
      const safeFile = sanitizeFileSegment(file.id, `f${file.fileIndex}`);
      const rawPath = path.join(jobTempDir, `${safeJob}_F${file.fileIndex}_${safeFile}.${ext}`);

      const dlResult = await downloadAndVerifyFile({
        url: file.url,
        destPath: rawPath,
        jobId: job.id,
        backendUrl,
        apiKey: token,
        connectorId,
        expectedSize: file.fileSize,
        expectedSha256: file.checksumSha256,
        onLog: (msg, type, details) => addLog(msg, type, 'Downloader', type === 'error' ? 'Failed' : 'OK', details),
      });
      if (!dlResult.success) {
        throw new Error(dlResult.error || 'DOCUMENT_DOWNLOAD_FAILED');
      }
      tempFiles.push(rawPath);

      const sig = await verifyBinarySignature(rawPath, file.mimeType);
      let effectiveMimeType = file.mimeType;
      if (!sig.success) {
        if (sig.detectedMimeType) {
          addLog(
            `MIME_MISMATCH_AUTODETECTED: File declared as ${file.mimeType} but magic bytes are ${sig.detectedMimeType}; using detected format.`,
            'warn',
            'Downloader',
            'Warning',
            { jobId: job.id, fileId: file.id, declaredMimeType: file.mimeType, detectedMimeType: sig.detectedMimeType }
          );
          effectiveMimeType = sig.detectedMimeType;
        } else {
          throw new Error(`DOCUMENT_VALIDATION_FAILED: ${sig.reason || 'invalid signature'}`);
        }
      }

      const norm = await normalizeDocument(rawPath, job.id, file.id, effectiveMimeType, jobTempDir, {
        paperSize: job.paperSize,
        orientation: job.orientation || 'PORTRAIT',
        fileIndex: file.fileIndex,
      });
      if (!norm.success || !norm.outputPath) {
        throw new Error(norm.errorCode || 'NORMALIZATION_FAILED');
      }
      tempFiles.push(norm.outputPath);
      totalPages += norm.pageCount || 1;

      const docToken = `FLUXA_JOB_${safeJob}_F${file.fileIndex + 1}`;
      journalFiles.push({
        fileId: file.id,
        fileIndex: file.fileIndex,
        fileName: file.fileName,
        mimeType: effectiveMimeType,
        expectedSha256: file.checksumSha256,
        calculatedSha256: dlResult.sha256,
        rawPath,
        readyPdfPath: norm.outputPath,
        spoolerDocumentToken: docToken,
        phase: 'NORMALIZED',
        pages: norm.pageCount || 1,
      });
    }

    journal.upsert(job.id, { phase: 'VERIFIED', files: journalFiles, tempFiles });
    await recordCloudEvent(job.id, 'DOWNLOADED', `Downloaded ${journalFiles.length} file(s) to secure temp storage.`, {
      idempotencyKey: `${job.id}:DOWNLOADED:${journalFiles.length}`,
    });
    await recordCloudEvent(job.id, 'VERIFIED', `SHA-256 and binary signatures verified for ${journalFiles.length} file(s).`, {
      idempotencyKey: `${job.id}:VERIFIED:${journalFiles.length}`,
    });

    // 3. Guard against duplicate already sitting in Windows spooler
    const preCheck = await queryWindowsPrintJobs(targetPrinter.systemName);
    if (preCheck.ok) {
      const alreadyQueued = preCheck.jobs.find((sj) =>
        journalFiles.some((jf) => jf.spoolerDocumentToken && matchesSpoolerDocumentName(sj.documentName, jf.spoolerDocumentToken))
      );
      if (alreadyQueued) {
        addLog(`Job ${job.id} already queued in Windows Spooler (#${alreadyQueued.id}); aborting duplicate submission.`, 'warn', 'PrintSpooler', 'Warning');
        journal.upsert(job.id, { phase: 'PRINTING', spoolerJobId: String(alreadyQueued.id) });
        await cleanupJobTempDir(tempRoot, job.id);
        return;
      }
    }

    // 4. Persist SUBMITTING in local crash journal BEFORE touching the printer!
    const printAttemptId =
      journal.get(job.id)?.printAttemptId ||
      claimRes.job?.currentPrintAttemptId ||
      `att_${crypto.randomUUID()}`;
    journal.markSubmitting(job.id, printAttemptId, targetPrinter.id, targetPrinter.systemName, journalFiles);
    await recordCloudEvent(job.id, 'SPOOLED', `Prepared ${journalFiles.length} file(s) (${totalPages} page(s)) for ${targetPrinter.systemName}.`, {
      idempotencyKey: `${printAttemptId}:SPOOLED:${journalFiles.length}`,
      printAttemptId,
      printerSystemName: targetPrinter.systemName,
    });

    updateLocalJob(job.id, (j) => ({
      ...j,
      status: 'Submitting',
      pages: totalPages,
      printAttemptId,
    }));

    // 5. Submit & monitor every file sequentially via Windows Print Spooler
    let lastSpoolerJobId: string | undefined;
    for (let i = 0; i < journalFiles.length; i++) {
      const jf = journalFiles[i];
      const docToken = jf.spoolerDocumentToken!;

      let handoffMethod = '';
      try {
        const handoff = await executeWindowsSilentPrint(
          {
            jobId: job.id,
            documentToken: docToken,
            targetPrinterSystemName: targetPrinter.systemName,
            readyPdfPath: jf.readyPdfPath!,
            localFilePath: jf.rawPath!,
            mimeType: jf.mimeType,
            copies: job.copies || 1,
            requiresColor: Boolean(job.requiresColor),
            duplex: Boolean(job.duplex ?? false),
            paperSize: job.paperSize,
            orientation: job.orientation || 'PORTRAIT',
            pageRange: job.pageRange,
            tempDir: jobTempDir,
          },
          app.getAppPath(),
          (msg, type, details) => addLog(msg, type, 'PrintSpooler', type === 'error' ? 'Failed' : 'OK', details)
        );
        handoffMethod = handoff.method;
      } catch (submitErr: any) {
        if (i === 0) {
          throw submitErr; // Zero files entered spooler; safe terminal failure
        }
        const msg = `Partial multi-file submission (${i}/${journalFiles.length} completed) failed on file #${i + 1}: ${submitErr?.message || submitErr}`;
        journal.upsert(job.id, { phase: 'NEEDS_RECONCILIATION', errorCode: 'PARTIAL_SUBMISSION', errorMessage: msg });
        updateLocalJob(job.id, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true, errorMessage: msg }));
        await recordCloudEvent(job.id, 'RECONCILIATION_REQUIRED', msg, {
          idempotencyKey: `${printAttemptId}:RECONCILIATION_REQUIRED:F${i + 1}`,
          printAttemptId,
          errorStage: 'SUBMIT',
          completionConfidence: 'AMBIGUOUS_AFTER_SUBMIT',
        });
        return;
      }

      jf.phase = 'SUBMITTED';
      journal.upsert(job.id, { phase: 'SUBMITTED', files: journalFiles });

      await updateCloudStatus(job.id, 'PRINT_SUBMITTED', {
        printAttemptId,
        completionConfidence: 'UNCONFIRMED_TRANSPORT',
        idempotencyKey: `${printAttemptId}:PRINT_SUBMITTED:F${i + 1}`,
        notes: `File ${i + 1}/${journalFiles.length} accepted for Windows Print Spooler via ${handoffMethod} (awaiting queue departure).`,
      });

      let sentPrintingTransition = false;
      let lastDetails: SpoolerStatusDetails | undefined;
      const monitorOutcome = await monitorPrintJob({
        jobId: job.id,
        printerName: targetPrinter.systemName,
        documentToken: docToken,
        onStatusUpdate: (st, details) => {
          lastDetails = details;
          handleMonitorUpdate(job.id, st, details);
          if (details?.spoolerJobId != null) {
            jf.spoolerJobId = String(details.spoolerJobId);
            lastSpoolerJobId = String(details.spoolerJobId);
          }
          if (st === 'PRINTING' && !sentPrintingTransition) {
            sentPrintingTransition = true;
            void updateCloudStatus(job.id, 'PRINTING', {
              printAttemptId,
              spoolerJobId: lastSpoolerJobId,
              notes: `File ${i + 1}/${journalFiles.length} actively printing in Windows Spooler.`,
            });
          }
        },
      });

      if (monitorOutcome === 'COMPLETED') {
        jf.phase = 'COMPLETED';
        journal.upsert(job.id, { files: journalFiles, spoolerJobId: lastSpoolerJobId });
        continue;
      }

      if (monitorOutcome === 'FAILED') {
        const errorCode = lastDetails?.errorCode || 'SPOOLER_FAILED';
        const failureMsg = lastDetails?.message || `File ${i + 1}/${journalFiles.length} failed in Windows Spooler.`;
        if (i > 0) {
          journal.upsert(job.id, { phase: 'NEEDS_RECONCILIATION', errorCode: 'PARTIAL_PRINT_FAILURE', errorMessage: failureMsg });
          updateLocalJob(job.id, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true, errorCode: 'PARTIAL_PRINT_FAILURE', errorMessage: failureMsg }));
          await recordCloudEvent(job.id, 'RECONCILIATION_REQUIRED', failureMsg, {
            idempotencyKey: `${printAttemptId}:RECONCILIATION_REQUIRED:F${i + 1}`,
            printAttemptId,
            spoolerJobId: lastSpoolerJobId,
            errorStage: 'MONITOR',
            errorCode: 'PARTIAL_PRINT_FAILURE',
            completionConfidence: 'AMBIGUOUS_AFTER_SUBMIT',
          });
        } else {
          journal.upsert(job.id, { phase: 'FAILED', errorCode, errorMessage: failureMsg });
          updateLocalJob(job.id, (j) => ({ ...j, status: 'Failed', errorCode, errorMessage: failureMsg }));
          await updateCloudStatus(job.id, 'FAILED', {
            printAttemptId,
            spoolerJobId: lastSpoolerJobId,
            errorStage: 'MONITOR',
            errorCode,
            idempotencyKey: `${printAttemptId}:FAILED:${errorCode}`,
            notes: failureMsg,
          });
          await cleanupJobTempDir(tempRoot, job.id);
        }
        return;
      }

      // Ambiguous / TIMEOUT / NEEDS_RECONCILIATION: NEVER falsely complete or auto-reprint!
      journal.upsert(job.id, { phase: 'NEEDS_RECONCILIATION', spoolerJobId: lastSpoolerJobId });
      updateLocalJob(job.id, (j) => ({
        ...j,
        status: 'Needs Reconciliation',
        needsReconciliation: true,
        spoolerJobId: lastSpoolerJobId,
      }));
      await recordCloudEvent(
        job.id,
        'RECONCILIATION_REQUIRED',
        `Ambiguous Windows Spooler state for file ${i + 1}/${journalFiles.length}. Verify physical printer output before any manual retry.`,
        {
          idempotencyKey: `${printAttemptId}:RECONCILIATION_REQUIRED:F${i + 1}`,
          printAttemptId,
          spoolerJobId: lastSpoolerJobId,
          errorStage: 'MONITOR',
          completionConfidence: 'AMBIGUOUS_AFTER_SUBMIT',
        }
      );
      return;
    }

    // 6. All files confirmed departed Windows Print Spooler without error!
    journal.upsert(job.id, { phase: 'COMPLETED', spoolerJobId: lastSpoolerJobId, files: journalFiles });
    const analytics: Analytics = { ...getAnalytics() };
    analytics.totalPrints += 1;
    analytics.revenue += job.revenue || 0;
    analytics.pages += totalPages;
    if (job.requiresColor) analytics.color += 1;
    else analytics.bw += 1;
    setStoreValue('analytics', analytics);

    updateLocalJob(job.id, (j) => ({
      ...j,
      status: 'Completed',
      pages: totalPages,
      spoolerJobId: lastSpoolerJobId,
      needsReconciliation: false,
    }));

    await updateCloudStatus(job.id, 'COMPLETED', {
      printAttemptId,
      spoolerJobId: lastSpoolerJobId,
      completionConfidence: 'VERIFIED_HARDWARE',
      idempotencyKey: `${printAttemptId}:COMPLETED`,
      notes: `All ${journalFiles.length} file(s) (${totalPages} page(s)) confirmed departed Windows Spooler without error.`,
    });

    await cleanupJobTempDir(tempRoot, job.id);
  } catch (err: any) {
    const errMsg = sanitizeLogMessage(err?.message || String(err));
    const errCode = errMsg.split(':', 1)[0] || 'JOB_FAILED';
    const errStage = inferCanonicalErrorStage(errCode);
    const currentPhase = journal.get(job.id)?.phase;
    const isPostSubmit = currentPhase === 'SUBMITTING' || currentPhase === 'SUBMITTED' || currentPhase === 'PRINTING';
    if (isPostSubmit) {
      journal.upsert(job.id, { phase: 'NEEDS_RECONCILIATION', errorCode: 'POST_SUBMIT_EXCEPTION', errorMessage: errMsg });
      updateLocalJob(job.id, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true, errorMessage: errMsg }));
      await recordCloudEvent(job.id, 'RECONCILIATION_REQUIRED', errMsg, {
        errorStage: errStage,
        completionConfidence: 'AMBIGUOUS_AFTER_SUBMIT',
      });
    } else {
      journal.upsert(job.id, { phase: 'FAILED', errorCode: errCode, errorMessage: errMsg });
      updateLocalJob(job.id, (j) => ({ ...j, status: 'Failed', errorMessage: errMsg }));
      await updateCloudStatus(job.id, 'FAILED', {
        errorStage: errStage,
        errorCode: errCode,
        idempotencyKey: `${job.id}:FAILED:${errCode}`,
        notes: errMsg,
      });
      await cleanupJobTempDir(tempRoot, job.id);
    }
    addLog(`Job ${job.id} error on ${targetPrinter.name}: ${errMsg}`, 'error', 'PrintSpooler', isPostSubmit ? 'Ambiguous' : 'Failed');
  } finally {
    stopLeaseRenewal();
  }
}

async function createDiagnosticTestPdf(destPath: string, title: string, printerName: string, connectorId: string): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  page.drawText('FLUXA Windows Connector — Diagnostic Test Page', {
    x: 48,
    y: 770,
    size: 18,
    font: fontBold,
    color: rgb(0.05, 0.08, 0.14),
  });
  page.drawText(`Title: ${title}`, { x: 48, y: 730, size: 12, font });
  page.drawText(`Printer: ${printerName}`, { x: 48, y: 710, size: 12, font });
  page.drawText(`Connector ID: ${connectorId}`, { x: 48, y: 690, size: 12, font });
  page.drawText(`Timestamp: ${new Date().toISOString()}`, { x: 48, y: 670, size: 12, font });
  page.drawText('If you can read this page, local PDF rendering and Windows spooler dispatch succeeded.', {
    x: 48,
    y: 630,
    size: 11,
    font,
    color: rgb(0.2, 0.25, 0.35),
  });

  const bytes = await pdfDoc.save();
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  await fs.promises.writeFile(destPath, bytes);
}

async function runLocalDiagnosticTestJob(job: Job, targetPrinter: Printer): Promise<void> {
  const connectorId = getStoreValue('connectorId');
  const tempRoot = getTempRoot();
  const jobTempDir = getJobTempDir(tempRoot, job.id);
  const safeJob = sanitizeFileSegment(job.id, 'test');
  const docToken = `FLUXA_TEST_${safeJob}`;
  const pdfPath = path.join(jobTempDir, `${docToken}.pdf`);

  try {
    updateLocalJob(job.id, (j) => ({ ...j, status: 'Processing', printerId: targetPrinter.id, printerSystemName: targetPrinter.systemName }));
    await createDiagnosticTestPdf(pdfPath, job.title, targetPrinter.systemName, connectorId);
    addLog(`Generated local diagnostic test PDF for "${targetPrinter.systemName}".`, 'info', 'TestPrint', 'OK', { jobId: job.id });

    await executeWindowsSilentPrint(
      {
        jobId: job.id,
        documentToken: docToken,
        targetPrinterSystemName: targetPrinter.systemName,
        readyPdfPath: pdfPath,
        localFilePath: pdfPath,
        mimeType: 'application/pdf',
        copies: 1,
        requiresColor: Boolean(job.requiresColor),
        duplex: false,
        paperSize: job.paperSize || 'A4',
        orientation: 'PORTRAIT',
        tempDir: jobTempDir,
      },
      app.getAppPath(),
      (msg, type, details) => addLog(msg, type, 'TestPrint', type === 'error' ? 'Failed' : 'OK', details)
    );

    updateLocalJob(job.id, (j) => ({ ...j, status: 'Completed', errorCode: undefined, errorMessage: undefined }));
    addLog(`Local diagnostic test job "${job.title}" sent to "${targetPrinter.systemName}".`, 'success', 'TestPrint', 'Completed', { jobId: job.id });
  } catch (err: any) {
    const msg = err?.message || String(err);
    updateLocalJob(job.id, (j) => ({ ...j, status: 'Failed', errorCode: 'LOCAL_TEST_FAILED', errorMessage: msg }));
    addLog(`Local diagnostic test job failed on "${targetPrinter.systemName}": ${msg}`, 'error', 'TestPrint', 'Failed', { jobId: job.id });
  } finally {
    await cleanupJobTempDir(tempRoot, job.id);
    syncRendererState();
  }
}

async function submitLocalJob(rawJob: any) {
  if (!rawJob || typeof rawJob !== 'object') {
    throw new Error('Invalid job payload.');
  }
  const jobId = String(rawJob.id || crypto.randomUUID());

  if (activeJobIds.has(jobId)) return;
  if (journal.shouldBlockAutoReprint(jobId)) {
    addLog(`Blocked duplicate submission for job ${jobId} (journal phase: ${journal.get(jobId)?.phase}).`, 'warn', 'Recovery', 'Blocked');
    return;
  }

  const job: Job = {
    id: jobId,
    title: String(rawJob.title || 'Cloud Print Job'),
    status: String(rawJob.status || 'Queued'),
    timestamp: new Date().toISOString(),
    overridePrinterId: rawJob.overridePrinterId || rawJob.printerId,
    requiresColor: Boolean(rawJob.requiresColor ?? rawJob.color ?? false),
    paperSize: String(rawJob.paperSize || 'A4'),
    orientation: rawJob.orientation || 'PORTRAIT',
    pageRange: rawJob.pageRange,
    revenue: typeof rawJob.revenue === 'number' ? rawJob.revenue : rawJob.estimatedCost || 0,
    pages: typeof rawJob.pages === 'number' ? rawJob.pages : rawJob.pageCount || 1,
    copies: Math.max(1, Math.min(99, Number(rawJob.copies || 1))),
    duplex: Boolean(rawJob.duplex ?? false),
    mimeType: rawJob.mimeType || (Array.isArray(rawJob.files) && rawJob.files[0]?.mimeType) || 'application/pdf',
    documentUrl: rawJob.documentUrl,
    expectedSize: rawJob.expectedSize,
    checksumSha256: rawJob.checksumSha256,
    files: extractJobFiles(rawJob),
  };

  const existingJobs = getJobs();
  if (!existingJobs.some((j) => j.id === job.id)) {
    setStoreValue('jobs', [...existingJobs, job]);
    syncRendererState();
  }

  // Never auto-reprint jobs already submitted/printing on cloud unless explicitly reconciled
  if (['PRINT_SUBMITTED', 'PRINTING'].includes(String(rawJob.status || '').toUpperCase())) {
    addLog(`Job ${job.id} arrived in post-submission status (${rawJob.status}); blocking duplicate print.`, 'warn', 'Recovery', 'Blocked');
    updateLocalJob(job.id, (j) => ({ ...j, status: 'Needs Reconciliation', needsReconciliation: true }));
    return;
  }

  const resolution = resolveTargetPrinter(job);
  if (!resolution.printer) {
    updateLocalJob(job.id, (j) => ({
      ...j,
      status: 'Waiting for Printer',
      errorCode: resolution.errorCode,
      errorMessage: resolution.reason,
    }));
    addLog(`Job ${job.id} waiting (${resolution.errorCode}): ${resolution.reason}`, 'warn', 'Routing', 'Waiting');
    return;
  }

  const isLocalTest = Boolean(rawJob.isLocalTest) || (!rawJob.id && !rawJob.documentUrl && (!rawJob.files || rawJob.files.length === 0));
  if (isLocalTest) {
    activeJobIds.add(job.id);
    void serializeOnPrinter(resolution.printer.systemName, async () => {
      try {
        await runLocalDiagnosticTestJob(job, resolution.printer!);
      } finally {
        activeJobIds.delete(job.id);
      }
    });
    return;
  }

  const targetPrinter = resolution.printer;
  activeJobIds.add(job.id);
  void serializeOnPrinter(targetPrinter.systemName, async () => {
    try {
      await processJobOnPrinter(job, targetPrinter);
    } finally {
      activeJobIds.delete(job.id);
    }
  });
}

function startBackgroundSync(win: BrowserWindow) {
  if (syncInterval) clearInterval(syncInterval);

  const runSyncTick = async () => {
    if (isSyncInFlight) return;
    const token = getStoreValue('workspaceToken');
    const backendUrl = getStoreValue('backendUrl');
    if (!token) return;

    isSyncInFlight = true;
    try {
      const currentPrinters = [...getPrinters()];
      const currentJobs = getJobs();

      try {
        const systemPrinters = await discoverSystemPrinters(win);
        for (const p of currentPrinters) {
          const isActivelyPrinting =
            activeJobIds.size > 0 &&
            currentJobs.some(
              (j) =>
                (j.printerId === p.id || j.printerSystemName === p.systemName) &&
                (j.status === 'Printing' || j.status === 'Submitting')
            );
          if (isActivelyPrinting || printerQueues.has(p.systemName)) {
            p.status = 'BUSY';
          } else {
            const sp = systemPrinters.find((item) => item.name === p.systemName || item.name === p.name);
            if (sp) {
              p.status = mapWindowsPrinterStatus(sp.rawStatus ?? sp.status);
              p.rawStatus = sp.rawStatus;
              if (sp.driverName) p.driverName = sp.driverName;
              if (sp.portName) p.portName = sp.portName;
            } else {
              p.status = 'OFFLINE';
            }
          }
        }
        setStoreValue('printers', currentPrinters);
      } catch {
        // Non-fatal; proceed with cached printer snapshot
      }

      const connectorId = getStoreValue('connectorId');
      const heartbeatPayload = {
        connectorId,
        hostname: os.hostname(),
        ipAddress:
          Object.values(os.networkInterfaces())
            .flat()
            .find((i) => i?.family === 'IPv4' && !i.internal)?.address || '127.0.0.1',
        version: app.isPackaged ? app.getVersion() : '1.0.0-dev',
        status: getStoreValue('connectorStatus') || 'ONLINE',
        printers: currentPrinters
          .filter((p) => p.enabled)
          .map((p) => ({
            name: p.name,
            macAddress: p.macAddress || p.hardwareKey,
            discoveryId: p.hardwareKey,
            connectionType: p.connectionType || 'USB',
            brand: p.brand || detectPrinterBrand(p.systemName, p.driverName),
            model: p.model || p.driverName || p.systemName,
            ipAddress: p.ipAddress || 'local',
            status: p.status,
            health: p.health >= 80 ? 'GOOD' : p.health >= 40 ? 'WARNING' : 'CRITICAL',
            capabilities: {
              documentFormats: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'],
            },
          })),
      };

      const response = await fetch(`${backendUrl}/api/v1/connector/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': token,
          'x-connector-id': connectorId,
        },
        body: JSON.stringify(heartbeatPayload),
      });

      if (response.ok) {
        consecutiveFailures = 0;
        setStoreValue('connectorStatus', 'ONLINE');
        const data = (await response.json()) as any;
        if (Array.isArray(data.jobs)) {
          for (const rawJob of data.jobs) {
            if (!rawJob?.id) continue;
            if (journal.shouldBlockAutoReprint(rawJob.id) || activeJobIds.has(rawJob.id)) continue;
            const localExisting = getJobs().find((j) => j.id === rawJob.id);
            if (!localExisting || localExisting.status === 'Waiting for Printer') {
              void submitLocalJob(rawJob);
            }
          }
        }
        setStoreValue('lastSync', new Date().toISOString());
      } else if (response.status === 401) {
        setStoreValue('connectorStatus', 'ERROR');
        addLog('Authentication failed (HTTP 401). Re-pair workspace token.', 'error', 'Heartbeat', 'Failed');
      } else {
        consecutiveFailures++;
        if (consecutiveFailures >= 3) {
          setStoreValue('connectorStatus', 'DEGRADED');
          addLog(`Heartbeat HTTP ${response.status}; connector degraded.`, 'warn', 'Heartbeat', 'Degraded');
        }
      }
    } catch (err: any) {
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        setStoreValue('connectorStatus', 'OFFLINE');
        addLog(`Network failure; connector offline: ${err?.message || err}`, 'error', 'Heartbeat', 'Offline');
      } else {
        addLog(`Heartbeat retry ${consecutiveFailures}/3: ${err?.message || err}`, 'warn', 'Heartbeat', 'Retrying');
      }
    } finally {
      isSyncInFlight = false;
      syncRendererState();
    }
  };

  void runSyncTick();
  syncInterval = setInterval(() => {
    void runSyncTick();
  }, 10_000);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (!app.isPackaged) {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    void mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools();
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  }

  return mainWindow;
}

app.whenReady().then(async () => {
  // One-time migration for persisted configs still referencing legacy fluxa8.vercel.app host
  const persistedUrl = getStoreValue('backendUrl');
  if (persistedUrl) {
    const migratedUrl = migrateLegacyBackendUrl(persistedUrl);
    if (migratedUrl !== persistedUrl) {
      setStoreValue('backendUrl', migratedUrl);
      addLog(`Migrated legacy backend URL to ${migratedUrl}`, 'info', 'System', 'Migrated');
    }
  }
  journal = new JobJournal(getJournalPath());
  await cleanupStaleTempFiles(getTempRoot());
  await reconcileJobs();
  const win = createWindow();
  addLog('FLUXA Windows Desktop Connector initialized.', 'success', 'System', 'Ready', {
    electronVersion: process.versions.electron,
  });
  if (getStoreValue('workspaceToken')) {
    startBackgroundSync(win);
  }
});

app.on('window-all-closed', () => {
  if (syncInterval) clearInterval(syncInterval);
  if (process.platform !== 'darwin') app.quit();
});

// Narrow validated IPC surface (no nodeIntegration in renderer)
ipcMain.handle('get-state', () => ({
  printers: getPrinters(),
  jobs: getJobs(),
  analytics: getAnalytics(),
  logs: getLogs().slice(-100),
  workspaceConfig: getWorkspaceConfigObj(),
}));

ipcMain.handle('get-workspace-config', () => getWorkspaceConfigObj());

ipcMain.handle('pair-workspace', async (_e, config: { token?: string; backendUrl?: string }) => {
  if (!config || typeof config !== 'object') throw new Error('Invalid pairing config.');
  const token = String(config.token || '').trim();
  if (!token) throw new Error('Workspace Token is required.');
  const backendUrl = validateBackendUrl(
    config.backendUrl || process.env.FLUXA_API_URL || DEFAULT_BACKEND_URL
  );
  const connectorId = getStoreValue('connectorId');

  try {
    addLog(`Initiating pairing request to: ${backendUrl}`, 'info', 'Auth', 'In Progress');
    const response = await fetch(`${backendUrl}/api/v1/connector/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': token,
        'x-connector-id': connectorId,
      },
    });
    if (!response.ok) {
      const errData = (await response.json().catch(() => ({}))) as any;
      throw new Error(errData.error || `Verification failed (HTTP ${response.status})`);
    }

    const data = (await response.json()) as any;
    setStoreValue('workspaceToken', token);
    setStoreValue('organizationName', data.organizationName || 'FLUXA Workspace');
    setStoreValue('organizationId', data.organizationId || '');
    setStoreValue('backendUrl', backendUrl);
    setStoreValue('lastSync', new Date().toISOString());

    addLog(`Paired with Workspace: ${data.organizationName}`, 'success', 'Auth', 'Success');
    if (mainWindow) {
      await triggerAutomaticDeviceScan(token, backendUrl, mainWindow);
      startBackgroundSync(mainWindow);
    }
    return getWorkspaceConfigObj();
  } catch (err: any) {
    addLog(`Pairing failed: ${err?.message || err}`, 'error', 'Auth', 'Failed');
    throw err;
  }
});

ipcMain.handle('unpair-workspace', () => {
  setStoreValue('workspaceToken', '');
  setStoreValue('organizationName', '');
  setStoreValue('organizationId', '');
  setStoreValue('lastSync', '');
  setStoreValue('printers', []);
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
  syncRendererState();
  return getWorkspaceConfigObj();
});

ipcMain.handle('run-device-scan', async () => {
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  if (!token) throw new Error('Not paired.');
  await triggerAutomaticDeviceScan(token, backendUrl, mainWindow);
  return getWorkspaceConfigObj();
});

ipcMain.handle('get-system-printers', async () => {
  return discoverSystemPrinters(mainWindow);
});

ipcMain.handle('add-printer', async (_e, name: unknown) => {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Valid Windows printer name required.');
  const token = getStoreValue('workspaceToken');
  const backendUrl = getStoreValue('backendUrl');
  const connectorId = getStoreValue('connectorId');
  if (!token) throw new Error('Not paired.');

  const systemPrinters = await discoverSystemPrinters(mainWindow);
  const found = systemPrinters.find((sp) => sp.name === name.trim());
  if (!found) throw new Error(`Printer "${name}" not found on Windows.`);

  const registered = await registerSingleSystemPrinter(found, token, backendUrl, connectorId);
  if (!registered) throw new Error(`Failed to register printer "${name}" with FLUXA Cloud.`);
  syncRendererState();
  return getPrinters();
});

ipcMain.handle('update-printer', (_e, id: unknown, updates: unknown) => {
  if (typeof id !== 'string' || !id.trim()) throw new Error('Invalid printer id.');
  const cleanUpdates = sanitizePrinterUpdate(updates);
  const printers = getPrinters().map((p) => (p.id === id ? { ...p, ...cleanUpdates } : p));
  setStoreValue('printers', printers);
  syncRendererState();
  return printers;
});

ipcMain.handle('submit-job', (_e, job: unknown) => {
  void submitLocalJob(job).catch((err: any) => {
    addLog(`IPC submit-job rejected: ${err?.message || err}`, 'error', 'IPC', 'Failed');
  });
  return { jobs: getJobs(), analytics: getAnalytics() };
});

ipcMain.handle('get-diagnostics', () => ({
  os: `${os.type()} ${os.release()}`,
  arch: os.arch(),
  cpus: os.cpus().length,
  freeMem: `${Math.round(os.freemem() / 1024 / 1024)} MB`,
  totalMem: `${Math.round(os.totalmem() / 1024 / 1024)} MB`,
  uptime: os.uptime(),
  dbEncrypted: true,
  certSigned: app.isPackaged,
  connectorVersion: app.getVersion(),
  electronVersion: process.versions.electron,
  tempDir: getTempRoot(),
}));

ipcMain.handle('clear-logs', () => {
  setStoreValue('logs', []);
  return [];
});

ipcMain.handle('trigger-update', async () => {
  try {
    await autoUpdater.downloadUpdate();
    return true;
  } catch (err: any) {
    addLog(`Auto-update failed: ${err?.message || err}`, 'warn', 'Updater', 'Failed');
    return false;
  }
});
