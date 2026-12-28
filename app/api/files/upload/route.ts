import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/database/client";
import { getCurrentSession } from "@/services/auth/session";
import { logger } from "@/services/audit/logger";
import { uploadPrintJobFileToStorage } from "@/services/storage/supabase-storage";

const allowedMimeTypes = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB max file size

function hasValidSignature(buffer: Buffer, mimeType: string) {
  if (mimeType === "application/pdf") return buffer.subarray(0, 4).toString("ascii") === "%PDF";
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/webp") return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const organizationId = formData.get("organizationId") as string | null;
    const jobId = (formData.get("jobId") as string | null) || "temp";

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds the 50MB limit.` },
        { status: 400 }
      );
    }

    const session = await getCurrentSession().catch(() => null);
    logger.info("UPLOAD_STARTED", {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
      jobId,
      userId: session?.user?.id || "guest",
    });

    const mimeType = file.type || "application/octet-stream";
    if (!allowedMimeTypes.has(mimeType)) {
      logger.warn("UNSUPPORTED_MIME_TYPE", { fileName: file.name, mimeType, jobId });
      return NextResponse.json(
        { error: "Unsupported file type. Please upload PDF, PNG, JPEG, or WEBP." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!buffer.length || !hasValidSignature(buffer, mimeType)) {
      return NextResponse.json({ error: "Binary signature does not match the declared file type." }, { status: 400 });
    }

    // Validate organizationId exists and is active
    if (!organizationId || !organizationId.trim()) {
      return NextResponse.json({ error: "Missing organizationId" }, { status: 400 });
    }

    const activeOrg = await prisma.organization.findFirst({
      where: { id: organizationId.trim(), status: "ACTIVE", deletedAt: null },
      select: { id: true },
    });
    if (!activeOrg) {
      return NextResponse.json({ error: "Selected print shop is invalid or inactive." }, { status: 404 });
    }

    const orgIdToUse = activeOrg.id;

    const uploadResult = await uploadPrintJobFileToStorage({
      organizationId: orgIdToUse,
      jobId,
      fileBuffer: buffer,
      fileName: file.name,
      mimeType,
    });

    logger.info("UPLOAD_SUCCESS", {
      jobId,
      fileName: file.name,
      fileSize: file.size,
    });

    return NextResponse.json({
      success: true,
      storageKey: uploadResult.storageKey,
      fileName: file.name,
      fileSize: file.size,
      mimeType,
      checksumSha256: uploadResult.checksumSha256,
    });
  } catch (error: any) {
    console.error("File upload error:", error);
    return NextResponse.json(
      { error: error.message || "File upload failed" },
      { status: 500 }
    );
  }
}
