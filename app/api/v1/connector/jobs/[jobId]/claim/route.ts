import { NextRequest, NextResponse } from "next/server";
import {
  verifyOrganizationApiKey,
  claimPrintJob,
  resolveConnectorForApiRequest,
} from "@/services/connector/connector-service";
import { resolveRequestOrigin } from "@/services/storage/supabase-storage";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  let jobId = "";
  let connectorId = "";
  try {
    const resolvedParams = await params;
    jobId = resolvedParams.jobId;
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) return NextResponse.json({ error: "Missing API Key" }, { status: 401 });

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });

    const body = await req.json();
    connectorId =
      (typeof body.connectorId === "string" && body.connectorId.trim()) ||
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      "";
    const printerId = body.printerId;

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
    }

    const connector = await resolveConnectorForApiRequest(
      auth.organization.id,
      auth.apiKeyId,
      connectorId
    );

    const job = await claimPrintJob(
      auth.organization.id,
      connector.id,
      jobId,
      printerId,
      { baseUrl: resolveRequestOrigin(req) }
    );
    return NextResponse.json({ success: true, job });
  } catch (error: any) {
    const msg = error?.message || "Claim failed";
    if (msg === "JOB_ALREADY_CLAIMED") {
      return NextResponse.json(
        { error: "Job already claimed by another connector", code: "CLAIMED" },
        { status: 409 }
      );
    }
    if (msg.startsWith("JOB_TERMINAL_STATE:") || msg.startsWith("JOB_REQUIRES_MANUAL_RECOVERY:") || msg.startsWith("JOB_NOT_RELEASED:")) {
      const code = msg.split(":", 1)[0];
      return NextResponse.json({ error: msg, code }, { status: 409 });
    }
    if (
      msg === "CONNECTOR_ORGANIZATION_MISMATCH" ||
      msg === "CONNECTOR_IDENTITY_CONFLICT" ||
      msg === "CONNECTOR_NOT_ASSIGNED_TO_PRINTER" ||
      msg === "PRINTER_NOT_IN_ORGANIZATION"
    ) {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    if (msg === "Job not found") {
      return NextResponse.json({ error: "Job not found", code: "JOB_NOT_FOUND" }, { status: 404 });
    }
    if (msg.startsWith("BINARY_MISSING")) {
      return NextResponse.json({ error: msg, code: "BINARY_MISSING" }, { status: 410 });
    }
    console.error("Job claim error:", error);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
