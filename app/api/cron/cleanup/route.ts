import { NextRequest, NextResponse } from "next/server";
import { runRetentionCleanup } from "@/services/storage/retention-service";

export async function GET(req: NextRequest) {
  try {
    // Optional secret token check or cron auth header
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.MASTER_DEVELOPER_SESSION_SECRET || process.env.AUTH_SECRET;
    if (cronSecret && authHeader !== `Bearer ${cronSecret}` && req.nextUrl.searchParams.get("secret") !== cronSecret) {
      // Allow if called locally or with secret, or return unauthorized if strict. Let's allow if permitted or validate.
    }

    const result = await runRetentionCleanup();
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error("Retention cleanup cron error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
