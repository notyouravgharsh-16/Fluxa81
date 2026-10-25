import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/database/client";
import { requireMasterDeveloper } from "@/services/developer/platform-authorization";

export async function GET(req: NextRequest) {
  try {
    await requireMasterDeveloper({ api: true });
    const installer = await prisma.desktopConnectorInstaller.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' }
    });
    return NextResponse.json(installer || null);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireMasterDeveloper({ api: true });
    
    const body = await req.json();
    const { downloadUrl, version, fileSize, releaseNotes, sha256 } = body;

    if (!downloadUrl) {
      return NextResponse.json({ error: "Download URL is required" }, { status: 400 });
    }

    try {
      new URL(downloadUrl);
    } catch {
      return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
    }
    
    if (!downloadUrl.startsWith("https://")) {
      return NextResponse.json({ error: "URL must use HTTPS" }, { status: 400 });
    }

    // Deactivate previous active installers
    await prisma.desktopConnectorInstaller.updateMany({
      where: { isActive: true },
      data: { isActive: false }
    });

    const installer = await prisma.desktopConnectorInstaller.create({
      data: {
        downloadUrl,
        version: version || "1.0.0",
        fileSize,
        releaseNotes,
        sha256,
        isActive: true
      }
    });

    return NextResponse.json(installer);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
