/**
 * Phase E Live Smoke Check (Dry-Run / Read-Only by Default)
 *
 * Verifies Neon PostgreSQL + MongoDB GridFS connectivity and (optionally) a
 * tagged SHA-256 upload/download/delete round-trip without modifying any
 * customer jobs, connectors, or printers.
 *
 * Usage:
 *   npx tsx scripts/phase-e-smoke-check.ts                # Dry-run checklist (no network calls)
 *   npx tsx scripts/phase-e-smoke-check.ts --live         # Read-only Neon + GridFS connectivity check
 *   npx tsx scripts/phase-e-smoke-check.ts --live --write-test
 *                                                         # Also runs ephemeral GridFS SHA-256 round-trip
 *                                                         # (uploads + verifies + immediately deletes)
 *   Add --strict to exit non-zero if required env vars are absent in dry-run mode.
 *
 * Required environment variables for --live:
 *   - DATABASE_URL        (Neon PostgreSQL connection string)
 *   - MONGODB_URI         (MongoDB Atlas / GridFS connection string)
 *   - MONGODB_DATABASE    (optional, defaults to "fluxa_storage")
 *   - AUTH_SECRET         (optional in dry-run, recommended in production)
 */

import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { PrismaClient } from "@prisma/client";
import { GridFSBucket, MongoClient, ObjectId } from "mongodb";

const args = new Set(process.argv.slice(2));
const isLive = args.has("--live");
const runWriteTest = args.has("--write-test");
const isStrict = args.has("--strict");

function statusLabel(present: boolean): string {
  return present ? "SET" : "MISSING";
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

async function checkEnvPresence(): Promise<{
  hasDatabaseUrl: boolean;
  hasMongoUri: boolean;
  hasAuthSecret: boolean;
  mongoDbName: string;
}> {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());
  const hasMongoUri = Boolean(process.env.MONGODB_URI?.trim());
  const hasAuthSecret = Boolean(process.env.AUTH_SECRET?.trim());
  const mongoDbName = process.env.MONGODB_DATABASE?.trim() || "fluxa_storage";

  console.log("=== FLUXA Phase E Smoke Check ===");
  console.log(`Mode: ${isLive ? (runWriteTest ? "LIVE + EPHEMERAL WRITE TEST" : "LIVE (READ-ONLY)") : "DRY-RUN (NO NETWORK)"}`);
  console.log("Environment configuration (values redacted):");
  console.log(`  DATABASE_URL     : ${statusLabel(hasDatabaseUrl)}`);
  console.log(`  MONGODB_URI      : ${statusLabel(hasMongoUri)}`);
  console.log(`  MONGODB_DATABASE : ${mongoDbName}`);
  console.log(`  AUTH_SECRET      : ${statusLabel(hasAuthSecret)}`);

  return { hasDatabaseUrl, hasMongoUri, hasAuthSecret, mongoDbName };
}

async function runNeonReadCheck(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [connectors, printers, printJobs, printJobFiles] = await Promise.all([
      prisma.connector.count(),
      prisma.printer.count(),
      prisma.printJob.count(),
      prisma.printJobFile.count(),
    ]);
    console.log("Neon PostgreSQL: OK (read-only)");
    console.log(
      `  Counts -> connectors=${connectors}, printers=${printers}, printJobs=${printJobs}, printJobFiles=${printJobFiles}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function runGridFsCheck(mongoDbName: string): Promise<void> {
  const uri = process.env.MONGODB_URI!.trim();
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });

  try {
    await client.connect();
    const db = client.db(mongoDbName);
    await db.command({ ping: 1 });

    const bucket = new GridFSBucket(db, { bucketName: "print_files" });
    const fileCount = await db.collection("print_files.files").countDocuments();
    console.log(`MongoDB GridFS (${mongoDbName}/print_files): OK (read-only, files=${fileCount})`);

    if (runWriteTest) {
      const payload = Buffer.concat([
        Buffer.from(`fluxa-phase-e-smoke:${new Date().toISOString()}:`),
        randomBytes(256),
      ]);
      const expectedSha = sha256Hex(payload);
      const filename = `fluxa-phase-e-smoke-${Date.now()}.bin`;

      let uploadedId: ObjectId | null = null;
      try {
        uploadedId = await new Promise<ObjectId>((resolve, reject) => {
          const uploadStream = bucket.openUploadStream(filename, {
            metadata: {
              smokeTest: true,
              expectedSha256: expectedSha,
              createdAt: new Date().toISOString(),
            },
          });
          uploadStream.on("error", reject);
          uploadStream.on("finish", () => resolve(uploadStream.id as ObjectId));
          Readable.from([payload]).pipe(uploadStream);
        });

        const chunks: Buffer[] = [];
        await new Promise<void>((resolve, reject) => {
          const downloadStream = bucket.openDownloadStream(uploadedId!);
          downloadStream.on("data", (chunk: Buffer) => chunks.push(chunk));
          downloadStream.on("error", reject);
          downloadStream.on("end", () => resolve());
        });

        const downloaded = Buffer.concat(chunks);
        const actualSha = sha256Hex(downloaded);

        if (actualSha !== expectedSha || downloaded.length !== payload.length) {
          throw new Error(
            `SHA-256 round-trip mismatch: expected ${expectedSha} (${payload.length}B), got ${actualSha} (${downloaded.length}B)`
          );
        }
        console.log(`GridFS SHA-256 round-trip: OK (${downloaded.length} bytes, sha256=${actualSha.slice(0, 12)}...)`);
      } finally {
        if (uploadedId) {
          await bucket.delete(uploadedId);
          console.log(`GridFS cleanup: deleted ephemeral smoke file ${uploadedId.toHexString()}`);
        }
      }
    }
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const { hasDatabaseUrl, hasMongoUri, mongoDbName } = await checkEnvPresence();

  if (!isLive) {
    console.log("");
    console.log("Checklist (dry-run mode; no connections attempted):");
    console.log("  1. Set DATABASE_URL, MONGODB_URI, and AUTH_SECRET in your local shell (never commit them).");
    console.log("  2. Run with --live for read-only Neon + GridFS connectivity verification.");
    console.log("  3. Run with --live --write-test for an ephemeral GridFS SHA-256 upload/download/delete test.");
    console.log("  4. Verify Android APK + Windows installer artifacts from GitHub Actions on physical printers.");
    if (isStrict && (!hasDatabaseUrl || !hasMongoUri)) {
      console.error("FAIL (--strict): DATABASE_URL and MONGODB_URI must both be set.");
      process.exit(1);
    }
    return;
  }

  if (!hasDatabaseUrl || !hasMongoUri) {
    console.error("FAIL (--live): Both DATABASE_URL and MONGODB_URI are required.");
    process.exit(1);
  }

  await runNeonReadCheck();
  await runGridFsCheck(mongoDbName);
  console.log("=== Smoke Check PASSED ===");
}

main().catch((err) => {
  console.error("Smoke Check FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
