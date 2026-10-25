import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey, updatePrintJobStatusFromConnector } from "@/services/connector/connector-service";
import { prisma } from "@/database/client";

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
    const { status, notes, connectorId, printAttemptId, spoolerJobId, errorStage, errorCode } = body;

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
    }

    const allowedStatuses = ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING", "COMPLETED", "FAILED"];
    if (!allowedStatuses.includes(status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    // Resolve canonical connector ID for this authenticated terminal
    const canonicalConnector = await prisma.connector.findFirst({
      where: {
        organizationId: auth.organization.id,
        OR: [
          { apiKeyId: auth.apiKeyId },
          { id: connectorId },
        ],
      },
    });
    const effectiveConnectorId = canonicalConnector ? canonicalConnector.id : connectorId;

    const job = await updatePrintJobStatusFromConnector(auth.organization.id, effectiveConnectorId, jobId, status, {
        notes,
        printAttemptId,
        spoolerJobId,
        errorStage,
        errorCode
    });
    return NextResponse.json({ success: true, job });
  } catch (error: any) {
    console.error("Job status update error:", error);
    return NextResponse.json({ error: error.message || "Status update failed" }, { status: 400 });
  }
}
