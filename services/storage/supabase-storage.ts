import { getGridFSBucket } from "@/lib/mongodb";
import { logger } from "@/services/audit/logger";
import { ObjectId } from "mongodb";
import { Readable } from "node:stream";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

function resolveAppBaseUrl(overrideBaseUrl?: string): string {
  const configuredPublic = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
    : "";
  const vercelPreview = process.env.VERCEL_URL?.trim()
    ? `https://${process.env.VERCEL_URL.trim()}`
    : "";
  const candidate =
    overrideBaseUrl?.trim() ||
    configuredPublic ||
    vercelProd ||
    vercelPreview;
  return candidate.replace(/\/+$/, "");
}

/**
 * Resolves the public-facing origin for signed download URLs so Vercel deployment-protection
 * preview hosts (`<project>-<hash>-<team>.vercel.app`) are never emitted to connectors.
 */
export function resolveRequestOrigin(req: {
  headers: { get(name: string): string | null };
  nextUrl: { origin: string };
}): string {
  const configuredPublic = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configuredPublic) return configuredPublic.replace(/\/+$/, "");

  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim();
  const hostHeader = req.headers.get("host")?.split(",", 1)[0]?.trim();
  const rawHost = forwardedHost || hostHeader;
  const proto = req.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim() || "https";

  if (rawHost && !rawHost.includes(".vercel.app")) {
    return `${proto}://${rawHost}`.replace(/\/+$/, "");
  }
  if (vercelProd) {
    return `https://${vercelProd}`.replace(/\/+$/, "");
  }
  if (rawHost) {
    return `${proto}://${rawHost}`.replace(/\/+$/, "");
  }
  return req.nextUrl.origin.replace(/\/+$/, "");
}

export function getStorageSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.AUTH_SECRET?.trim();
  if (secret) return secret;
  if (env.NODE_ENV === "production") {
    throw new Error(
      "CONFIGURATION_ERROR: AUTH_SECRET is required in production for storage file signatures."
    );
  }
  return "fluxa-storage-dev-secret";
}

function createSignature(storageKey: string, expires: number): string {
  return createHmac("sha256", getStorageSecret())
    .update(`${storageKey}:${expires}`)
    .digest("hex");
}

export function verifyStorageSignature(storageKey: string, expires: number, signature: string): boolean {
  if (!signature || !Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expectedSignature = createSignature(storageKey, expires);
  const sigBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  if (sigBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expectedBuf);
}

export function getStorageBucketName() {
  return "mongodb-gridfs";
}

export async function verifyFileOwnership(storageKey: string, organizationId: string): Promise<boolean> {
  try {
    const bucket = await getGridFSBucket();
    const files = await bucket.find({ 
      _id: new ObjectId(storageKey),
      "metadata.organizationId": organizationId
    }).toArray();
    return files.length > 0;
  } catch (e) {
    logger.error("OWNERSHIP_VERIFICATION_FAILED", { storageKey, organizationId, error: (e as any).message });
    return false;
  }
}

export async function uploadPrintJobFileToStorage(params: {
  organizationId: string;
  jobId: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
}) {
  if (!params.fileBuffer.length) throw new Error("BINARY_EMPTY");
  logger.info("FILE_STORAGE_STARTED", {
    jobId: params.jobId,
    fileSize: params.fileBuffer.length,
    mimeType: params.mimeType,
  });

  try {
    const bucket = await getGridFSBucket();
    
    const checksumSha256 = createHash("sha256").update(params.fileBuffer).digest("hex");
    const uploadStream = bucket.openUploadStream(params.fileName, {
      metadata: {
        organizationId: params.organizationId,
        jobId: params.jobId,
        originalName: params.fileName,
        contentType: params.mimeType,
        checksumSha256,
      },
    });

    const bufferStream = new Readable();
    bufferStream.push(params.fileBuffer);
    bufferStream.push(null);

    await new Promise((resolve, reject) => {
      bufferStream.pipe(uploadStream)
        .on("finish", resolve)
        .on("error", reject);
    });

    const storageKey = uploadStream.id.toString();
    const stored = await bucket.find({ _id: uploadStream.id, "metadata.organizationId": params.organizationId }).next();
    if (!stored || stored.length !== params.fileBuffer.length) {
      await bucket.delete(uploadStream.id).catch((delErr: any) =>
        logger.error("GRIDFS_ROLLBACK_DELETE_FAILED", {
          jobId: params.jobId,
          storageKey,
          error: delErr?.message || String(delErr),
        })
      );
      throw new Error("BINARY_STORAGE_VERIFICATION_FAILED");
    }

    logger.info("FILE_STORED", { 
      jobId: params.jobId,
      storageKey: storageKey,
      method: "gridfs"
    });

    return {
      storageKey: storageKey,
      bucket: "gridfs",
      checksumSha256,
      size: params.fileBuffer.length,
    };
  } catch (error: any) {
    logger.error("GRIDFS_STORAGE_FAILED", { jobId: params.jobId, message: error.message });
    throw error;
  }
}

export async function createSignedFileUrl(
  storageKey: string,
  expiresInSeconds: number = 3600,
  options?: { fileId?: string; jobId?: string; baseUrl?: string }
) {
  const baseUrl = resolveAppBaseUrl(options?.baseUrl);
  if (!baseUrl && process.env.NODE_ENV === "production") {
    logger.error("MISSING_APP_URL_FOR_SIGNED_URL", {
      storageKey,
      jobId: options?.jobId ?? null,
    });
  }
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const signature = createSignature(storageKey, expires);
  let url = `${baseUrl}/api/files/download?key=${encodeURIComponent(storageKey)}&expires=${expires}&signature=${signature}`;
  if (options?.fileId) url += `&fileId=${encodeURIComponent(options.fileId)}`;
  if (options?.jobId) url += `&jobId=${encodeURIComponent(options.jobId)}`;
  return url;
}

export async function getStoredFileMetadata(
  storageKey: string,
  organizationId?: string
): Promise<{ length: number; checksumSha256?: string; contentType?: string } | null> {
  try {
    const bucket = await getGridFSBucket();
    const filter: Record<string, any> = { _id: new ObjectId(storageKey) };
    if (organizationId) {
      filter["metadata.organizationId"] = organizationId;
    }
    const file = await bucket.find(filter).next();
    if (!file) return null;
    return {
      length: file.length,
      checksumSha256:
        typeof file.metadata?.checksumSha256 === "string"
          ? file.metadata.checksumSha256
          : undefined,
      contentType:
        typeof file.metadata?.contentType === "string"
          ? file.metadata.contentType
          : undefined,
    };
  } catch (e: any) {
    logger.error("GRIDFS_METADATA_LOOKUP_FAILED", {
      storageKey,
      organizationId: organizationId ?? null,
      error: e?.message || String(e),
    });
    return null;
  }
}

export async function checkFileExists(storageKey: string) {
  try {
    const bucket = await getGridFSBucket();
    const files = await bucket.find({ _id: new ObjectId(storageKey) }).toArray();
    return files.length > 0;
  } catch (e: any) {
    logger.error("GRIDFS_EXISTS_CHECK_FAILED", {
      storageKey,
      error: e?.message || String(e),
    });
    return false;
  }
}

export async function deleteFileFromStorage(storageKey: string) {
  try {
    const bucket = await getGridFSBucket();
    await bucket.delete(new ObjectId(storageKey));
    logger.info("FILE_DELETED_FROM_GRIDFS", { storageKey });
  } catch (error: any) {
    logger.error("GRIDFS_DELETE_FAILED", { storageKey, message: error.message });
    if (!error.message.includes("FileNotFound")) {
      throw error;
    }
  }
}
