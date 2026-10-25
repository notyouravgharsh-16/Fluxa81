import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey, recordJobEvent } from "@/services/connector/connector-service";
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
    const { event, metadata, note, connectorId } = body;

    if (!connectorId) {
      return NextResponse.json({ error: "Missing connectorId" }, { status: 400 });
    }

    if (!event) {
      return NextResponse.json({ error: "Missing event name" }, { status: 400 });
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

    const jobEvent = await recordJobEvent(auth.organization.id, effectiveConnectorId, jobId, event, metadata, note);
    return NextResponse.json({ success: true, event: jobEvent });
  } catch (error: any) {
    console.error("Job event recording error:", error);
    return NextResponse.json({ error: error.message || "Event recording failed" }, { status: 400 });
  }
}
