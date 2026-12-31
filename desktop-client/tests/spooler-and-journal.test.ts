import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { JobJournal } from '../src/journal';
import { buildSumatraPrintArgs, resolveAsarUnpackedPath } from '../src/print-engine';
import {
  escapePsSingleQuote,
  isValidPageRange,
  migrateLegacyBackendUrl,
  redactUrlForLog,
  sanitizeLogMessage,
  sanitizePrinterUpdate,
  validateBackendUrl,
} from '../src/security';
import {
  classifySpoolerJobStatus,
  getAdaptivePollDelayMs,
  matchesSpoolerDocumentName,
  monitorPrintJob,
  parsePowerShellDate,
  parseWindowsPrintJobsJson,
  parseWindowsPrintJobsJsonStrict,
  type PrintStatusResult,
  type SpoolerQueryResult,
} from '../src/spooler';

describe('Windows spooler monitoring, journal anti-duplicate protection & print engine helpers', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxa-win-spool-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('classifies Windows spooler statuses and parses /Date(ms)/ timestamps', () => {
    assert.equal(classifySpoolerJobStatus('Spooling'), 'SPOOLING');
    assert.equal(classifySpoolerJobStatus('Printing'), 'PRINTING');
    assert.equal(classifySpoolerJobStatus('Printed, Retained'), 'PRINTED');
    assert.equal(classifySpoolerJobStatus('Printed, Deleting'), 'PRINTED');
    assert.throws(() => parseWindowsPrintJobsJsonStrict('{malformed json'));
    assert.equal(classifySpoolerJobStatus('Paused'), 'PAUSED');
    assert.equal(classifySpoolerJobStatus('PaperOut'), 'PAPER_OUT');
    assert.equal(classifySpoolerJobStatus('Paper Jam'), 'PAPER_JAM');
    assert.equal(classifySpoolerJobStatus('Offline'), 'OFFLINE');
    assert.equal(classifySpoolerJobStatus('Error, Printing'), 'ERROR');
    assert.equal(classifySpoolerJobStatus('Deleting'), 'DELETED');
    assert.equal(classifySpoolerJobStatus('UserIntervention'), 'USER_INTERVENTION');

    const dt = parsePowerShellDate('/Date(1700000000000)/');
    assert.equal(dt.getTime(), 1700000000000);

    const parsed = parseWindowsPrintJobsJson(
      JSON.stringify({
        Id: 42,
        PrinterName: 'HP M404',
        DocumentName: 'FLUXA_JOB_abc_F1.pdf',
        JobStatus: 'Printing',
        SubmittedTime: '/Date(1700000000000)/',
        TotalPages: 3,
        PagesPrinted: 1,
      })
    );
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].id, 42);
    assert.equal(parsed[0].totalPages, 3);
    assert.equal(parsed[0].pagesPrinted, 1);
  });

  it('uses adaptive fast-start polling cadence to catch rapid 1-page Windows spooler jobs', () => {
    assert.equal(getAdaptivePollDelayMs(0), 300);
    assert.equal(getAdaptivePollDelayMs(4999), 300);
    assert.equal(getAdaptivePollDelayMs(5000), 1500);
    assert.equal(getAdaptivePollDelayMs(30000), 3000);
  });

  it('matches exact spooler DocumentName tokens without prefix collisions', () => {
    assert.equal(matchesSpoolerDocumentName('FLUXA_JOB_10.pdf', 'FLUXA_JOB_1'), false);
    assert.equal(matchesSpoolerDocumentName('FLUXA_JOB_1.pdf', 'FLUXA_JOB_1'), true);
    assert.equal(matchesSpoolerDocumentName('Microsoft Print - FLUXA_JOB_abc_F1.pdf', 'FLUXA_JOB_abc_F1'), true);
    assert.equal(matchesSpoolerDocumentName('FLUXA_JOB_abc_F10.pdf', 'FLUXA_JOB_abc_F1'), false);
  });

  it('reports COMPLETED only after seen in spooler and consecutive clean absences', async () => {
    const snapshots: SpoolerQueryResult[] = [
      {
        ok: true,
        jobs: [
          {
            id: 7,
            printerName: 'Canon',
            documentName: 'FLUXA_JOB_j1_F1.pdf',
            jobStatus: 'Printing',
            submittedTime: new Date(),
          },
        ],
      },
      { ok: true, jobs: [] },
      { ok: true, jobs: [] },
    ];
    let idx = 0;
    const seenStatuses: PrintStatusResult[] = [];

    const finalStatus = await monitorPrintJob({
      jobId: 'j1',
      printerName: 'Canon',
      documentToken: 'FLUXA_JOB_j1_F1',
      pollIntervalMs: 10,
      requiredCleanAbsences: 2,
      queryJobsFn: async () => snapshots[Math.min(idx++, snapshots.length - 1)],
      onStatusUpdate: (s) => seenStatuses.push(s),
    });

    assert.equal(finalStatus, 'COMPLETED');
    assert.deepEqual(seenStatuses, ['PRINTING', 'COMPLETED']);
  });

  it('never falsely completes when PowerShell Get-PrintJob fails repeatedly', async () => {
    const seen: PrintStatusResult[] = [];
    const finalStatus = await monitorPrintJob({
      jobId: 'j2',
      printerName: 'Canon',
      documentToken: 'FLUXA_JOB_j2_F1',
      alreadySeen: true,
      knownSpoolerJobId: 9,
      pollIntervalMs: 10,
      maxConsecutiveQueryErrors: 2,
      queryJobsFn: async () => ({ ok: false, jobs: [], error: 'Spooler RPC failed' }),
      onStatusUpdate: (s) => seen.push(s),
    });
    assert.equal(finalStatus, 'NEEDS_RECONCILIATION');
    assert.equal(seen.includes('COMPLETED'), false);
  });

  it('maps PaperOut in spooler directly to FAILED without marking COMPLETED', async () => {
    let errorCode: string | undefined;
    const finalStatus = await monitorPrintJob({
      jobId: 'j3',
      printerName: 'Epson',
      documentToken: 'FLUXA_JOB_j3_F1',
      pollIntervalMs: 10,
      queryJobsFn: async () => ({
        ok: true,
        jobs: [
          {
            id: 11,
            printerName: 'Epson',
            documentName: 'FLUXA_JOB_j3_F1.pdf',
            jobStatus: 'PaperOut',
            submittedTime: new Date(),
          },
        ],
      }),
      onStatusUpdate: (_s, details) => { errorCode = details?.errorCode; },
    });
    assert.equal(finalStatus, 'FAILED');
    assert.equal(errorCode, 'PRINTER_PAPER_OUT');
  });

  it('flags ambiguous disappearance after restart and prevents duplicate reprint in JobJournal', () => {
    const journalPath = path.join(tmpDir, 'job-journal.json');
    const j1 = new JobJournal(journalPath);
    j1.markSubmitting('job_multi', 'att_1', 'prn_1', 'HP LaserJet Pro', [
      { fileId: 'f0', fileIndex: 0, fileName: 'a.pdf', mimeType: 'application/pdf', phase: 'NORMALIZED', spoolerDocumentToken: 'FLUXA_JOB_job_multi_F1' },
      { fileId: 'f1', fileIndex: 1, fileName: 'b.png', mimeType: 'image/png', phase: 'NORMALIZED', spoolerDocumentToken: 'FLUXA_JOB_job_multi_F2' },
    ]);

    // Simulated connector restart reading disk snapshot
    const j2 = new JobJournal(journalPath);
    assert.equal(j2.shouldBlockAutoReprint('job_multi'), true);
    assert.equal(j2.getInFlightReconciliationJobs().length, 1);
    assert.equal(j2.get('job_multi')?.files.length, 2);

    j2.upsert('job_multi', { phase: 'NEEDS_RECONCILIATION' });
    assert.equal(j2.shouldBlockAutoReprint('job_multi'), true);

    j2.upsert('job_pre_fail', { phase: 'FAILED', files: [] });
    assert.equal(j2.shouldBlockAutoReprint('job_pre_fail'), false);
  });

  it('resolves app.asar.unpacked paths, SumatraPDF print args, and security helpers', () => {
    assert.equal(
      resolveAsarUnpackedPath('C:\\Program Files\\FLUXA\\resources\\app.asar\\node_modules\\pdf-to-printer\\dist\\SumatraPDF.exe'),
      'C:\\Program Files\\FLUXA\\resources\\app.asar.unpacked\\node_modules\\pdf-to-printer\\dist\\SumatraPDF.exe'
    );
    assert.equal(
      resolveAsarUnpackedPath('C:\\Program Files\\FLUXA\\resources\\app.asar'),
      'C:\\Program Files\\FLUXA\\resources\\app.asar.unpacked'
    );

    const args = buildSumatraPrintArgs({
      jobId: 'j1',
      documentToken: 'FLUXA_JOB_j1_F1',
      targetPrinterSystemName: 'Brother HL-L2350DW',
      readyPdfPath: 'C:\\temp\\FLUXA_JOB_j1_F1.pdf',
      localFilePath: 'C:\\temp\\raw.pdf',
      mimeType: 'application/pdf',
      copies: 3,
      requiresColor: false,
      duplex: true,
      duplexMode: 'shortEdge',
      paperSize: 'A4',
      orientation: 'LANDSCAPE',
      pageRange: '1-2, 4',
      tempDir: 'C:\\temp',
    });
    assert.deepEqual(args, [
      '-print-to',
      'Brother HL-L2350DW',
      '-print-settings',
      '3x,landscape,duplexshort,monochrome,fit,paper=A4,1-2,4',
      '-silent',
      '-exit-on-print',
      'C:\\temp\\FLUXA_JOB_j1_F1.pdf',
    ]);

    assert.equal(escapePsSingleQuote("Bob's Printer"), "Bob''s Printer");
    assert.equal(isValidPageRange('1-3, 5'), true);
    assert.equal(isValidPageRange('1-3; rm -rf'), false);
    assert.equal(validateBackendUrl('https://fluxa16.vercel.app///'), 'https://fluxa16.vercel.app');
    assert.equal(migrateLegacyBackendUrl('https://fluxa8.vercel.app'), 'https://fluxa16.vercel.app');
    assert.equal(migrateLegacyBackendUrl('https://fluxa8.vercel.app/'), 'https://fluxa16.vercel.app');
    assert.equal(migrateLegacyBackendUrl('https://custom.example.com'), 'https://custom.example.com');
    assert.equal(
      redactUrlForLog('https://fluxa16.vercel.app/api/files/download?fileId=1&signature=abc&key=k&token=t#frag'),
      'https://fluxa16.vercel.app/api/files/download'
    );
    assert.throws(() => validateBackendUrl('file:///etc/passwd'));

    const scrubbed = sanitizeLogMessage('GET https://x/f?token=abc&signature=xyz FLX-TOK-12345 Bearer secretJwt');
    assert.equal(scrubbed.includes('abc'), false);
    assert.equal(scrubbed.includes('xyz'), false);
    assert.equal(scrubbed.includes('FLX-TOK-12345'), false);
    assert.equal(scrubbed.includes('secretJwt'), false);

    const sanitized = sanitizePrinterUpdate({ id: 'hacked', macAddress: 'evil', name: 'Desk 2', enabled: false });
    assert.deepEqual(sanitized, { name: 'Desk 2', enabled: false });
  });
});
