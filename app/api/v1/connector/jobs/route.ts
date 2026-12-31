import { NextRequest, NextResponse } from "next/server";
import {
  verifyOrganizationApiKey,
  getPendingJobsForOrganization,
  resolveConnectorForApiRequest,
} from "@/services/connector/connector-service";
import { logger } from "@/services/audit/logger";
import { resolveRequestOrigin } from "@/services/storage/supabase-storage";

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

    const rawConnectorId =
      req.nextUrl.searchParams.get("connectorId")?.trim() ||
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      undefined;

    let verifiedConnectorId: string | undefined;
    if (rawConnectorId) {
      const connector = await resolveConnectorForApiRequest(
        auth.organization.id,
        auth.apiKeyId,
        rawConnectorId
      );
      verifiedConnectorId = connector.id;
    }

    logger.info("CONNECTOR_POLL_AUTHORIZED", {
      organizationId: auth.organization.id,
      connectorId: verifiedConnectorId ?? null,
    });

    const jobs = await getPendingJobsForOrganization(
      auth.organization.id,
      verifiedConnectorId,
      { baseUrl: resolveRequestOrigin(req) }
    );
    return NextResponse.json({ success: true, jobs });
  } catch (error: any) {
    const msg = error?.message || "Failed to fetch jobs";
    if (msg === "CONNECTOR_ORGANIZATION_MISMATCH" || msg === "CONNECTOR_IDENTITY_CONFLICT") {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    console.error("Connector jobs fetch error:", error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
