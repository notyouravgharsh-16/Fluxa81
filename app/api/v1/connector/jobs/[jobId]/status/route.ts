import { NextRequest, NextResponse } from "next/server";
import {
  verifyOrganizationApiKey,
  updatePrintJobStatusFromConnector,
  resolveConnectorForApiRequest,
} from "@/services/connector/connector-service";
import { CONNECTOR_MUTABLE_STATUSES, type ConnectorMutableStatus } from "@/services/print-jobs/status-machine";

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
    const {
      status,
      notes,
      printAttemptId,
      spoolerJobId,
      errorStage,
      errorCode,
      completionConfidence,
      idempotencyKey,
    } = body;
    const connectorId =
      (typeof body.connectorId === "string" && body.connectorId.trim()) ||
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      "";

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
    }

    if (!CONNECTOR_MUTABLE_STATUSES.includes(status as ConnectorMutableStatus)) {
      return NextResponse.json({ error: "Invalid status", code: "INVALID_STATUS" }, { status: 400 });
    }

    const connector = await resolveConnectorForApiRequest(
      auth.organization.id,
      auth.apiKeyId,
      connectorId
    );

    const job = await updatePrintJobStatusFromConnector(
      auth.organization.id,
      connector.id,
      jobId,
      status as ConnectorMutableStatus,
      {
        notes,
        printAttemptId,
        spoolerJobId,
        errorStage,
        errorCode,
        completionConfidence,
        idempotencyKey,
      }
    );
    return NextResponse.json({ success: true, job });
  } catch (error: any) {
    const msg = error?.message || "Status update failed";
    if (
      msg === "JOB_CLAIMED_BY_ANOTHER_CONNECTOR" ||
      msg === "CONNECTOR_NOT_ASSIGNED_TO_PRINTER" ||
      msg === "CONNECTOR_ORGANIZATION_MISMATCH" ||
      msg === "CONNECTOR_IDENTITY_CONFLICT"
    ) {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    if (msg === "CONCURRENT_STATUS_CONFLICT" || msg === "CONCURRENT_PRINT_ATTEMPT_CONFLICT") {
      return NextResponse.json({ error: msg, code: msg }, { status: 409 });
    }
    if (msg === "Job not found") {
      return NextResponse.json({ error: "Job not found", code: "JOB_NOT_FOUND" }, { status: 404 });
    }
    if (
      msg.startsWith("INVALID_STATUS_TRANSITION:") ||
      msg.startsWith("TERMINAL_STATE_LOCKED:") ||
      msg.startsWith("INVALID_STATUS:")
    ) {
      const code = msg.split(":", 1)[0];
      return NextResponse.json({ error: msg, code }, { status: 409 });
    }
    console.error("Job status update error:", error);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
