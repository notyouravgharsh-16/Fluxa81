import { spawn } from 'child_process';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { isValidPageRange } from './security';

export interface WindowsPrintOptions {
  jobId: string;
  documentToken: string;
  targetPrinterSystemName: string;
  readyPdfPath: string;
  localFilePath: string;
  mimeType: string;
  copies: number;
  requiresColor: boolean;
  duplex: boolean;
  duplexMode?: 'simplex' | 'longEdge' | 'shortEdge';
  paperSize?: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE' | 'AUTO';
  pageRange?: string;
  tempDir: string;
}

export interface PrintHandoffResult {
  method: 'sumatra-pdf' | 'pdf-to-printer' | 'electron-silent';
  engineBinary?: string;
  details?: Record<string, unknown>;
}

/** Converts Electron `app.asar` paths into their unpacked sibling path for native executables. */
export function resolveAsarUnpackedPath(candidatePath: string): string {
  return candidatePath.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked');
}

export function findSumatraExecutable(searchBases: string[]): string | null {
  const candidates: string[] = [];
  for (const base of searchBases) {
    if (!base) continue;
    const unpacked = resolveAsarUnpackedPath(base);
    const parentOfDist =
      path.basename(unpacked) === 'dist-electron' ? path.dirname(unpacked) : null;
    const roots = parentOfDist ? [unpacked, parentOfDist] : [unpacked];
    for (const root of roots) {
      candidates.push(
        path.join(root, 'SumatraPDF-3.4.6-32.exe'),
        path.join(root, 'SumatraPDF.exe'),
        path.join(root, 'node_modules', 'pdf-to-printer', 'dist', 'SumatraPDF-3.4.6-32.exe'),
        path.join(root, 'node_modules', 'pdf-to-printer', 'dist', 'SumatraPDF.exe'),
        path.join(root, 'bin', 'SumatraPDF.exe'),
        path.join(root, 'app.asar.unpacked', 'node_modules', 'pdf-to-printer', 'dist', 'SumatraPDF-3.4.6-32.exe'),
        path.join(root, 'app.asar.unpacked', 'node_modules', 'pdf-to-printer', 'dist', 'SumatraPDF.exe')
      );
    }
  }
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

export function buildSumatraPrintArgs(options: WindowsPrintOptions): string[] {
  const settings: string[] = [];
  const copies = Math.max(1, Math.min(99, Math.floor(options.copies || 1)));
  settings.push(`${copies}x`);

  if (options.orientation === 'LANDSCAPE') settings.push('landscape');
  else if (options.orientation === 'PORTRAIT') settings.push('portrait');

  if (options.duplex) {
    settings.push(options.duplexMode === 'shortEdge' ? 'duplexshort' : 'duplexlong');
  } else {
    settings.push('simplex');
  }

  settings.push(options.requiresColor ? 'color' : 'monochrome');
  settings.push('fit');

  const paper = (options.paperSize || '').trim();
  if (paper) {
    settings.push(`paper=${paper}`);
  }

  if (options.pageRange && isValidPageRange(options.pageRange)) {
    settings.push(options.pageRange.replace(/\s+/g, ''));
  }

  return [
    '-print-to',
    options.targetPrinterSystemName,
    '-print-settings',
    settings.join(','),
    '-silent',
    '-exit-on-print',
    options.readyPdfPath,
  ];
}

function resolveElectronPageSize(paperSize?: string): 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5' {
  const upper = (paperSize || '').trim().toUpperCase();
  if (upper === 'LETTER' || upper === 'NA_LETTER') return 'Letter';
  if (upper === 'LEGAL') return 'Legal';
  if (upper === 'A3') return 'A3';
  if (upper === 'A5') return 'A5';
  return 'A4';
}

function parseElectronPageRanges(pageRange?: string): Array<{ from: number; to: number }> | undefined {
  if (!pageRange || !isValidPageRange(pageRange)) return undefined;
  const ranges: Array<{ from: number; to: number }> = [];
  for (const seg of pageRange.split(',')) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('-');
    const from = Math.max(0, Number(parts[0]) - 1);
    const to = parts.length === 2 ? Math.max(from, Number(parts[1]) - 1) : from;
    if (Number.isFinite(from) && Number.isFinite(to)) {
      ranges.push({ from, to });
    }
  }
  return ranges.length > 0 ? ranges : undefined;
}

export async function runSumatraBinary(
  sumatraPath: string,
  args: string[],
  timeoutMs = 60_000
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const child = spawn(sumatraPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      resolve({ ok: false, error: 'SumatraPDF silent print timed out.' });
    }, timeoutMs);

    // Always drain stdout so >64KB output cannot stall the child process.
    child.stdout?.on('data', () => { /* drained */ });
    child.stderr?.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: stderr.trim() || `SumatraPDF exited with code ${code}` });
    });
  });
}

async function tryPdfToPrinterModule(
  options: WindowsPrintOptions,
  appPath: string
): Promise<PrintHandoffResult | null> {
  if (process.platform !== 'win32') return null;

  let ptp: any;
  try {
    // Dynamic require so packaged apps without optional binary gracefully fall back
    ptp = require('pdf-to-printer');
  } catch (err: any) {
    console.warn('[print-engine] pdf-to-printer module unavailable:', err?.message || err);
    return null;
  }

  if (!ptp || typeof ptp.print !== 'function') return null;

  const side = options.duplex
    ? options.duplexMode === 'shortEdge'
      ? 'duplexshort'
      : 'duplexlong'
    : 'simplex';

  const printOptions: Record<string, unknown> = {
    printer: options.targetPrinterSystemName,
    copies: Math.max(1, Math.min(99, Math.floor(options.copies || 1))),
    monochrome: !options.requiresColor,
    side,
    scale: 'fit',
    silent: true,
  };

  if (options.orientation === 'LANDSCAPE') printOptions.orientation = 'landscape';
  else if (options.orientation === 'PORTRAIT') printOptions.orientation = 'portrait';

  if (options.paperSize) printOptions.paperSize = options.paperSize;
  if (options.pageRange && isValidPageRange(options.pageRange)) {
    printOptions.pages = options.pageRange.replace(/\s+/g, '');
  }

  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || '';
  const unpackedSumatra = findSumatraExecutable([appPath, resourcesPath]);
  if (unpackedSumatra) {
    printOptions.sumatraPdfPath = unpackedSumatra;
  }

  await Promise.race([
    ptp.print(options.readyPdfPath, printOptions),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('PDF_TO_PRINTER_TIMEOUT')), 60_000)
    ),
  ]);
  return {
    method: 'pdf-to-printer',
    engineBinary: unpackedSumatra || 'pdf-to-printer',
    details: { side, copies: printOptions.copies, paperSize: printOptions.paperSize },
  };
}

/**
 * Executes silent Windows printing using:
 * 1. Bundled SumatraPDF executable (with app.asar.unpacked resolution)
 * 2. `pdf-to-printer` module (SumatraPDF engine)
 * 3. Locked-down Electron BrowserWindow silent print fallback (for images/PDFs when SumatraPDF is absent)
 *
 * NOTE: A resolved return value ONLY means the print command was accepted for spooling,
 * NOT that physical paper completed printing. Spooler monitoring must confirm completion.
 */
export async function executeWindowsSilentPrint(
  options: WindowsPrintOptions,
  appPath: string,
  onLog?: (msg: string, type: string, details?: Record<string, unknown>) => void
): Promise<PrintHandoffResult> {
  const log = (msg: string, type: string, details?: Record<string, unknown>) => onLog?.(msg, type, details);

  if (options.pageRange && !isValidPageRange(options.pageRange)) {
    throw new Error(`INVALID_PAGE_RANGE: Unsupported page range "${options.pageRange}"`);
  }

  if (!fs.existsSync(options.readyPdfPath)) {
    throw new Error(`READY_PDF_MISSING: ${options.readyPdfPath}`);
  }

  // Copy/rename input file to include documentToken so Windows Spooler DocumentName correlates reliably
  const tokenPdfPath = path.join(options.tempDir, `${options.documentToken}.pdf`);
  if (path.resolve(options.readyPdfPath) !== path.resolve(tokenPdfPath)) {
    await fsPromises.mkdir(options.tempDir, { recursive: true });
    await fsPromises.copyFile(options.readyPdfPath, tokenPdfPath);
  }
  const effectiveOptions: WindowsPrintOptions = { ...options, readyPdfPath: tokenPdfPath };

  if (process.platform === 'win32') {
    // 1. Direct bundled SumatraPDF executable
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || '';
    const sumatraPath = findSumatraExecutable([appPath, resourcesPath, __dirname]);
    if (sumatraPath) {
      const args = buildSumatraPrintArgs(effectiveOptions);
      log('[TRACE_CLIENT_PRINT] ATTEMPT_SUMATRA_SILENT_PRINT', 'info', {
        jobId: options.jobId,
        printer: options.targetPrinterSystemName,
        engineBinary: sumatraPath,
      });
      const res = await runSumatraBinary(sumatraPath, args);
      if (res.ok) {
        log('[TRACE_CLIENT_PRINT] SUMATRA_SUBMISSION_ACCEPTED', 'success', {
          jobId: options.jobId,
          printer: options.targetPrinterSystemName,
        });
        return {
          method: 'sumatra-pdf',
          engineBinary: sumatraPath,
          details: { documentToken: options.documentToken },
        };
      }
      log('[TRACE_CLIENT_PRINT] SUMATRA_PRINT_FAILED_FALLBACK', 'warn', {
        jobId: options.jobId,
        error: res.error,
      });
    }

    // 2. pdf-to-printer package
    try {
      const ptpResult = await tryPdfToPrinterModule(effectiveOptions, appPath);
      if (ptpResult) {
        log('[TRACE_CLIENT_PRINT] PDF_TO_PRINTER_SUBMISSION_ACCEPTED', 'success', {
          jobId: options.jobId,
          printer: options.targetPrinterSystemName,
        });
        return ptpResult;
      }
    } catch (err: any) {
      log('[TRACE_CLIENT_PRINT] PDF_TO_PRINTER_FAILED_FALLBACK', 'warn', {
        jobId: options.jobId,
        error: err?.message || String(err),
      });
    }
  }

  // 3. Locked-down Electron silent print fallback (never webSecurity: false!)
  log('[TRACE_CLIENT_PRINT] ATTEMPT_ELECTRON_SILENT_FALLBACK', 'info', {
    jobId: options.jobId,
    printer: options.targetPrinterSystemName,
    mimeType: options.mimeType,
  });

  const htmlPath = path.join(options.tempDir, `${options.documentToken}-render.html`);
  let htmlContent: string;
  if (options.mimeType.startsWith('image/') && fs.existsSync(options.localFilePath)) {
    const imgBuf = await fsPromises.readFile(options.localFilePath);
    const effectiveMime = options.mimeType === 'image/jpg' ? 'image/jpeg' : options.mimeType;
    htmlContent = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${options.documentToken}</title>
<style>
  @page { size: auto; margin: 0; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #fff; }
  .wrap { width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; }
  img { max-width: 100%; max-height: 100%; object-fit: contain; }
</style>
</head>
<body><div class="wrap"><img id="print-img" src="data:${effectiveMime};base64,${imgBuf.toString('base64')}" /></div></body>
</html>`;
  } else {
    const pdfBuf = await fsPromises.readFile(effectiveOptions.readyPdfPath);
    htmlContent = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${options.documentToken}</title>
<style>
  @page { size: auto; margin: 0; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #fff; }
  embed { width: 100vw; height: 100vh; border: none; }
</style>
</head>
<body><embed width="100%" height="100%" src="data:application/pdf;base64,${pdfBuf.toString('base64')}" type="application/pdf"></body>
</html>`;
  }

  await fsPromises.writeFile(htmlPath, htmlContent, 'utf8');

  const { BrowserWindow } = require('electron') as typeof import('electron');
  let printWin: InstanceType<typeof BrowserWindow> | null = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DOCUMENT_RENDER_TIMEOUT')), 25_000);
      printWin!.webContents.once('did-finish-load', async () => {
        clearTimeout(timer);
        try {
          await printWin!.webContents.executeJavaScript(`
            new Promise((res, rej) => {
              const img = document.getElementById('print-img');
              if (!img) return res();
              if (img.complete) {
                return img.naturalWidth > 0 ? res() : rej(new Error('IMAGE_RENDER_FAILED'));
              }
              img.onload = () => res();
              img.onerror = () => rej(new Error('IMAGE_RENDER_FAILED'));
            })
          `);
          setTimeout(resolve, 600);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('IMAGE_RENDER_FAILED'));
        }
      });
      printWin!.webContents.once('did-fail-load', (_e, code, desc) => {
        clearTimeout(timer);
        reject(new Error(`DOCUMENT_LOAD_FAILED: ${desc} (${code})`));
      });
      void printWin!.loadFile(htmlPath);
    });

    const pageRanges = parseElectronPageRanges(options.pageRange);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('PRINT_SUBMISSION_TIMEOUT')), 20_000);
      printWin!.webContents.print(
        {
          silent: true,
          deviceName: options.targetPrinterSystemName,
          copies: Math.max(1, Math.min(99, Math.floor(options.copies || 1))),
          color: options.requiresColor,
          duplexMode: options.duplex
            ? options.duplexMode === 'shortEdge'
              ? 'shortEdge'
              : 'longEdge'
            : 'simplex',
          landscape: options.orientation === 'LANDSCAPE',
          pageSize: resolveElectronPageSize(options.paperSize),
          ...(pageRanges ? { pageRanges } : {}),
        },
        (success, failureReason) => {
          clearTimeout(timer);
          if (success) resolve();
          else reject(new Error(failureReason || 'Electron silent print failed'));
        }
      );
    });

    return {
      method: 'electron-silent',
      details: { documentToken: options.documentToken },
    };
  } finally {
    if (printWin) {
      try { printWin.close(); } catch { /* ignore */ }
      printWin = null;
    }
    await fsPromises.unlink(htmlPath).catch(() => {});
  }
}
