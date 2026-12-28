import { spawn } from 'child_process';
import { encodePsCommand, escapePsSingleQuote } from './security';

export interface SpoolerJob {
  id: number;
  printerName: string;
  documentName: string;
  jobStatus: string;
  submittedTime: Date;
  totalPages?: number;
  pagesPrinted?: number;
  sizeBytes?: number;
}

export interface SpoolerQueryResult {
  ok: boolean;
  jobs: SpoolerJob[];
  error?: string;
}

export type SpoolerJobClassification =
  | 'SPOOLING'
  | 'PRINTING'
  | 'PRINTED'
  | 'PAUSED'
  | 'PAPER_OUT'
  | 'PAPER_JAM'
  | 'OFFLINE'
  | 'ERROR'
  | 'DELETED'
  | 'CANCELLED'
  | 'USER_INTERVENTION'
  | 'UNKNOWN';

export type PrintStatusResult =
  | 'COMPLETED'
  | 'FAILED'
  | 'PRINTING'
  | 'TIMEOUT'
  | 'NEEDS_RECONCILIATION';

export interface SpoolerStatusDetails {
  spoolerJobId?: number | null;
  documentName?: string;
  status?: string;
  classification?: SpoolerJobClassification;
  pagesPrinted?: number;
  totalPages?: number;
  errorCode?: string;
  message?: string;
  lastStatus?: string;
  ambiguous?: boolean;
}

export function parsePowerShellDate(raw: unknown): Date {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  if (typeof raw === 'string') {
    const msMatch = raw.match(/\/Date\((-?\d+)(?:[+-]\d+)?\)\//);
    if (msMatch) {
      const ms = Number(msMatch[1]);
      if (Number.isFinite(ms)) return new Date(ms);
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw);
  }
  return new Date();
}

export function classifySpoolerJobStatus(rawStatus: string | undefined | null): SpoolerJobClassification {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (!s) return 'UNKNOWN';
  // Order matters: check terminal/error conditions before generic active states.
  if (s.includes('paperout') || s.includes('paper out') || s.includes('out of paper')) return 'PAPER_OUT';
  if (s.includes('jam')) return 'PAPER_JAM';
  if (s.includes('userintervention') || s.includes('user intervention') || s.includes('blocked')) return 'USER_INTERVENTION';
  if (s.includes('offline')) return 'OFFLINE';
  if (s.includes('cancel')) return 'CANCELLED';
  if (s.includes('error')) return 'ERROR';
  if (s.includes('paused') || s.includes('pause')) return 'PAUSED';
  // Check completed/printed BEFORE deleting so compound flags like "Printed, Deleting" classify accurately.
  if (s.includes('complete') || s.includes('printed') || s.includes('retained')) return 'PRINTED';
  if (s.includes('deleting') || s.includes('deleted')) return 'DELETED';
  if (s.includes('spooling')) return 'SPOOLING';
  if (s.includes('printing') || s.includes('sent')) return 'PRINTING';
  return 'UNKNOWN';
}

export function isTerminalErrorClassification(cls: SpoolerJobClassification): boolean {
  return (
    cls === 'PAPER_OUT' ||
    cls === 'PAPER_JAM' ||
    cls === 'USER_INTERVENTION' ||
    cls === 'OFFLINE' ||
    cls === 'ERROR' ||
    cls === 'DELETED' ||
    cls === 'CANCELLED'
  );
}

/**
 * Matches a Windows spooler DocumentName against a FLUXA token with boundary safety
 * so `FLUXA_JOB_1` does NOT accidentally match `FLUXA_JOB_10`.
 */
export function matchesSpoolerDocumentName(documentName: string, token: string): boolean {
  if (!documentName || !token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRegex = new RegExp(`(?:^|[^a-zA-Z0-9_-])${escaped}(?:$|[^a-zA-Z0-9_-])`);
  return boundaryRegex.test(documentName);
}

export function parseWindowsPrintJobsJson(rawJson: string): SpoolerJob[] {
  try {
    return parseWindowsPrintJobsJsonStrict(rawJson);
  } catch (err: any) {
    console.warn('[spooler] Failed to parse print job JSON:', err?.message || err);
    return [];
  }
}

export function parseWindowsPrintJobsJsonStrict(rawJson: string): SpoolerJob[] {
  const trimmed = rawJson.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items
    .filter((j: any) => j && typeof j.Id === 'number')
    .map((j: any) => ({
      id: j.Id,
      printerName: String(j.PrinterName || ''),
      documentName: String(j.DocumentName || ''),
      jobStatus: String(j.JobStatus ?? 'Unknown'),
      submittedTime: parsePowerShellDate(j.SubmittedTime),
      totalPages: typeof j.TotalPages === 'number' ? j.TotalPages : undefined,
      pagesPrinted: typeof j.PagesPrinted === 'number' ? j.PagesPrinted : undefined,
      sizeBytes: typeof j.Size === 'number' ? j.Size : undefined,
    }));
}

export async function queryWindowsPrintJobs(
  printerName: string,
  timeoutMs = 10_000
): Promise<SpoolerQueryResult> {
  if (process.platform !== 'win32') {
    return { ok: false, jobs: [], error: 'Not running on Windows.' };
  }

  const safeName = escapePsSingleQuote(printerName);
  const psScript = `
$ErrorActionPreference = 'Stop'
$jobs = Get-PrintJob -PrinterName '${safeName}' -ErrorAction Stop |
  Select-Object Id, PrinterName, DocumentName, @{Name='JobStatus';Expression={$_.JobStatus.ToString()}}, SubmittedTime, TotalPages, PagesPrinted, Size
if ($null -eq $jobs) {
  '[]'
} else {
  $jobs | ConvertTo-Json -Depth 2 -Compress
}
`;
  const encoded = encodePsCommand(psScript);

  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ]);

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      resolve({ ok: false, jobs: [], error: 'Get-PrintJob timed out' });
    }, timeoutMs);

    child.stdout.on('data', (data) => { stdout += data.toString('utf8'); });
    child.stderr.on('data', (data) => { stderr += data.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, jobs: [], error: err.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const lowerErr = stderr.toLowerCase();
        // Empty queue throws no error on most drivers, but some return "No MSFT_PrintJob objects found"
        if (lowerErr.includes('no msft_printjob') || lowerErr.includes('no print job')) {
          resolve({ ok: true, jobs: [] });
          return;
        }
        resolve({ ok: false, jobs: [], error: stderr.trim() || `PowerShell exit code ${code}` });
        return;
      }
      try {
        resolve({ ok: true, jobs: parseWindowsPrintJobsJsonStrict(stdout) });
      } catch (parseErr: any) {
        resolve({
          ok: false,
          jobs: [],
          error: `SPOOLER_JSON_PARSE_ERROR: ${parseErr?.message || String(parseErr)}`,
        });
      }
    });
  });
}

export async function getWindowsPrintJobs(printerName: string): Promise<SpoolerJob[]> {
  const result = await queryWindowsPrintJobs(printerName);
  return result.jobs;
}

export interface MonitorPrintJobOptions {
  jobId: string;
  printerName: string;
  documentToken?: string;
  onStatusUpdate: (status: PrintStatusResult, details?: SpoolerStatusDetails) => void;
  timeoutMs?: number;
  appearTimeoutMs?: number;
  pollIntervalMs?: number;
  requiredCleanAbsences?: number;
  maxConsecutiveQueryErrors?: number;
  queryJobsFn?: (printerName: string) => Promise<SpoolerQueryResult>;
  alreadySeen?: boolean;
  knownSpoolerJobId?: number | null;
}

export function getAdaptivePollDelayMs(elapsedMs: number): number {
  // Poll aggressively right after submission to catch fast 1-page jobs entering & exiting Get-PrintJob.
  if (elapsedMs < 5_000) return 300;
  if (elapsedMs < 30_000) return 1_500;
  return 3_000;
}

export async function monitorPrintJob(
  optionsOrJobId: MonitorPrintJobOptions | string,
  printerNameArg?: string,
  onStatusUpdateArg?: (status: PrintStatusResult, details?: SpoolerStatusDetails) => void,
  timeoutMsArg?: number
): Promise<PrintStatusResult> {
  const opts: MonitorPrintJobOptions =
    typeof optionsOrJobId === 'string'
      ? {
          jobId: optionsOrJobId,
          printerName: printerNameArg || '',
          onStatusUpdate: onStatusUpdateArg || (() => {}),
          timeoutMs: timeoutMsArg,
        }
      : optionsOrJobId;

  const {
    jobId,
    printerName,
    documentToken = `FLUXA_JOB_${jobId}`,
    onStatusUpdate,
    timeoutMs = 300_000,
    appearTimeoutMs = 30_000,
    pollIntervalMs,
    requiredCleanAbsences = 2,
    maxConsecutiveQueryErrors = 5,
    queryJobsFn = queryWindowsPrintJobs,
    alreadySeen = false,
    knownSpoolerJobId = null,
  } = opts;

  const startTime = Date.now();
  let jobSeenInSpooler = alreadySeen;
  let lastSeenStatus = 'Unknown';
  let lastClassification: SpoolerJobClassification = 'UNKNOWN';
  let spoolerJobId: number | null = knownSpoolerJobId;
  let consecutiveMissing = 0;
  let consecutiveQueryErrors = 0;
  let lastPagesPrinted: number | undefined;
  let lastTotalPages: number | undefined;

  return new Promise<PrintStatusResult>((resolve) => {
    let polling = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (finished) return;
      const delay = typeof pollIntervalMs === 'number'
        ? pollIntervalMs
        : getAdaptivePollDelayMs(Date.now() - startTime);
      timer = setTimeout(() => {
        void tick();
      }, delay);
    };

    const finish = (status: PrintStatusResult, details?: SpoolerStatusDetails) => {
      if (finished) return;
      finished = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      onStatusUpdate(status, details);
      resolve(status);
    };

    const tick = async () => {
      if (finished || polling) return;
      polling = true;
      try {
        if (Date.now() - startTime > timeoutMs) {
          finish('NEEDS_RECONCILIATION', {
            spoolerJobId,
            lastStatus: lastSeenStatus,
            classification: lastClassification,
            errorCode: 'SPOOLER_MONITOR_TIMEOUT',
            message: `Timed out monitoring Windows Spooler after ${timeoutMs}ms (last status: ${lastSeenStatus}). Verify printer output manually before reprinting.`,
            ambiguous: true,
          });
          return;
        }

        const result = await queryJobsFn(printerName);
        if (!result.ok) {
          consecutiveQueryErrors++;
          // CRITICAL: Never interpret a PowerShell query failure as job departure -> COMPLETED!
          if (consecutiveQueryErrors >= maxConsecutiveQueryErrors) {
            finish('NEEDS_RECONCILIATION', {
              spoolerJobId,
              lastStatus: lastSeenStatus,
              errorCode: 'SPOOLER_QUERY_UNAVAILABLE',
              message: `Windows Spooler query failed ${consecutiveQueryErrors} consecutive times (${result.error || 'unknown'}). Outcome ambiguous; verify printer output before reprinting.`,
              ambiguous: true,
            });
          }
          return;
        }

        consecutiveQueryErrors = 0;

        const match = result.jobs.find(
          (j) =>
            (spoolerJobId !== null && j.id === spoolerJobId) ||
            matchesSpoolerDocumentName(j.documentName, documentToken)
        );

        if (match) {
          jobSeenInSpooler = true;
          consecutiveMissing = 0;
          spoolerJobId = match.id;
          lastSeenStatus = match.jobStatus;
          lastClassification = classifySpoolerJobStatus(match.jobStatus);
          lastPagesPrinted = match.pagesPrinted;
          lastTotalPages = match.totalPages;

          if (isTerminalErrorClassification(lastClassification)) {
            const errorCode =
              lastClassification === 'DELETED' || lastClassification === 'CANCELLED'
                ? 'SPOOLER_JOB_CANCELLED'
                : lastClassification === 'PAPER_OUT'
                  ? 'PRINTER_PAPER_OUT'
                  : lastClassification === 'PAPER_JAM'
                    ? 'PRINTER_PAPER_JAM'
                    : lastClassification === 'OFFLINE'
                      ? 'PRINTER_OFFLINE'
                      : lastClassification === 'USER_INTERVENTION'
                        ? 'PRINTER_USER_INTERVENTION'
                        : 'PRINTER_ERROR';
            finish('FAILED', {
              spoolerJobId: match.id,
              documentName: match.documentName,
              status: match.jobStatus,
              classification: lastClassification,
              pagesPrinted: match.pagesPrinted,
              totalPages: match.totalPages,
              errorCode,
              message: `Windows Spooler reported ${lastClassification}: ${match.jobStatus}`,
              ambiguous: false,
            });
            return;
          }

          onStatusUpdate('PRINTING', {
            spoolerJobId: match.id,
            documentName: match.documentName,
            status: match.jobStatus,
            classification: lastClassification,
            pagesPrinted: match.pagesPrinted,
            totalPages: match.totalPages,
          });
          return;
        }

        // Not present in a successful Get-PrintJob snapshot
        if (jobSeenInSpooler) {
          consecutiveMissing++;
          if (consecutiveMissing >= requiredCleanAbsences) {
            if (isTerminalErrorClassification(lastClassification)) {
              finish('FAILED', {
                spoolerJobId,
                status: lastSeenStatus,
                classification: lastClassification,
                errorCode: 'SPOOLER_DEPARTED_AFTER_ERROR',
                message: `Job left spooler after error state: ${lastSeenStatus}`,
                ambiguous: false,
              });
            } else {
              finish('COMPLETED', {
                spoolerJobId,
                status: lastSeenStatus,
                classification: lastClassification,
                pagesPrinted: lastPagesPrinted,
                totalPages: lastTotalPages,
              });
            }
          }
          return;
        }

        if (Date.now() - startTime > appearTimeoutMs) {
          // Ambiguous: some fast virtual/laser printers finish between polls, or the driver renamed the doc.
          finish('NEEDS_RECONCILIATION', {
            spoolerJobId: null,
            errorCode: 'SPOOLER_JOB_NOT_OBSERVED',
            message: `Job token "${documentToken}" was not observed in Windows Spooler within ${appearTimeoutMs}ms. Do not auto-reprint; verify physical output.`,
            ambiguous: true,
          });
        }
      } finally {
        polling = false;
        if (!finished) scheduleNext();
      }
    };

    void tick();
  });
}
