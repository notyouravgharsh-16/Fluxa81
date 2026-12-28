import * as fs from 'fs';
import * as path from 'path';

export type JournalPhase =
  | 'DISCOVERED'
  | 'CLAIMED'
  | 'DOWNLOADING'
  | 'VERIFIED'
  | 'NORMALIZED'
  | 'SUBMITTING'
  | 'SUBMITTED'
  | 'PRINTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'NEEDS_RECONCILIATION'
  | 'CANCELLED';

export interface JournalFileEntry {
  fileId: string;
  fileIndex: number;
  fileName: string;
  mimeType: string;
  expectedSha256?: string;
  calculatedSha256?: string;
  rawPath?: string;
  readyPdfPath?: string;
  spoolerDocumentToken?: string;
  spoolerJobId?: string;
  phase: JournalPhase;
  pages?: number;
}

export interface JournalJobEntry {
  jobId: string;
  phase: JournalPhase;
  printAttemptId?: string;
  spoolerJobId?: string;
  targetPrinterId?: string;
  targetSystemName?: string;
  files: JournalFileEntry[];
  tempFiles: string[];
  errorCode?: string;
  errorMessage?: string;
  submittedAt?: string;
  updatedAt: string;
}

interface JournalSnapshot {
  version: 1;
  jobs: Record<string, JournalJobEntry>;
}

const ANTI_REPRINT_PHASES = new Set<JournalPhase>([
  'SUBMITTING',
  'SUBMITTED',
  'PRINTING',
  'COMPLETED',
  'NEEDS_RECONCILIATION',
]);

/**
 * Durable crash-safe local job journal stored in Electron userData via atomic write+rename.
 * Prevents duplicate physical prints after crashes, restarts, or network drops post-submission.
 */
export class JobJournal {
  private readonly filePath: string;
  private entries: Record<string, JournalJobEntry> = {};

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.entries = {};
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (!raw) {
        this.entries = {};
        return;
      }
      const parsed = JSON.parse(raw) as Partial<JournalSnapshot>;
      if (parsed && parsed.jobs && typeof parsed.jobs === 'object') {
        this.entries = parsed.jobs;
      } else {
        this.entries = {};
      }
    } catch (err: any) {
      console.error('[JobJournal] Failed to load journal; preserving corrupt file backup:', err?.message || err);
      try {
        if (fs.existsSync(this.filePath)) {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt.${Date.now()}.bak`);
        }
      } catch (bakErr: any) {
        console.error('[JobJournal] Failed to back up corrupt journal:', bakErr?.message || bakErr);
      }
      this.entries = {};
    }
  }

  private persist(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const snapshot: JournalSnapshot = {
      version: 1,
      jobs: this.entries,
    };
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  get(jobId: string): JournalJobEntry | undefined {
    return this.entries[jobId];
  }

  getAll(): JournalJobEntry[] {
    return Object.values(this.entries);
  }

  upsert(jobId: string, partial: Partial<JournalJobEntry>): JournalJobEntry {
    const now = new Date().toISOString();
    const existing = this.entries[jobId];
    const updated: JournalJobEntry = {
      jobId,
      phase: partial.phase ?? existing?.phase ?? 'DISCOVERED',
      printAttemptId: partial.printAttemptId ?? existing?.printAttemptId,
      spoolerJobId: partial.spoolerJobId ?? existing?.spoolerJobId,
      targetPrinterId: partial.targetPrinterId ?? existing?.targetPrinterId,
      targetSystemName: partial.targetSystemName ?? existing?.targetSystemName,
      files: partial.files ?? existing?.files ?? [],
      tempFiles: partial.tempFiles ?? existing?.tempFiles ?? [],
      errorCode: partial.errorCode !== undefined ? partial.errorCode : existing?.errorCode,
      errorMessage: partial.errorMessage !== undefined ? partial.errorMessage : existing?.errorMessage,
      submittedAt: partial.submittedAt ?? existing?.submittedAt,
      updatedAt: now,
    };
    this.entries[jobId] = updated;
    this.persist();
    return updated;
  }

  markSubmitting(
    jobId: string,
    printAttemptId: string,
    targetPrinterId: string,
    targetSystemName: string,
    files: JournalFileEntry[]
  ): JournalJobEntry {
    return this.upsert(jobId, {
      phase: 'SUBMITTING',
      printAttemptId,
      targetPrinterId,
      targetSystemName,
      files,
      submittedAt: new Date().toISOString(),
      errorCode: undefined,
      errorMessage: undefined,
    });
  }

  shouldBlockAutoReprint(jobId: string): boolean {
    const entry = this.entries[jobId];
    if (!entry) return false;
    return ANTI_REPRINT_PHASES.has(entry.phase);
  }

  getInFlightReconciliationJobs(): JournalJobEntry[] {
    return this.getAll().filter(
      (entry) => entry.phase === 'SUBMITTING' || entry.phase === 'SUBMITTED' || entry.phase === 'PRINTING'
    );
  }

  remove(jobId: string): void {
    if (!(jobId in this.entries)) return;
    delete this.entries[jobId];
    this.persist();
  }

  clear(): void {
    this.entries = {};
    this.persist();
  }
}
