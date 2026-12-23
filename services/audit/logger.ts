/**
 * FLUXA Production Logger
 * Provides structured logging with automatic redaction of secrets, signed URLs, and document contents.
 */

const SENSITIVE_KEYS = new Set([
  "authorization",
  "bearer",
  "token",
  "secret",
  "password",
  "signedurl",
  "accesstoken",
  "refreshtoken",
  "x-api-key",
  "apikey",
  "claimtoken",
  "otp",
  "otpcode",
  "otpcodehash",
  "filebuffer",
  "buffer",
  "documentcontent",
  "rawbytes",
]);

function redact(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) {
    return `[REDACTED_BINARY:${obj.byteLength}B]`;
  }
  if (typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return obj.map(redact);
  }

  const redacted: any = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();

    if (SENSITIVE_KEYS.has(lowerKey)) {
      redacted[key] = "[REDACTED]";
      continue;
    }

    if (typeof value === "string") {
      if (
        value.includes("?token=") ||
        value.includes("&token=") ||
        value.includes("&signature=") ||
        value.includes("?signature=") ||
        value.includes("X-Amz-Signature=") ||
        value.startsWith("FLX-TOK-") ||
        value.startsWith("fluxa_")
      ) {
        redacted[key] = "[REDACTED_CREDENTIAL_OR_SIGNED_URL]";
        continue;
      }
    }

    if (typeof value === "object") {
      redacted[key] = redact(value);
    } else {
      redacted[key] = value;
    }
  }
  return redacted;
}

export type LogLevel = "info" | "warn" | "error" | "debug";

export function fluxaLog(level: LogLevel, event: string, data: Record<string, any> = {}) {
  const timestamp = new Date().toISOString();
  const redactedData = redact(data);

  const logPayload = {
    timestamp,
    level,
    event,
    ...redactedData,
  };

  console.log(JSON.stringify(logPayload));
}

export const logger = {
  info: (event: string, data?: Record<string, any>) => fluxaLog("info", event, data),
  warn: (event: string, data?: Record<string, any>) => fluxaLog("warn", event, data),
  error: (event: string, data?: Record<string, any>) => fluxaLog("error", event, data),
  debug: (event: string, data?: Record<string, any>) => fluxaLog("debug", event, data),
};
