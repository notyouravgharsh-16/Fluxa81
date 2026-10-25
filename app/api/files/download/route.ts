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

    // 1. Authorization check
    let authorized = false;

    // A. Check for valid signature (Signed URL)
    if (storageKey && expires && signature) {
      const isSignatureValid = verifyStorageSignature(storageKey, parseInt(expires), signature);
      if (isSignatureValid) {
        authorized = true;
      }
    }

    // B. Check for Connector API Key
    if (!authorized) {
      const apiKey = req.headers.get("x-api-key");
      if (apiKey) {
        const auth = await verifyOrganizationApiKey(apiKey);
        if (auth) {
          // If we have an API key, we need to verify the file belongs to this organization
          // We'll proceed to load the file record first.
        }
      }
    }

    // 2. Identify the file record in Prisma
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

    // 3. Retrieve from GridFS
    const bucket = await getGridFSBucket();
    let gridFsId: ObjectId;
    
    try {
      gridFsId = new ObjectId(file.storageKey);
    } catch (e) {
      return NextResponse.json({ error: "Invalid storage key format" }, { status: 500 });
    }

    const downloadStream = bucket.openDownloadStream(gridFsId);

    // Convert the GridFS Node stream to the web stream required by Next.js.
    const webStream = Readable.toWeb(downloadStream) as ReadableStream<Uint8Array>;

    return new NextResponse(webStream, {
      headers: {
        "Content-Type": file.mimeType || "application/octet-stream",
        "Content-Length": file.fileSize.toString(),
        "X-Content-SHA256": file.checksumSha256,
        "X-Print-Job-File-Id": file.id,
        "Content-Disposition": `inline; filename="${file.fileName}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error: any) {
    console.error("Download error:", error);
    return NextResponse.json({ error: "Download failed" }, { status: 500 });
  }
}
