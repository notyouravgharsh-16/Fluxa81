import { getGridFSBucket } from "@/lib/mongodb";
import { logger } from "@/services/audit/logger";
import { ObjectId } from "mongodb";
import { Readable } from "node:stream";
import { createHmac } from "node:crypto";
import { createHash } from "node:crypto";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");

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
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expectedSignature = createSignature(storageKey, expires);
  return signature === expectedSignature;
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
    
    const uploadStream = bucket.openUploadStream(params.fileName, {
       // contentType: params.mimeType,
      metadata: {
        organizationId: params.organizationId,
        jobId: params.jobId,
        originalName: params.fileName,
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
      await bucket.delete(uploadStream.id).catch(() => undefined);
      throw new Error("BINARY_STORAGE_VERIFICATION_FAILED");
    }
    const checksumSha256 = createHash("sha256").update(params.fileBuffer).digest("hex");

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
  options?: { fileId?: string; jobId?: string }
) {
  const baseUrl = APP_URL.replace(/\/$/, "");
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const signature = createSignature(storageKey, expires);
  let url = `${baseUrl}/api/files/download?key=${storageKey}&expires=${expires}&signature=${signature}`;
  if (options?.fileId) url += `&fileId=${encodeURIComponent(options.fileId)}`;
  if (options?.jobId) url += `&jobId=${encodeURIComponent(options.jobId)}`;
  return url;
}

export async function checkFileExists(storageKey: string) {
  try {
    const bucket = await getGridFSBucket();
    const files = await bucket.find({ _id: new ObjectId(storageKey) }).toArray();
    return files.length > 0;
  } catch (e) {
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
