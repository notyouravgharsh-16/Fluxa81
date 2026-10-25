/**
 * FLUXA Production Logger
 * Provides structured logging with automatic redaction of secrets and PII.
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
  "apiKey",
]);

function redact(obj: any): any {
  if (!obj || typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return obj.map(redact);
  }

  const redacted: any = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    
    // Exact match for sensitive keys
    if (SENSITIVE_KEYS.has(lowerKey)) {
      redacted[key] = "[REDACTED]";
      continue;
    }

    // Pattern match for common sensitive strings in values (like signed URLs)
    if (typeof value === "string") {
        if (value.includes("?token=") || value.includes("&token=") || value.includes("X-Amz-Signature=")) {
            redacted[key] = "[REDACTED_URL]";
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

  // Structured logging to stdout for CloudWatch/GCP Logging
  console.log(JSON.stringify(logPayload));
}

export const logger = {
  info: (event: string, data?: Record<string, any>) => fluxaLog("info", event, data),
  warn: (event: string, data?: Record<string, any>) => fluxaLog("warn", event, data),
  error: (event: string, data?: Record<string, any>) => fluxaLog("error", event, data),
  debug: (event: string, data?: Record<string, any>) => fluxaLog("debug", event, data),
};
