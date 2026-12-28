import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/services/auth/session";
import { verifyOrganizationApiKey } from "@/services/connector/connector-service";
import { prisma } from "@/database/client";
import { getGridFSBucket } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Readable } from "node:stream";
import { verifyStorageSignature } from "@/services/storage/supabase-storage";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const storageKey = searchParams.get("key");
    const fileId = searchParams.get("fileId");
    const expires = searchParams.get("expires");
    const signature = searchParams.get("signature");

    if (!storageKey && !fileId) {
      return NextResponse.json({ error: "Missing key or fileId" }, { status: 400 });
    }

    // 1. Identify the file record in Prisma first, enforcing key/fileId consistency if both are supplied.
    const file = await prisma.printJobFile.findFirst({
      where: fileId ? { id: fileId } : { storageKey: storageKey! },
      include: {
        printJob: true,
      },
    });

    if (!file || !file.printJob) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }
    if (!file.storageKey || !file.checksumSha256 || !file.storageVerifiedAt) {
      return NextResponse.json({ error: "BINARY_MISSING", code: "BINARY_MISSING" }, { status: 410 });
    }
    if (storageKey && file.storageKey !== storageKey) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // 2. Authorization check
    let authorized = false;

    // A. Check for valid signature bound strictly to the resolved file.storageKey
    if (expires && signature) {
      const expiresNum = Number(expires);
      const keyToVerify = storageKey || file.storageKey;
      if (keyToVerify === file.storageKey && verifyStorageSignature(file.storageKey, expiresNum, signature)) {
        authorized = true;
      }
    }

    // C. Re-verify Connector API Key if not already authorized
    if (!authorized) {
      const apiKey = req.headers.get("x-api-key");
      if (apiKey) {
        const auth = await verifyOrganizationApiKey(apiKey);
        if (auth && auth.organization.id === file.printJob.organizationId) {
          authorized = true;
        }
      }
    }

    // D. Check for User Session if not authorized by API key or signature
    if (!authorized) {
      const session = await getCurrentSession();
      if (session) {
        const userId = session.user.id;
        const isOwner = file.printJob.customerUserId === userId;
        const isOrgMember = session.user.memberships.some(
          (m) => m.organizationId === file.printJob.organizationId && m.status === "ACTIVE"
        );
        if (isOwner || isOrgMember) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 3. Verify GridFS record BEFORE committing HTTP 200 headers.
    const bucket = await getGridFSBucket();
    let gridFsId: ObjectId;

    try {
      gridFsId = new ObjectId(file.storageKey);
    } catch {
      return NextResponse.json({ error: "Invalid storage key format" }, { status: 500 });
    }

    const storedDoc = await bucket.find({ _id: gridFsId }).next();
    if (!storedDoc) {
      return NextResponse.json(
        { error: "BINARY_MISSING", code: "BINARY_MISSING" },
        { status: 410 }
      );
    }

    const downloadStream = bucket.openDownloadStream(gridFsId);
    downloadStream.on("error", (streamErr) => {
      console.error("GridFS download stream error:", {
        fileId: file.id,
        storageKey: file.storageKey,
        error: streamErr?.message || String(streamErr),
      });
    });

    // Convert the GridFS Node stream to the web stream required by Next.js.
    const webStream = Readable.toWeb(downloadStream) as ReadableStream<Uint8Array>;

    const safeFileName = (file.fileName || "document")
      .replace(/[\r\n"]/g, "_")
      .replace(/[^\x20-\x7E]/g, "_");
    const encodedFileName = encodeURIComponent(file.fileName || "document");
    const contentLength = storedDoc.length ?? file.fileSize;

    return new NextResponse(webStream, {
      headers: {
        "Content-Type": file.mimeType || "application/octet-stream",
        "Content-Length": String(contentLength),
        "X-Content-SHA256": file.checksumSha256,
        "X-Print-Job-File-Id": file.id,
        "Content-Disposition": `inline; filename="${safeFileName}"; filename*=UTF-8''${encodedFileName}`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error: any) {
    console.error("Download error:", error);
    return NextResponse.json({ error: "Download failed" }, { status: 500 });
  }
}
