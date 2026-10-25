import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/services/auth/session";
import { getMasterDeveloperSession } from "@/services/developer/master-auth";
import { prisma } from "@/database/client";
import { createSignedFileUrl } from "@/services/storage/supabase-storage";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  try {
    const { fileId } = await params;
    if (!fileId) {
      return NextResponse.json({ error: "Missing file ID" }, { status: 400 });
    }

    const session = await getCurrentSession();
    const masterSession = await getMasterDeveloperSession();

    if (!session && !masterSession) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const file = await prisma.printJobFile.findUnique({
      where: { id: fileId },
      include: {
        printJob: {
          include: {
            organization: true,
          },
        },
      },
    });

    if (!file || !file.printJob) {
      return NextResponse.json({ error: "File or print job not found" }, { status: 404 });
    }

    if (!file.storageKey) {
      return NextResponse.json({ error: "Document storage reference missing or file expired" }, { status: 404 });
    }

    // Check retention policy (24h for all jobs)
    const now = new Date();
    const job = file.printJob;
    const hoursSinceCreation = (now.getTime() - new Date(file.createdAt).getTime()) / (1000 * 60 * 60);
    
    if (hoursSinceCreation > 24) {
      const errorMsg = job.status === "COMPLETED" 
        ? "Document has expired and been deleted per retention policy (24h limit)"
        : "Document has expired and been deleted per retention policy (>24h)";
      return NextResponse.json({ error: errorMsg }, { status: 410 });
    }

    // Authorization checks
    if (!masterSession && session?.user) {
      const userId = session.user.id;
      const memberships = session.user.memberships || [];
      const isCustomerOwner = job.customerUserId === userId;
      const isOrganizationMember = memberships.some(
        (m) => m.status === "ACTIVE" && m.organizationId === job.organizationId
      );

      if (!isCustomerOwner && !isOrganizationMember) {
        return NextResponse.json({ error: "Forbidden: You do not have access to this document" }, { status: 403 });
      }
    }

    // Generate short-lived signed URL (60 seconds)
    const signedUrl = await createSignedFileUrl(file.storageKey, 60);

    return NextResponse.json({
      success: true,
      url: signedUrl,
      fileName: file.fileName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
    });
  } catch (error: any) {
    console.error("File preview authorization or generation error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to generate preview URL" },
      { status: 500 }
    );
  }
}
