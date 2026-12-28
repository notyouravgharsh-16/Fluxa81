import * as crypto from 'crypto';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { sanitizeFileSegment, sanitizeLogMessage } from './security';

const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MiB
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/octet-stream',
]);

export interface DownloadFileOptions {
  url: string;
  destPath: string;
  jobId: string;
  backendUrl?: string;
  apiKey?: string;
  connectorId?: string;
  expectedSize?: number;
  expectedSha256?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onLog?: (msg: string, type: string, details?: Record<string, unknown>) => void;
}

export interface DownloadFileResult {
  success: boolean;
  error?: string;
  httpStatus?: number;
  contentType?: string;
  size?: number;
  sha256?: string;
  checksumVerified?: boolean;
}

export function getJobTempDir(tempRoot: string, jobId: string): string {
  return path.join(tempRoot, sanitizeFileSegment(jobId, 'job'));
}

export function normalizeSha256Hex(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(cleaned)) return cleaned;
  return null;
}

export function sha256EqualConstantTime(aHex: string, bHex: string): boolean {
  const normA = normalizeSha256Hex(aHex);
  const normB = normalizeSha256Hex(bHex);
  if (!normA || !normB) return false;
  const bufA = Buffer.from(normA, 'hex');
  const bufB = Buffer.from(normB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function verifyBinarySignature(
  filePath: string,
  mimeType: string
): Promise<{ success: boolean; reason?: string }> {
  let handle: fsPromises.FileHandle | null = null;
  try {
    handle = await fsPromises.open(filePath, 'r');
    // Read 12 bytes so RIFF....WEBP (bytes 8..12) is actually read!
    const buffer = Buffer.alloc(12);
    const { bytesRead } = await handle.read(buffer, 0, 12, 0);
    if (bytesRead < 4) return { success: false, reason: 'FILE_TOO_SMALL' };

    const lowerMime = (mimeType || '').toLowerCase();
    const lowerPath = filePath.toLowerCase();

    if (lowerMime === 'application/pdf' || lowerPath.endsWith('.pdf')) {
      const isPdf = buffer.toString('utf8', 0, 4) === '%PDF';
      return isPdf ? { success: true } : { success: false, reason: 'INVALID_PDF_SIGNATURE' };
    }

    if (lowerMime === 'image/png' || lowerPath.endsWith('.png')) {
      const isPng =
        bytesRead >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a;
      return isPng ? { success: true } : { success: false, reason: 'INVALID_PNG_SIGNATURE' };
    }

    if (
      lowerMime === 'image/jpeg' ||
      lowerMime === 'image/jpg' ||
      lowerPath.endsWith('.jpg') ||
      lowerPath.endsWith('.jpeg')
    ) {
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      return isJpeg ? { success: true } : { success: false, reason: 'INVALID_JPEG_SIGNATURE' };
    }

    if (lowerMime === 'image/webp' || lowerPath.endsWith('.webp')) {
      const isWebp =
        bytesRead >= 12 &&
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WEBP';
      return isWebp ? { success: true } : { success: false, reason: 'INVALID_WEBP_SIGNATURE' };
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, reason: `READ_ERROR: ${err?.message || String(err)}` };
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function downloadAndVerifyFile(options: DownloadFileOptions): Promise<DownloadFileResult> {
  const {
    url,
    destPath,
    jobId,
    backendUrl,
    apiKey,
    connectorId,
    expectedSize,
    expectedSha256,
    timeoutMs = 60_000,
    fetchImpl = fetch,
    onLog,
  } = options;

  const log = (msg: string, type: string, details?: Record<string, unknown>) => {
    onLog?.(sanitizeLogMessage(msg), type, details);
  };

  const destDir = path.dirname(destPath);
  await fsPromises.mkdir(destDir, { recursive: true });

  let downloadUrl = url;
  if (downloadUrl.startsWith('/')) {
    const base = (backendUrl || 'https://fluxa8.vercel.app').replace(/\/+$/, '');
    downloadUrl = `${base}${downloadUrl}`;
  }

  // Disk safety margin check
  try {
    const stats = await fsPromises.statfs(destDir);
    const freeSpace = stats.bavail * stats.bsize;
    const requiredBytes = expectedSize && expectedSize > 0 ? expectedSize * 2 + 10 * 1024 * 1024 : 200 * 1024 * 1024;
    if (freeSpace < requiredBytes) {
      log('DOWNLOAD_REJECTED: Insufficient disk space', 'error', { jobId, freeSpace, requiredBytes });
      return { success: false, error: 'INSUFFICIENT_DISK_SPACE' };
    }
  } catch {
    // Non-fatal on filesystems without statfs support
  }

  const tempPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    log('[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_STARTED', 'info', {
      jobId,
      url: sanitizeLogMessage(downloadUrl),
    });

    const headers: Record<string, string> = {};
    let sameOriginAsBackend = true;
    if (backendUrl) {
      try {
        const targetOrigin = new URL(downloadUrl).origin;
        const backendOrigin = new URL(backendUrl).origin;
        sameOriginAsBackend = targetOrigin === backendOrigin;
      } catch {
        sameOriginAsBackend = false;
      }
    }
    if (sameOriginAsBackend) {
      if (apiKey) headers['x-api-key'] = apiKey;
      if (connectorId) {
        headers['x-connector-id'] = connectorId;
        headers['x-terminal-id'] = connectorId;
      }
    }

    const response = await fetchImpl(downloadUrl, { headers, signal: controller.signal });
    const httpStatus = response.status;
    const contentType = (response.headers.get('content-type') || 'application/octet-stream').trim();
    const responseMime = contentType.split(';', 1)[0].trim().toLowerCase();
    const contentLengthHeader = parseInt(response.headers.get('content-length') || '0', 10);
    const headerShaRaw = response.headers.get('x-content-sha256');

    if (!response.ok) {
      return { success: false, error: `DOCUMENT_DOWNLOAD_HTTP_${httpStatus}`, httpStatus, contentType };
    }

    if (
      responseMime === 'text/plain' ||
      responseMime === 'application/xml' ||
      responseMime === 'text/xml'
    ) {
      return { success: false, error: `DOCUMENT_DOWNLOAD_INVALID_CONTENT_TYPE`, httpStatus, contentType };
    }

    if (responseMime.includes('text/html') || responseMime.includes('application/json')) {
      log('DOWNLOAD_REJECTED: Unexpected error payload content-type', 'error', { jobId, contentType, httpStatus });
      return { success: false, error: 'DOCUMENT_INVALID_CONTENT_TYPE', httpStatus, contentType };
    }

    if (!ALLOWED_MIME_TYPES.has(responseMime) && !responseMime.startsWith('image/')) {
      log('DOWNLOAD_REJECTED: Disallowed binary content-type', 'error', { jobId, contentType, httpStatus });
      return { success: false, error: 'DOCUMENT_INVALID_CONTENT_TYPE', httpStatus, contentType };
    }

    if (contentLengthHeader > MAX_FILE_SIZE_BYTES) {
      return { success: false, error: 'FILE_TOO_LARGE', httpStatus, contentType };
    }

    if (!response.body) {
      return { success: false, error: 'DOCUMENT_DOWNLOAD_EMPTY', httpStatus, contentType };
    }

    // Dual checksum metadata check BEFORE accepting bytes
    const normExpected = normalizeSha256Hex(expectedSha256);
    const normHeader = normalizeSha256Hex(headerShaRaw);
    if (expectedSha256 && !normExpected) {
      return { success: false, error: 'DOCUMENT_INVALID_EXPECTED_CHECKSUM', httpStatus, contentType };
    }
    if (normExpected && normHeader && !sha256EqualConstantTime(normExpected, normHeader)) {
      return { success: false, error: 'DOCUMENT_CHECKSUM_METADATA_MISMATCH', httpStatus, contentType };
    }
    const targetSha256 = normExpected || normHeader;

    const hash = crypto.createHash('sha256');
    let downloadedSize = 0;
    const writeStream = fs.createWriteStream(tempPath);

    await pipeline(
      Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
      async function* (source) {
        for await (const rawChunk of source) {
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
          downloadedSize += chunk.length;
          if (downloadedSize > MAX_FILE_SIZE_BYTES) {
            controller.abort();
            throw new Error('FILE_SIZE_EXCEEDED');
          }
          hash.update(chunk);
          yield chunk;
        }
      },
      writeStream
    );

    const handle = await fsPromises.open(tempPath, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }

    const stats = await fsPromises.stat(tempPath);
    if (stats.size === 0) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return { success: false, error: 'DOCUMENT_DOWNLOAD_EMPTY', httpStatus, contentType };
    }

    if (expectedSize !== undefined && expectedSize > 0 && stats.size !== expectedSize) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return { success: false, error: 'DOCUMENT_SIZE_MISMATCH', httpStatus, contentType };
    }

    const actualSha256 = hash.digest('hex').toLowerCase();
    if (targetSha256 && !sha256EqualConstantTime(actualSha256, targetSha256)) {
      await fsPromises.unlink(tempPath).catch(() => {});
      log('DOCUMENT_CHECKSUM_MISMATCH', 'error', {
        jobId,
        expectedSha256: targetSha256,
        actualSha256,
      });
      return {
        success: false,
        error: 'DOCUMENT_CHECKSUM_MISMATCH',
        httpStatus,
        contentType,
        size: stats.size,
        sha256: actualSha256,
        checksumVerified: false,
      };
    }

    // Atomic finalize into destination path
    await fsPromises.rename(tempPath, destPath);
    log('[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_COMPLETED', 'success', {
      jobId,
      size: stats.size,
      checksumVerified: Boolean(targetSha256),
    });

    return {
      success: true,
      httpStatus,
      contentType,
      size: stats.size,
      sha256: actualSha256,
      checksumVerified: Boolean(targetSha256),
    };
  } catch (err: any) {
    await fsPromises.unlink(tempPath).catch(() => {});
    const msg = err?.message || String(err);
    const errorCode =
      msg === 'FILE_SIZE_EXCEEDED'
        ? 'FILE_SIZE_EXCEEDED'
        : err?.name === 'AbortError'
          ? 'DOCUMENT_DOWNLOAD_TIMEOUT'
          : 'DOCUMENT_DOWNLOAD_NETWORK_ERROR';
    log('[TRACE_CLIENT_DOWNLOAD] CONNECTOR_DOWNLOAD_FAILED', 'error', { jobId, errorCode, error: msg });
    return { success: false, error: errorCode };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function cleanupJobTempDir(tempRoot: string, jobId: string): Promise<void> {
  const jobDir = getJobTempDir(tempRoot, jobId);
  if (!fs.existsSync(jobDir)) return;
  await fsPromises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
}

export async function cleanupStaleTempFiles(tempRoot: string, maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  if (!fs.existsSync(tempRoot)) return 0;
  let removed = 0;
  const now = Date.now();
  const entries = await fsPromises.readdir(tempRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(tempRoot, entry.name);
    if (entry.isFile() && (entry.name.endsWith('.tmp') || entry.name.endsWith('.partial'))) {
      await fsPromises.unlink(full).catch(() => {});
      removed++;
      continue;
    }
    if (entry.isDirectory()) {
      const stat = await fsPromises.stat(full).catch(() => null);
      if (stat && maxAgeMs > 0 && now - stat.mtimeMs > maxAgeMs) {
        await fsPromises.rm(full, { recursive: true, force: true }).catch(() => {});
        removed++;
      }
    }
  }
  return removed;
}
