import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey, getPendingJobsForOrganization } from "@/services/connector/connector-service";
import { logger } from "@/services/audit/logger";

export async function GET(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) {
      logger.warn("CONNECTOR_REQUEST_REJECTED", { reason: "missing_api_key" });
      return NextResponse.json({ error: "Missing API Key" }, { status: 401 });
    }

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) {
      logger.warn("CONNECTOR_UNAUTHORIZED", { reason: "invalid_api_key" });
      return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });
    }

    const connectorId =
      req.nextUrl.searchParams.get("connectorId")?.trim() ||
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      undefined;

    logger.info("CONNECTOR_POLL_AUTHORIZED", {
      organizationId: auth.organization.id,
      connectorId: connectorId ?? null,
    });

    const jobs = await getPendingJobsForOrganization(auth.organization.id, connectorId);
    return NextResponse.json({ success: true, jobs });
  } catch (error: any) {
    console.error("Connector jobs fetch error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch jobs" }, { status: 400 });
  }
}
