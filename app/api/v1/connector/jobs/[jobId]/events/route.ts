import { NextRequest, NextResponse } from "next/server";
import {
  verifyOrganizationApiKey,
  recordJobEvent,
  resolveConnectorForApiRequest,
} from "@/services/connector/connector-service";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await params;
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) return NextResponse.json({ error: "Missing API Key" }, { status: 401 });

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });

    const body = await req.json();
    const { event, metadata, note } = body;
    const connectorId =
      (typeof body.connectorId === "string" && body.connectorId.trim()) ||
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      "";

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
    }

    if (!event) {
      return NextResponse.json({ error: "Missing event name" }, { status: 400 });
    }

    const connector = await resolveConnectorForApiRequest(
      auth.organization.id,
      auth.apiKeyId,
      connectorId
    );

    const jobEvent = await recordJobEvent(
      auth.organization.id,
      connector.id,
      jobId,
      event,
      metadata,
      note
    );
    return NextResponse.json({ success: true, event: jobEvent });
  } catch (error: any) {
    const msg = error?.message || "Event recording failed";
    if (
      msg === "CONNECTOR_ORGANIZATION_MISMATCH" ||
      msg === "CONNECTOR_IDENTITY_CONFLICT" ||
      msg === "JOB_CLAIMED_BY_ANOTHER_CONNECTOR"
    ) {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    if (msg === "Job not found") {
      return NextResponse.json({ error: "Job not found", code: "JOB_NOT_FOUND" }, { status: 404 });
    }
    console.error("Job event recording error:", error);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
