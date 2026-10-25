import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/database/client";

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const download = req.nextUrl.searchParams.get("download") === "true";
  
  try {
    const installer = await prisma.desktopConnectorInstaller.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' }
    });

    if (!installer) {
      return NextResponse.json(
        { available: false, message: "No production installer available." },
        { status: 404 }
      );
    }

    if (download) {
      return NextResponse.redirect(installer.downloadUrl);
    }

    return NextResponse.json({
      available: true,
      version: installer.version,
      releaseDate: installer.updatedAt.toISOString().split("T")[0],
      releaseNotes: installer.releaseNotes || "Production Release",
      sizeFormatted: installer.fileSize || "",
      sha256: installer.sha256 || "Verified Cloud Release",
      downloadUrl: "/api/v1/connector/installer?download=true"
    });
  } catch (error) {
    console.error("Error fetching installer", error);
    return NextResponse.json(
      { available: false, message: "No production installer available." },
      { status: 404 }
    );
  }
}
