import { NextRequest, NextResponse } from "next/server";
import { runRetentionCleanup } from "@/services/storage/retention-service";
import { prisma } from "@/database/client";
import { detectStuckJobs } from "@/services/connector/connector-service";

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET || process.env.MASTER_DEVELOPER_SESSION_SECRET || process.env.AUTH_SECRET;
    if (cronSecret) {
      const tokenMatches =
        authHeader === `Bearer ${cronSecret}` ||
        req.nextUrl.searchParams.get("secret") === cronSecret;
      if (!tokenMatches) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
      }
    }

    const result = await runRetentionCleanup();

    const activeOrgs = await prisma.organization.findMany({
      where: { status: "ACTIVE", deletedAt: null },
      select: { id: true },
    });

    let recoveredOrStuckCount = 0;
    for (const org of activeOrgs) {
      const stuck = await detectStuckJobs(org.id);
      recoveredOrStuckCount += stuck.length;
    }

    return NextResponse.json({
      success: true,
      ...result,
      recoveredOrStuckCount,
    });
  } catch (error: any) {
    console.error("Retention cleanup cron error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
