import { app, BrowserWindow, ipcMain } from 'electron';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';

import Store from 'electron-store';
import { autoUpdater } from 'electron-updater';
import * as myCrypto from 'crypto';
import { spawn } from 'child_process';
import { normalizeDocument } from './normalization';
import { monitorPrintJob, getWindowsPrintJobs } from './spooler';



interface Printer {
  id: string;
  name: string;
  status: string;
  priority: number;
  supportsColor: boolean;
  supportedSizes: string[];
  speedMsPerPage: number;
  enabled: boolean;
  health: number;
  macAddress?: string;
  ipAddress?: string;
  connectionType?: string;
}

interface Job {
  id: string;
  title: string;
  status: string;
  timestamp: string;
  overridePrinterId?: string;
  requiresColor?: boolean;
  paperSize: string;
  printerId?: string;
  revenue?: number;
  pages?: number;
  mimeType?: string;
  documentUrl?: string;
  copies?: number;
  duplex?: boolean;
  expectedSize?: number;
  checksumSha256?: string;
}

interface LogEntry {
  id: string;
  time: string;
  message: string;
  type: string;
  component?: string;
  status?: string;
  details?: any;
}

interface Analytics {
  totalPrints: number;
  revenue: number;
  color: number;
  bw: number;
  pages: number;
  totalTime: number;
}

type ConnectorStore = {
  printers: Printer[];
  jobs: Job[];
  analytics: Analytics;
  logs: LogEntry[];
  workspaceToken: string;
  organizationName: string;
  organizationId: string;
  connectorId: string;
  connectorStatus: string;
  lastSync: string;
  backendUrl: string;
};

// electron-store 11 exposes the persisted object through `store`; its public
// TypeScript contract no longer includes the inherited Conf get/set methods.
// Keep all access behind typed helpers so configuration remains validated at
// compile time and changes are persisted through electron-store itself.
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
    connectorId: myCrypto.randomUUID(),
    connectorStatus: 'STARTING',
    lastSync: '',
    backendUrl: process.env.FLUXA_API_URL || 'https://fluxa8.vercel.app'
  }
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

function redact(obj: any): any {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  const redacted: any = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.includes('token') || lowerKey.includes('key') || lowerKey.includes('secret') || lowerKey.includes('password')) {
      redacted[key] = '[REDACTED]';
    } else if (typeof value === 'string' && (value.includes('?token=') || value.includes('X-Amz-Signature='))) {
      redacted[key] = '[REDACTED_URL]';
    } else if (typeof value === 'object') {
      redacted[key] = redact(value);
    } else {
      redacted[key] = value;
    }
  }
  return redacted;
}

function addLog(msg: string, type = 'info', component = 'System', status = 'OK', details: any = {}) {
  // Sanitize message to prevent exposing tokens
  const cleanMsg = msg.replace(/FLX-TOK-[A-Z0-9-]+/g, '[REDACTED_TOKEN]');
  const redactedDetails = redact(details);
  const logs = getStoreValue('logs') as LogEntry[];
  logs.push({ id: myCrypto.randomUUID(), time: new Date().toISOString(), message: cleanMsg, type, component, status, details: redactedDetails });
  
  // Keep last 500 logs
  const trimmedLogs = logs.slice(-500);
  setStoreValue('logs', trimmedLogs);
}

function updateCloudStatus(jobId: string, status: string, notes?: string) {
  const token = getStoreValue('workspaceToken') as string;
  const backendUrl = getStoreValue('backendUrl') as string;
  const connectorId = getStoreValue('connectorId') as string;
  
  if (token && connectorId) {
    fetch(`${backendUrl}/api/v1/connector/jobs/${jobId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': token },
      body: JSON.stringify({ 
        status, 
        connectorId,
        notes: notes || `Status update: ${status}` 
      })
    }).catch(e => console.error("Cloud status update failed:", e));
  }
}

function handleSpoolerUpdate(jobId: string, status: string, details?: any) {
  const jobs = getStoreValue('jobs') as Job[];
  const job = jobs.find(j => j.id === jobId);
  if (!job) return;

  const analytics = getStoreValue('analytics') as any;

  if (status === 'PRINTING') {
     addLog(`[TRACE_CLIENT_PRINT] SPOOLER_JOB_ACTIVE`, 'info', 'SpoolerMonitor', 'OK', { jobId, ...details });
     if (job.status !== 'Printing') {
       job.status = 'Printing';
       setStoreValue('jobs', jobs);
     }
  } else if (status === 'COMPLETED') {
     addLog(`[TRACE_CLIENT_PRINT] SPOOLER_JOB_COMPLETED`, 'success', 'SpoolerMonitor', 'Success', { jobId, ...details });
     job.status = 'Completed';
     analytics.totalPrints++;
     analytics.revenue += job.revenue || 0;
     analytics.pages += job.pages || 1;
     if (job.requiresColor) analytics.color++; else analytics.bw++;
     setStoreValue('analytics', analytics);
     setStoreValue('jobs', jobs);
     updateCloudStatus(jobId, 'COMPLETED', 'Job completed successfully via Windows Spooler.');
  } else if (status === 'FAILED') {
     addLog(`[TRACE_CLIENT_PRINT] SPOOLER_JOB_FAILED`, 'error', 'SpoolerMonitor', 'Failed', { jobId, ...details });
     job.status = 'Failed';
     setStoreValue('jobs', jobs);
     updateCloudStatus(jobId, 'FAILED', details?.message || details?.errorCode || 'Job failed in Windows Spooler.');
  } else if (status === 'TIMEOUT') {
     addLog(`[TRACE_CLIENT_PRINT] PRINT_TIMEOUT`, 'warning', 'SpoolerMonitor', 'Timeout', { jobId, ...details });
     job.status = 'Failed';
     setStoreValue('jobs', jobs);
     updateCloudStatus(jobId, 'FAILED', 'Print job timed out in spooler.');
  }
  
  if (mainWindow) {
    syncRendererState();
  }
}

async function reconcileJobs() {
  addLog('Reconciling active jobs...', 'info', 'Recovery');
  const jobs = getStoreValue('jobs') as Job[];
  const printers = getStoreValue('printers') as Printer[];

  for (const job of jobs) {
    if (job.status === 'Printing') {
      addLog(`Reconciling job ${job.id}...`, 'info', 'Recovery');
      const targetPrinter = printers.find(p => p.id === job.printerId || p.id === job.overridePrinterId);
      
      if (!targetPrinter) {
        addLog(`Printer not found for job ${job.id} during recovery.`, 'error', 'Recovery');
        continue;
      }

      const activeJobs = await getWindowsPrintJobs(targetPrinter.name);
      const myJob = activeJobs.find(j => j.documentName.includes(`FLUXA_JOB_${job.id}`));

      if (myJob) {
        addLog(`Job ${job.id} found in spooler. Resuming monitor.`, 'info', 'Recovery');
        monitorPrintJob(job.id, targetPrinter.name, (status, details) => {
          handleSpoolerUpdate(job.id, status, details);
        });
      } else {
        addLog(`Job ${job.id} not found in spooler during recovery. Marking as failed (Unknown State).`, 'warning', 'Recovery');
        job.status = 'Failed';
        setStoreValue('jobs', jobs);
        updateCloudStatus(job.id, 'FAILED', 'Status unknown after connector restart.');
      }
    }
  }
}
function getWorkspaceConfigObj() {
  const token = getStoreValue('workspaceToken') as string;
  const printers = getStoreValue('printers') as Printer[] || [];
  return {
    token,
    organizationName: getStoreValue('organizationName') as string,
    organizationId: getStoreValue('organizationId') as string,
    lastSync: getStoreValue('lastSync') as string,
    backendUrl: getStoreValue('backendUrl') as string,
    printerCount: printers.length,
    isPaired: !!token,
    connectorStatus: getStoreValue('connectorStatus') as string
  };
}

function syncRendererState() {
  if (!mainWindow) return;
  mainWindow.webContents.send('sync-state', {
    printers: getPrinters(),
    jobs: getJobs(),
    analytics: getAnalytics(),
    logs: getLogs().slice(-100),
    workspaceConfig: getWorkspaceConfigObj()
  });
}

async function triggerAutomaticDeviceScan(token: string, backendUrl: string, win: BrowserWindow) {
  addLog('Initializing Automatic Device Scan via Windows API...', 'info', 'Scanner', 'In Progress');
  
  let systemPrinters: any[] = [];
  try {
    systemPrinters = await win.webContents.getPrintersAsync();
  } catch (err: any) {
    addLog(`Failed to query system printers: ${err.message}`, 'error', 'Scanner', 'Failed');
    return;
  }

  let uploadedCount = 0;
  for (const p of systemPrinters) {
    addLog(`Discovered physical device: ${p.name}`, 'info', 'Scanner', 'OK');
    
    try {
      const response = await fetch(`${backendUrl}/api/v1/connector/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': token },
        body: JSON.stringify({ name: p.name, macAddress: p.name, ipAddress: 'local', brand: 'System', model: p.name })
      });
      if (response.ok) {
        const result = await response.json() as any;
        addLog(`Successfully paired printer ${p.name} with FLUXA Cloud.`, 'success', 'Provisioning', 'Success');
        
        const printers = getPrinters();
        const existing = printers.find(existing => existing.name === p.name);
        if (!existing) {
          printers.push({
            id: result.printer?.id || myCrypto.randomUUID(),
            name: p.name,
            status: p.status === 0 ? 'ONLINE' : 'OFFLINE',
            priority: 5,
            supportsColor: true,
            supportedSizes: ['A4', 'Letter'],
            speedMsPerPage: 1500,
            enabled: true,
            health: 100,
            macAddress: p.name,
            ipAddress: 'local',
            connectionType: p.isDefault ? 'DEFAULT' : 'USB'
          });
          setStoreValue('printers', printers);
        }
        uploadedCount++;
      } else {
        const errData = await response.json() as any;
        addLog(`Register failed for ${p.name}: ${errData.error || 'Server error'}`, 'warn', 'Provisioning', 'Failed');
      }
    } catch (err: any) {
      addLog(`Failed to pair ${p.name} on cloud: ${err.message}`, 'error', 'Provisioning', 'Failed');
    }
  }

  setStoreValue('lastSync', new Date().toISOString());
  addLog(`Automatic Device Scan completed. ${uploadedCount} printers synchronized.`, 'success', 'Scanner', 'Completed');
  syncRendererState();
}

async function verifyBinarySignature(filePath: string, mimeType: string): Promise<{ success: boolean; reason?: string }> {
  try {
    const handle = await fsPromises.open(filePath, 'r');
    const buffer = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buffer, 0, 8, 0);
    await handle.close();

    if (bytesRead < 4) return { success: false, reason: 'FILE_TOO_SMALL' };

    // PDF: %PDF-
    if (mimeType === 'application/pdf' || filePath.endsWith('.pdf')) {
      const isPdf = buffer.toString('utf8', 0, 4) === '%PDF';
      return isPdf ? { success: true } : { success: false, reason: 'INVALID_PDF_SIGNATURE' };
    }

    // PNG: \x89PNG
    if (mimeType === 'image/png' || filePath.endsWith('.png')) {
      const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
      return isPng ? { success: true } : { success: false, reason: 'INVALID_PNG_SIGNATURE' };
    }

    // JPEG: \xFF\xD8\xFF
    if (mimeType === 'image/jpeg' || filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) {
      const isJpeg = buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
      return isJpeg ? { success: true } : { success: false, reason: 'INVALID_JPEG_SIGNATURE' };
    }

    // WEBP: RIFF....WEBP
    if (mimeType === 'image/webp' || filePath.endsWith('.webp')) {
      const isWebp = buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
      return isWebp ? { success: true } : { success: false, reason: 'INVALID_WEBP_SIGNATURE' };
    }

    return { success: true }; // Fallback for unknown but non-empty files
  } catch (err: any) {
    return { success: false, reason: `READ_ERROR: ${err.message}` };
  }
}

async function downloadFile(url: string, destPath: string, jobId: string, expectedSize?: number, checksumSha256?: string): Promise<{ success: boolean; error?: string; httpStatus?: number; contentType?: string; size?: number }> {
  const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100MB Limit
  const spoolDir = path.dirname(destPath);
  
  if (!fs.existsSync(spoolDir)) {
    await fsPromises.mkdir(spoolDir, { recursive: true });
  }

  // Handle relative URLs returned from backend
  let downloadUrl = url;
  if (downloadUrl.startsWith('/')) {
    const backendUrl = (getStoreValue('backendUrl') as string) || 'https://fluxa8.vercel.app';
    downloadUrl = `${backendUrl.replace(/\/$/, '')}${downloadUrl}`;
  }

  // Disk space protection (Node 18.15.0+)
  try {
    const stats = await fsPromises.statfs(spoolDir);
    const freeSpace = stats.bavail * stats.bsize;
    if (freeSpace < MAX_FILE_SIZE * 2) { // Maintain safety margin
      addLog(`[TRACE_CLIENT_DOWNLOAD] DOWNLOAD_REJECTED: Insufficient disk space`, 'error', 'Downloader', 'Rejected', { jobId, freeSpace });
      return { success: false, error: 'INSUFFICIENT_DISK_SPACE' };
    }
  } catch (err) {
    // Statfs might fail on some platforms/mounts, proceed but log warning
    addLog(`[TRACE_CLIENT_DOWNLOAD] DISK_SPACE_CHECK_WARNING`, 'warning', 'Downloader', 'OK', { jobId, error: (err as any).message });
  }

  const tempPath = `${destPath}.tmp`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000); // 60s timeout
  
  try {
    addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_STARTED`, 'info', 'Downloader', 'In Progress', { jobId, url: downloadUrl.substring(0, 50) + '...' });
    
    const token = getStoreValue('workspaceToken') as string;
    const headers: Record<string, string> = {};
    if (token) {
      headers['x-api-key'] = token;
    }

    const response = await fetch(downloadUrl, { headers, signal: controller.signal });
    clearTimeout(timeoutId);
    
    const httpStatus = response.status;
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentLength = parseInt(response.headers.get('content-length') || '0', 10);

    if (contentLength > MAX_FILE_SIZE) {
      addLog(`[TRACE_CLIENT_DOWNLOAD] DOWNLOAD_REJECTED: File too large`, 'error', 'Downloader', 'Rejected', { jobId, contentLength });
      return { success: false, error: 'FILE_TOO_LARGE' };
    }

    const responseMimeType = contentType.split(';', 1)[0].trim().toLowerCase();
    const allowedTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!allowedTypes.includes(responseMimeType) && !responseMimeType.includes('octet-stream')) {
        addLog(`[TRACE_CLIENT_DOWNLOAD] DOWNLOAD_REJECTED: Invalid content type`, 'warning', 'Downloader', 'Rejected', { jobId, contentType });
    }

    addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_HTTP_RESPONSE`, 'info', 'Downloader', 'OK', { jobId, httpStatus, contentType, contentLength });

    if (!response.ok) {
      return { success: false, error: 'DOCUMENT_DOWNLOAD_HTTP_ERROR', httpStatus };
    }

    if (!response.body) {
      return { success: false, error: 'DOCUMENT_DOWNLOAD_EMPTY', httpStatus };
    }

    let downloadedSize = 0;
    const fileStream = fs.createWriteStream(tempPath);
    
    // Stream response chunks directly to disk
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), async function* (source) {
      for await (const chunk of source) {
        downloadedSize += chunk.length;
        if (downloadedSize > MAX_FILE_SIZE) {
          controller.abort();
          throw new Error('FILE_SIZE_EXCEEDED');
        }
        yield chunk;
      }
    }, fileStream);
    
    const stats = await fsPromises.stat(tempPath);
    if (stats.size === 0) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return { success: false, error: 'DOCUMENT_DOWNLOAD_EMPTY', httpStatus };
    }
    if (expectedSize !== undefined && stats.size !== expectedSize) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return { success: false, error: 'DOCUMENT_SIZE_MISMATCH', httpStatus };
    }
    if (checksumSha256) {
      const actualChecksum = myCrypto.createHash('sha256').update(await fsPromises.readFile(tempPath)).digest('hex');
      if (actualChecksum !== checksumSha256) {
        await fsPromises.unlink(tempPath).catch(() => {});
        return { success: false, error: 'DOCUMENT_CHECKSUM_MISMATCH', httpStatus };
      }
    }

    // Finalize file
    if (fs.existsSync(destPath)) await fsPromises.unlink(destPath);
    await fsPromises.rename(tempPath, destPath);

    addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_COMPLETED`, 'success', 'Downloader', 'Success', { jobId, actualSize: stats.size });
    return { success: true, size: stats.size, contentType, httpStatus };
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (fs.existsSync(tempPath)) await fsPromises.unlink(tempPath).catch(() => {});
    const errorType = err.message === 'FILE_SIZE_EXCEEDED' ? 'FILE_SIZE_EXCEEDED' : 
                      err.name === 'AbortError' ? 'DOCUMENT_DOWNLOAD_TIMEOUT' : 'DOCUMENT_DOWNLOAD_NETWORK_ERROR';
    
    addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_FAILED`, 'error', 'Downloader', 'Failed', { jobId, error: err.message, errorType });
    return { success: false, error: errorType };
  }
}

interface PrintExecutionOptions {
  jobId: string;
  targetPrinterName: string;
  readyPdfPath: string;
  localFilePath: string;
  mimeType: string;
  copies: number;
  requiresColor: boolean;
  duplex: boolean;
}

async function executePrintHandoff(options: PrintExecutionOptions): Promise<{ method: string; details?: any }> {
  const { jobId, targetPrinterName, readyPdfPath, localFilePath, mimeType, copies, requiresColor, duplex } = options;

  // Track 1: On Windows, for native PDF documents, attempt PowerShell PrintTo verb first
  if (process.platform === 'win32') {
    addLog(`[TRACE_CLIENT_PRINT] ATTEMPT_WINDOWS_DIRECT_PRINT`, 'info', 'PrintSpooler', 'In Progress', { jobId, printer: targetPrinterName, pdfPath: readyPdfPath });
    try {
      const safePdfPath = readyPdfPath.replace(/"/g, '`"');
      const safePrinter = targetPrinterName.replace(/"/g, '`"');
      
      const psCommand = `Start-Process -FilePath "${safePdfPath}" -Verb PrintTo -ArgumentList "${safePrinter}" -WindowStyle Hidden -PassThru | Wait-Process -Timeout 15`;
      
      const directPrintSuccess = await new Promise<boolean>((resolve) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCommand]);
        let errOut = '';
        child.stderr?.on('data', (d) => { errOut += d.toString(); });
        
        const timer = setTimeout(() => {
          try { child.kill(); } catch (_) {}
          resolve(false);
        }, 18000);

        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) {
            resolve(true);
          } else {
            addLog(`[TRACE_CLIENT_PRINT] WINDOWS_DIRECT_PRINT_NONZERO`, 'warning', 'PrintSpooler', 'Warning', { code, error: errOut });
            resolve(false);
          }
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve(false);
        });
      });

      if (directPrintSuccess) {
        addLog(`[TRACE_CLIENT_PRINT] WINDOWS_DIRECT_PRINT_ACCEPTED`, 'success', 'PrintSpooler', 'Success', { jobId, printer: targetPrinterName });
        return { method: 'windows-direct' };
      }
    } catch (e: any) {
      addLog(`[TRACE_CLIENT_PRINT] WINDOWS_DIRECT_PRINT_EXCEPTION`, 'warning', 'PrintSpooler', 'Fallback', { error: e.message });
    }
  }

  // Track 2: High-Fidelity Electron Rendered HTML Print
  addLog(`[TRACE_CLIENT_PRINT] ATTEMPT_ELECTRON_RENDERED_PRINT`, 'info', 'PrintSpooler', 'In Progress', { jobId, printer: targetPrinterName, mimeType });
  
  let printHtmlContent = '';
  
  if (mimeType.startsWith('image/') && fs.existsSync(localFilePath)) {
    const imgBuffer = await fsPromises.readFile(localFilePath);
    const imgBase64 = imgBuffer.toString('base64');
    const effectiveMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    
    printHtmlContent = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>FLUXA_JOB_${jobId}</title>
<style>
  @page {
    size: auto;
    margin: 0;
  }
  *, *::before, *::after {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .print-page {
    width: 100vw;
    height: 100vh;
    page-break-after: always;
    page-break-inside: avoid;
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .print-page img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
</style>
</head>
<body>
  <div class="print-page">
    <img id="print-img" src="data:${effectiveMime};base64,${imgBase64}" />
  </div>
</body>
</html>`;
  } else {
    // For PDF files when rendered in Electron:
    const pdfBuffer = await fsPromises.readFile(readyPdfPath);
    const pdfBase64 = pdfBuffer.toString('base64');
    
    printHtmlContent = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>FLUXA_JOB_${jobId}</title>
<style>
  @page {
    size: auto;
    margin: 0;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  embed, object, iframe {
    width: 100vw;
    height: 100vh;
    border: none;
  }
</style>
</head>
<body>
  <embed width="100%" height="100%" src="data:application/pdf;base64,${pdfBase64}" type="application/pdf">
</body>
</html>`;
  }

  const spoolDir = path.dirname(readyPdfPath);
  const renderHtmlPath = path.join(spoolDir, `FLUXA_JOB_${jobId}-render.html`);
  await fsPromises.writeFile(renderHtmlPath, printHtmlContent, 'utf-8');

  let printWin: BrowserWindow | null = new BrowserWindow({
    show: false,
    webPreferences: {
      webSecurity: false,
      allowRunningInsecureContent: true
    }
  });

  try {
    const readyPromise = new Promise<void>((resolve, reject) => {
      const loadTimeout = setTimeout(() => {
        reject(new Error('DOCUMENT_RENDER_TIMEOUT'));
      }, 25000);

      printWin!.webContents.once('did-finish-load', async () => {
        clearTimeout(loadTimeout);
        try {
          // Wait for any embedded image to fully decode before printing
          await printWin!.webContents.executeJavaScript(`
            new Promise((res) => {
              const img = document.getElementById('print-img');
              if (!img) return res();
              if (img.complete && img.naturalWidth > 0) return res();
              img.onload = () => res();
              img.onerror = () => res();
            })
          `).catch(() => {});
        } catch (_) {}
        setTimeout(resolve, 800); // 800ms buffer for raster layout
      });

      printWin!.webContents.on('did-fail-load', (e, code, desc) => {
        clearTimeout(loadTimeout);
        reject(new Error(`DOCUMENT_LOAD_FAILED: ${desc} (${code})`));
      });
    });

    await printWin.loadFile(renderHtmlPath);
    await readyPromise;

    addLog(`[TRACE_CLIENT_PRINT] RENDER_READY: Submitting to webContents.print`, 'info', 'PrintSpooler', 'OK', { jobId, printer: targetPrinterName });

    await new Promise<void>((resolve, reject) => {
      const submissionTimeout = setTimeout(() => {
        reject(new Error('PRINT_SUBMISSION_TIMEOUT'));
      }, 20000);

      printWin!.webContents.print({
        silent: true,
        deviceName: targetPrinterName,
        copies: copies || 1,
        color: requiresColor,
        duplexMode: duplex ? 'longEdge' : 'simplex'
      }, (success, failureReason) => {
        clearTimeout(submissionTimeout);
        if (success) {
          addLog(`[TRACE_CLIENT_PRINT] PRINT_SUBMISSION_ACCEPTED`, 'success', 'PrintSpooler', 'Success', { jobId, windowsPrinterName: targetPrinterName });
          resolve();
        } else {
          addLog(`[TRACE_CLIENT_PRINT] PRINT_SUBMISSION_FAILED`, 'error', 'PrintSpooler', 'Failed', { jobId, reason: failureReason });
          reject(new Error(failureReason || 'Print submission failed'));
        }
      });
    });

    return { method: 'electron-html' };
  } finally {
    if (printWin) {
      try { printWin.close(); } catch (_) {}
      printWin = null;
    }
    // Clean up temporary render HTML
    await fsPromises.unlink(renderHtmlPath).catch(() => {});
  }
}

async function submitLocalJob(job: any) {
  const jobs = getStoreValue('jobs') as Job[];
  const printers = getStoreValue('printers') as Printer[];
  const analytics = getStoreValue('analytics') as any;

  job.id = job.id || myCrypto.randomUUID();
  job.status = job.status || 'Queued';
  job.timestamp = new Date().toISOString();
  
  // Add immediately to prevent duplicate fetches
  const existingIndex = jobs.findIndex(j => j.id === job.id);
  if (existingIndex >= 0) return; // already in queue!
  jobs.push(job);
  setStoreValue('jobs', jobs);
  
  if (mainWindow) {
    syncRendererState();
  }

  let targetPrinter: Printer | null = null;
  const currentPrinters = getPrinters();
  
  if (job.overridePrinterId) {
    targetPrinter = currentPrinters.find(p => 
      p.id === job.overridePrinterId || 
      p.macAddress === job.overridePrinterId ||
      p.name === job.overridePrinterId ||
      (job.printer && (p.id === job.printer.id || p.macAddress === job.printer.macAddress || p.name === job.printer.name))
    ) || null;
  } else {
    const matchingPrinters = currentPrinters
      .filter(p => p.enabled && (job.requiresColor ? p.supportsColor : true) && p.supportedSizes.includes(job.paperSize))
      .sort((a, b) => b.priority - a.priority);
    targetPrinter = matchingPrinters.find(p => p.status === 'ONLINE') || matchingPrinters[0] || null;
  }

  if (targetPrinter) {
    job.printerId = targetPrinter.id;
    
    // Hardening: If cloud already says PRINTING or PRINT_SUBMITTED, don't re-submit
    // unless it's in the spooler and we're just resuming monitoring.
    const isAlreadyInFlight = ['PRINTING', 'PRINT_SUBMITTED'].includes(job.status);
    
    job.status = isAlreadyInFlight ? 'Printing' : 'Claiming';
    setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
    syncRendererState();

    try {
      // Step 0: Atomic Claim on Cloud
      const token = getStoreValue('workspaceToken') as string;
      const backendUrl = (getStoreValue('backendUrl') as string) || 'https://fluxa8.vercel.app';
      const connectorId = getStoreValue('connectorId') as string;

      if (!isAlreadyInFlight) {
        addLog(`[TRACE_CLIENT_PRINT] ATTEMPT_CLAIM: Atomic claim for job ${job.id}`, 'info', 'Cloud', 'In Progress');
        const claimBody: any = { connectorId };
        if (targetPrinter?.id) claimBody.printerId = targetPrinter.id;
        const claimResponse = await fetch(`${backendUrl}/api/v1/connector/jobs/${job.id}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': token },
          body: JSON.stringify(claimBody)
        });

        if (!claimResponse.ok) {
          if (claimResponse.status === 409) {
            addLog(`[TRACE_CLIENT_PRINT] CLAIM_REJECTED: Job ${job.id} already claimed by another connector.`, 'warning', 'Cloud', 'Conflict');
            setStoreValue('jobs', getJobs().filter(j => j.id !== job.id));
            return;
          }
          if (claimResponse.status === 422) {
            addLog(`[TRACE_CLIENT_PRINT] CLAIM_WAITING: No online printer ready on connector ${connectorId}. Job ${job.id} placed in waiting state.`, 'warning', 'Cloud', 'Waiting');
            job.status = 'Waiting for Printer';
            setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
            syncRendererState();
            return;
          }
          throw new Error(`Cloud claim failed: ${claimResponse.statusText}`);
        }
        addLog(`[TRACE_CLIENT_PRINT] CLAIM_ACCEPTED: Lease acquired for job ${job.id}`, 'success', 'Cloud', 'OK');
      }

      // Check spooler again before download/submission
      const activeJobs = await getWindowsPrintJobs(targetPrinter.name);
      if (activeJobs.some(j => j.documentName.includes(`FLUXA_JOB_${job.id}`))) {
        addLog(`[TRACE_CLIENT_PRINT] SPOOLER_CHECK: Job ${job.id} found in queue. Resuming monitor.`, 'info', 'PrintSpooler', 'OK');
        job.status = 'Printing';
        setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
        updateCloudStatus(job.id, 'PRINTING', 'Resumed monitoring existing spooler job.');
        await monitorPrintJob(job.id, targetPrinter.name, (status, details) => {
           handleSpoolerUpdate(job.id, status, details);
        });
        return;
      }

      if (isAlreadyInFlight) {
        addLog(`[TRACE_CLIENT_PRINT] RECOVERY_ABORTED: Job ${job.id} is marked as ${job.status} on cloud but not found in local spooler. Potential duplicate print prevented.`, 'warning', 'Recovery', 'Rejected');
        return;
      }

      job.status = 'Downloading';
      setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
      syncRendererState();
      
      if (!job.documentUrl) {
        addLog(`[TRACE_CLIENT_PRINT] DOCUMENT_URL_MISSING`, 'error', 'PrintSpooler', 'Failed', { jobId: job.id });
        throw new Error('DOCUMENT_URL_MISSING');
      }

      const spoolDir = path.join(app.getPath('userData'), 'spool');
      const safeJobId = job.id.replace(/[^a-zA-Z0-9-]/g, '');
      const fileExtension = job.mimeType === 'image/png' ? 'png'
        : job.mimeType === 'image/jpeg' || job.mimeType === 'image/jpg' ? 'jpg'
        : job.mimeType === 'image/webp' ? 'webp'
        : 'pdf';
      const localFilePath = path.join(spoolDir, `${safeJobId}.${fileExtension}`);

      // Phase 4: Real HTTP Download
      const dlResult = await downloadFile(job.documentUrl, localFilePath, job.id, job.expectedSize, job.checksumSha256);
      if (!dlResult.success) {
        throw new Error(dlResult.error || 'DOCUMENT_DOWNLOAD_FAILED');
      }

      // Phase 4: Binary Verification
      addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_FILE_VALIDATION_STARTED`, 'info', 'Downloader', 'In Progress', { jobId: job.id });
      const verifyResult = await verifyBinarySignature(localFilePath, job.mimeType || 'application/pdf');
      if (!verifyResult.success) {
        addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_FILE_VALIDATION_FAILED`, 'error', 'Downloader', 'Failed', { jobId: job.id, reason: verifyResult.reason });
        throw new Error('DOCUMENT_VALIDATION_FAILED');
      }
      addLog(`[TRACE_CLIENT_DOWNLOAD] CONNECTOR_FILE_VALIDATION_COMPLETED`, 'success', 'Downloader', 'Success', { jobId: job.id });

      // Phase 5: Normalization
      addLog(`[TRACE_CLIENT_PRINT] DOCUMENT_NORMALIZATION_STARTED`, 'info', 'Normalizer', 'In Progress', { jobId: job.id, mimeType: job.mimeType });
      const normResult = await normalizeDocument(localFilePath, job.id, 'default', job.mimeType || 'application/pdf', spoolDir);
      
      if (!normResult.success) {
        addLog(`[TRACE_CLIENT_PRINT] DOCUMENT_NORMALIZATION_FAILED`, 'error', 'Normalizer', 'Failed', { 
          jobId: job.id, 
          errorCode: normResult.errorCode,
          errorDetails: normResult.errorDetails 
        });
        throw new Error(normResult.errorCode || 'NORMALIZATION_FAILED');
      }
      
      const readyPdfPath = normResult.outputPath!;
      job.pages = normResult.pageCount; // Update authoritative page count
      addLog(`[TRACE_CLIENT_PRINT] PDF_READY_FOR_PRINT`, 'success', 'Normalizer', 'Success', { 
        jobId: job.id, 
        pageCount: normResult.pageCount,
        outputPath: readyPdfPath
      });
      addLog(`[TRACE_CLIENT_PRINT] DOCUMENT_NORMALIZATION_COMPLETED`, 'success', 'Normalizer', 'Success', { 
        jobId: job.id, 
        pageCount: normResult.pageCount
      });

      job.status = 'Printing';
      setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
      syncRendererState();
      addLog(`[TRACE_CLIENT_PRINT] PRINT_PREPARATION_STARTED`, 'info', 'PrintSpooler', 'In Progress', { jobId: job.id });
      addLog(`[TRACE_CLIENT_PRINT] PRINTER_RESOLUTION_STARTED`, 'info', 'PrintSpooler', 'In Progress', { jobId: job.id, targetPrinterId: targetPrinter.id });
      
      // Verify physical Windows printer exists
      let systemPrinters: any[] = [];
      try {
        if (mainWindow) {
          systemPrinters = await mainWindow.webContents.getPrintersAsync();
        }
      } catch (e) {
        addLog(`[TRACE_CLIENT_PRINT] PRINTER_QUERY_FAILED`, 'warning', 'PrintSpooler', 'Warning', { jobId: job.id });
      }
      
      let effectivePrinterName = targetPrinter.name;
      if (systemPrinters.length > 0) {
        const winPrinter = systemPrinters.find(p => p.name === targetPrinter!.name);
        if (!winPrinter) {
          addLog(`[TRACE_CLIENT_PRINT] PRINTER_NOT_FOUND`, 'error', 'PrintSpooler', 'Failed', { jobId: job.id, windowsPrinterName: targetPrinter.name });
          throw new Error(`PRINTER_NOT_FOUND: Device "${targetPrinter.name}" is not installed or available on this system.`);
        }
        effectivePrinterName = winPrinter.name;
      }
      addLog(`[TRACE_CLIENT_PRINT] PRINTER_RESOLUTION_COMPLETED`, 'success', 'PrintSpooler', 'OK', { jobId: job.id, windowsPrinterName: effectivePrinterName });

      // Phase 6: Execute Real Print Handoff
      await executePrintHandoff({
        jobId: job.id,
        targetPrinterName: effectivePrinterName,
        readyPdfPath,
        localFilePath,
        mimeType: job.mimeType || 'application/pdf',
        copies: job.copies || 1,
        requiresColor: Boolean(job.requiresColor),
        duplex: Boolean(job.duplex ?? true)
      });

      job.status = 'Printing'; 

      // Phase 7: Spooler Monitoring
      addLog(`[TRACE_CLIENT_PRINT] SPOOLER_MONITOR_STARTED`, 'info', 'SpoolerMonitor', 'In Progress', { jobId: job.id });
      updateCloudStatus(job.id, 'PRINTING', 'Submitted to Windows Print Spooler.');

      await monitorPrintJob(job.id, effectivePrinterName, (status, details) => {
        handleSpoolerUpdate(job.id, status, details);
      });

    } catch (e: any) {
       job.status = 'Failed';
       addLog(`Job ${job.id} failed to print on ${targetPrinter?.name || 'the selected printer'}: ${e.message}`, 'error', 'PrintSpooler', 'Failed');
       
       const token = getStoreValue('workspaceToken') as string;
       const backendUrl = (getStoreValue('backendUrl') as string) || 'https://fluxa8.vercel.app';
       if (token) {
         fetch(`${backendUrl}/api/v1/connector/jobs/${job.id}/status`, {
           method: 'POST',
           headers: { 'Content-Type': 'application/json', 'x-api-key': token },
           body: JSON.stringify({ status: 'FAILED', connectorId: getStoreValue('connectorId'), notes: e.message, errorCode: e.message })
         }).catch(e => console.error("Cloud status update failed:", e));
       }
    }
  } else {
    job.status = 'Failed';
    addLog(`Job ${job.id} failed: No matching printer found for override printer ID "${job.overridePrinterId}".`, 'error', 'Routing', 'Failed');
  }

  setStoreValue('jobs', getJobs().map(j => j.id === job.id ? job : j));
  syncRendererState();
}

let consecutiveFailures = 0;

function startBackgroundSync(win: BrowserWindow) {
  if (syncInterval) clearInterval(syncInterval);

  syncInterval = setInterval(async () => {
    const token = getStoreValue('workspaceToken') as string;
    const backendUrl = getStoreValue('backendUrl') as string;
    if (!token) return;

    // Refresh printer status from system
    const currentPrinters = getPrinters();
    const currentJobs = getJobs();

    try {
      const systemPrinters = await win.webContents.getPrintersAsync();
      for (const p of currentPrinters) {
        // Force BUSY/PRINTING if local state shows active print
        const isActivelyPrinting = currentJobs.some(j => (j.printerId === p.id || j.overridePrinterId === p.id) && j.status === 'Printing');
        
        if (isActivelyPrinting) {
          p.status = 'BUSY';
        } else {
          const sp = systemPrinters.find(sp => sp.name === p.name);
          if (sp) {
            // Mapping Windows status to FLUXA status
            if (sp.status === 0) p.status = 'ONLINE';
            else if (sp.status === 1) p.status = 'PAUSED';
            else if (sp.status === 2) p.status = 'ERROR';
            else if (sp.status === 8) p.status = 'OFFLINE';
            else if (sp.status === 11) p.status = 'BUSY';
            else p.status = 'ONLINE';
          } else {
            p.status = 'OFFLINE';
          }
        }
      }
      setStoreValue('printers', currentPrinters);
    } catch (e) {
      // Ignore
    }

    // 1. Send Composite Heartbeat
    const heartbeatPayload = {
      connectorId: getStoreValue('connectorId'),
      hostname: os.hostname(),
      ipAddress: Object.values(os.networkInterfaces()).flat().find(i => i?.family === 'IPv4' && !i.internal)?.address || '127.0.0.1',
      version: app.isPackaged ? app.getVersion() : '0.1.0-dev',
      status: getStoreValue('connectorStatus'),
      printers: currentPrinters.filter(p => p.enabled).map(p => ({
        macAddress: p.macAddress || '',
        status: p.status,
        health: p.health >= 80 ? 'GOOD' : p.health >= 40 ? 'WARNING' : 'CRITICAL'
      }))
    };

    try {
      const response = await fetch(`${backendUrl}/api/v1/connector/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': token },
        body: JSON.stringify(heartbeatPayload)
      });

      if (response.ok) {
        consecutiveFailures = 0;
        setStoreValue('connectorStatus', 'ONLINE');
        const data = await response.json() as any;
        
        // Handle pending jobs from heartbeat response
        if (data.jobs && data.jobs.length > 0) {
          for (const job of data.jobs) {
            const existing = currentJobs.find(j => j.id === job.id);
            if (!existing) {
              submitLocalJob({
                id: job.id,
                title: job.title || 'Cloud Print Job',
                requiresColor: job.color || false,
                paperSize: 'A4',
                revenue: job.estimatedCost || 10,
                pages: job.pageCount || 1,
                copies: job.copies || 1,
                duplex: job.duplex ?? true,
                overridePrinterId: job.printerId,
                status: job.status,
                mimeType: job.files && job.files.length > 0 ? job.files[0].mimeType : 'application/pdf',
                expectedSize: job.files && job.files.length > 0 ? job.files[0].fileSize : undefined,
                checksumSha256: job.files && job.files.length > 0 ? job.files[0].checksumSha256 : undefined,
                documentUrl: job.documentUrl || (job.files && job.files.length > 0 ? job.files[0].url : undefined)
              });
            }
          }
        }
        
        setStoreValue('lastSync', new Date().toISOString());
      } else {
        if (response.status === 401) {
          setStoreValue('connectorStatus', 'ERROR');
          addLog('Authentication failed. Check your workspace token.', 'error', 'Heartbeat', 'Failed');
        } else {
          consecutiveFailures++;
          if (consecutiveFailures >= 3) {
            setStoreValue('connectorStatus', 'DEGRADED');
            addLog(`Heartbeat failed with status ${response.status}. Connector entering degraded state.`, 'warning', 'Heartbeat', 'Degraded');
          }
        }
      }
    } catch (err: any) {
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        setStoreValue('connectorStatus', 'OFFLINE');
        addLog(`Network failure detected. Connector offline: ${err.message}`, 'error', 'Heartbeat', 'Offline');
      } else {
        addLog(`Heartbeat retry ${consecutiveFailures}/3: ${err.message}`, 'warning', 'Heartbeat', 'Retrying');
      }
    }

    syncRendererState();
  }, 10000);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const isDev = !app.isPackaged;
  if (isDev) {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    mainWindow.loadURL(devUrl);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/renderer/index.html'));
  }

  

  return mainWindow;
}

async function cleanupSpoolDir() {
  const spoolDir = path.join(app.getPath('userData'), 'spool');
  if (!fs.existsSync(spoolDir)) return;

  try {
    const files = await fsPromises.readdir(spoolDir);
    for (const file of files) {
      if (file.endsWith('.tmp') || file.endsWith('.partial')) {
        await fsPromises.unlink(path.join(spoolDir, file)).catch(() => {});
      }
    }
    // Also cleanup normalized temp
    const normDir = path.join(spoolDir, 'normalized');
    if (fs.existsSync(normDir)) {
      const normFiles = await fsPromises.readdir(normDir);
      for (const file of normFiles) {
        if (file.endsWith('.tmp')) {
          await fsPromises.unlink(path.join(normDir, file)).catch(() => {});
        }
      }
    }
  } catch (e) {
    console.error("Spool cleanup failed:", e);
  }
}

app.whenReady().then(async () => {
  await cleanupSpoolDir();
  await reconcileJobs();
  const win = createWindow();
  addLog('Desktop Connector initialized.', 'success', 'System', 'Ready');
  const token = getStoreValue('workspaceToken') as string;
  if (token) {
    startBackgroundSync(win);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('get-state', () => ({ 
  printers: getPrinters(), 
  jobs: getJobs(), 
  analytics: getAnalytics(), 
  logs: getLogs().slice(-100), 
  workspaceConfig: getWorkspaceConfigObj() 
}));
ipcMain.handle('get-workspace-config', () => getWorkspaceConfigObj());

ipcMain.handle('pair-workspace', async (e, config: { token: string; backendUrl?: string }) => {
  const token = config.token.trim();
  const backendUrl = (config.backendUrl || process.env.FLUXA_API_URL || 'https://fluxa8.vercel.app').trim().replace(/\/$/, "");

  if (!token) throw new Error('Workspace Token is required.');

  try {
    addLog(`Initiating pairing request to: ${backendUrl}`, 'info', 'Auth', 'In Progress');
    
    const response = await fetch(`${backendUrl}/api/v1/connector/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': token }
    });

    if (!response.ok) {
      const errData = await response.json() as any;
      throw new Error(errData.error || `Verification failed with code ${response.status}`);
    }

    const data = await response.json() as any;
    setStoreValue('workspaceToken', token);
    setStoreValue('organizationName', data.organizationName);
    setStoreValue('organizationId', data.organizationId);
    setStoreValue('backendUrl', backendUrl);
    setStoreValue('lastSync', new Date().toISOString());

    addLog(`Paired with Workspace: ${data.organizationName}`, 'success', 'Auth', 'Success');

    if (mainWindow) {
      await triggerAutomaticDeviceScan(token, backendUrl, mainWindow);
      startBackgroundSync(mainWindow);
    }

    return getWorkspaceConfigObj();
  } catch (err: any) {
    addLog(`Pairing failed: ${err.message}`, 'error', 'Auth', 'Failed');
    throw err;
  }
});

ipcMain.handle('unpair-workspace', () => {
  store.delete('workspaceToken');
  store.delete('organizationName');
  store.delete('organizationId');
  store.delete('lastSync');
  if (syncInterval) clearInterval(syncInterval);
  setStoreValue('printers', []);
  return getWorkspaceConfigObj();
});

ipcMain.handle('run-device-scan', async () => {
  const token = getStoreValue('workspaceToken') as string;
  const backendUrl = getStoreValue('backendUrl') as string;
  if (!token) throw new Error('Not paired.');
  if (mainWindow) await triggerAutomaticDeviceScan(token, backendUrl, mainWindow);
  return getWorkspaceConfigObj();
});

ipcMain.handle('get-system-printers', async () => {
  if (mainWindow) {
    return await mainWindow.webContents.getPrintersAsync();
  }
  return [];
});

ipcMain.handle('add-printer', async (e, name: string) => {
  const token = getStoreValue('workspaceToken') as string;
  const backendUrl = getStoreValue('backendUrl') as string;
  if (!token) throw new Error('Not paired.');
  
  if (mainWindow) {
    const systemPrinters = await mainWindow.webContents.getPrintersAsync();
    const p = systemPrinters.find((sp: any) => sp.name === name);
    if (!p) throw new Error('Printer not found on system.');
    
    const response = await fetch(`${backendUrl}/api/v1/connector/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': token },
      body: JSON.stringify({ name: p.name, macAddress: p.name, ipAddress: 'local', brand: 'System', model: p.name })
    });
    
    if (!response.ok) {
      const errData = await response.json() as any;
      throw new Error(errData.error || `Failed to register printer on cloud`);
    }
    
    const result = await response.json() as any;
    const printers = getPrinters();
    const existing = printers.find(existing => existing.name === p.name);
    if (!existing) {
      printers.push({
        id: result.printer?.id || myCrypto.randomUUID(),
        name: p.name,
        status: p.status === 0 ? 'ONLINE' : 'OFFLINE',
        priority: 5,
        supportsColor: true,
        supportedSizes: ['A4', 'Letter'],
        speedMsPerPage: 1500,
        enabled: true,
        health: 100,
        macAddress: p.name,
        ipAddress: 'local',
        connectionType: p.isDefault ? 'DEFAULT' : 'USB'
      });
      setStoreValue('printers', printers);
    }
  }
  return getPrinters();
});

ipcMain.handle('update-printer', (e, id: string, updates: any) => {
  const printers = getPrinters().map(p => p.id === id ? { ...p, ...updates } : p);
  setStoreValue('printers', printers);
  return printers;
});

ipcMain.handle('submit-job', (e, job: any) => {
  submitLocalJob(job);
  return { jobs: getJobs(), analytics: getAnalytics() };
});

ipcMain.handle('get-diagnostics', () => ({
  os: os.type() + ' ' + os.release(),
  arch: os.arch(),
  cpus: os.cpus().length,
  freeMem: Math.round(os.freemem() / 1024 / 1024) + ' MB',
  totalMem: Math.round(os.totalmem() / 1024 / 1024) + ' MB',
  uptime: os.uptime(),
  dbEncrypted: false, certSigned: app.isPackaged,
  connectorVersion: app.getVersion()
}));

ipcMain.handle('clear-logs', () => {
  setStoreValue('logs', []);
  return [];
});

ipcMain.handle('trigger-update', () => {
  autoUpdater.downloadUpdate();
  return true;
});
