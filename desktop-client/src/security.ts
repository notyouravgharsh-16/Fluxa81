const SECRET_KEY_PARTS = ['token', 'key', 'secret', 'password', 'authorization', 'cookie', 'signature'];
const TOKEN_VALUE_PATTERNS = [
  /FLX-TOK-[A-Za-z0-9_-]+/gi,
  /fluxa_[a-fA-F0-9]{12,}/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
];
const QUERY_SECRET_PATTERN = /([?&](?:token|signature|secret|key|x-amz-signature)=)[^&\s]+/gi;

export function sanitizeLogMessage(msg: string): string {
  if (!msg) return '';
  let cleaned = msg.replace(QUERY_SECRET_PATTERN, '$1[REDACTED]');
  for (const pattern of TOKEN_VALUE_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED_TOKEN]');
  }
  return cleaned;
}

export function redact(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return sanitizeLogMessage(obj);
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redact);

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const lowerKey = key.toLowerCase();
    if (SECRET_KEY_PARTS.some((part) => lowerKey.includes(part))) {
      result[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      result[key] = sanitizeLogMessage(value);
    } else {
      result[key] = redact(value);
    }
  }
  return result;
}

export function sanitizeFileSegment(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '_').slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

/** Escapes a string safely for use inside single quotes in PowerShell. */
export function escapePsSingleQuote(value: string): string {
  return String(value).replace(/'/g, "''");
}

/** Encodes a PowerShell script as UTF-16LE Base64 for `-EncodedCommand` (prevents shell metacharacter injection). */
export function encodePsCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export const DEFAULT_BACKEND_URL = 'https://fluxa16.vercel.app';
export const LEGACY_BACKEND_HOST = 'fluxa8.vercel.app';

export function migrateLegacyBackendUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return rawUrl;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase() === LEGACY_BACKEND_HOST) {
      return DEFAULT_BACKEND_URL;
    }
  } catch {
    return rawUrl;
  }
  return rawUrl;
}

/** Redacts query string & hash from URLs for safe diagnostic logging (origin + pathname only). */
export function redactUrlForLog(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return sanitizeLogMessage(rawUrl.split('?', 1)[0].split('#', 1)[0]);
  }
}

export function validateBackendUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Backend URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid backend URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Backend URL must use https:// or http://.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

const ALLOWED_PRINTER_UPDATE_KEYS = new Set([
  'name',
  'priority',
  'supportsColor',
  'supportedSizes',
  'duplexMode',
  'speedMsPerPage',
  'enabled',
]);

export function sanitizePrinterUpdate(updates: unknown): Record<string, unknown> {
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw new Error('Invalid printer update payload.');
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates as Record<string, unknown>)) {
    if (!ALLOWED_PRINTER_UPDATE_KEYS.has(key)) continue;
    if (key === 'name' && (typeof value !== 'string' || !value.trim() || value.length > 160)) continue;
    if (key === 'priority' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) continue;
    if (key === 'speedMsPerPage' && (typeof value !== 'number' || !Number.isFinite(value) || value < 100 || value > 60000)) continue;
    if ((key === 'supportsColor' || key === 'enabled') && typeof value !== 'boolean') continue;
    if (key === 'duplexMode' && typeof value !== 'string') continue;
    if (key === 'supportedSizes' && (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))) continue;
    clean[key] = value;
  }
  return clean;
}

export function isValidPageRange(pageRange: string): boolean {
  const trimmed = pageRange.trim();
  if (!trimmed) return true;
  return /^\d+(?:-\d+)?(?:\s*,\s*\d+(?:-\d+)?)*$/.test(trimmed);
}
