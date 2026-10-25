import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey, claimPrintJob } from "@/services/connector/connector-service";
import { prisma } from "@/database/client";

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
    connectorId = body.connectorId;
    const printerId = body.printerId;

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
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

    const job = await claimPrintJob(auth.organization.id, effectiveConnectorId, jobId, printerId);
    return NextResponse.json({ success: true, job });
  } catch (error: any) {
    if (error.message === "JOB_ALREADY_CLAIMED") {
      return NextResponse.json({ error: "Job already claimed by another connector", code: "CLAIMED" }, { status: 409 });
    }
    if (error.message === "No online printers available on this connector to auto-assign") {
      console.warn(`[CLAIM_RECOVERABLE_WAITING] Job ${jobId} waiting on connector ${connectorId}: No online printers available to auto-assign.`);
      return NextResponse.json({ 
        error: "No online printers available on this connector to auto-assign", 
        code: "NO_ONLINE_PRINTERS",
        recoverable: true 
      }, { status: 422 });
    }
    console.error("Job claim error:", error);
    return NextResponse.json({ error: error.message || "Claim failed" }, { status: 400 });
  }
}
