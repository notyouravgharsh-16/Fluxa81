import { NextRequest, NextResponse } from "next/server";
import { 
  verifyOrganizationApiKey, 
  processCompositeHeartbeat, 
  getPendingJobsForOrganization 
} from "@/services/connector/connector-service";
import { resolveRequestOrigin } from "@/services/storage/supabase-storage";

export async function POST(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) return NextResponse.json({ error: "Missing API Key" }, { status: 401 });

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });

    const { organization, apiKeyId } = auth;
    const body = await req.json();
    const headerConnectorId =
      req.headers.get("x-connector-id")?.trim() ||
      req.headers.get("x-terminal-id")?.trim() ||
      undefined;
    const effectiveConnectorId =
      (typeof body.connectorId === "string" && body.connectorId.trim()) ||
      headerConnectorId;
    const baseUrl = resolveRequestOrigin(req);

    // Determine if it's a legacy single-printer heartbeat or a composite one
    if (effectiveConnectorId) {
      // Composite heartbeat
      const connector = await processCompositeHeartbeat(organization.id, apiKeyId, {
        ...body,
        connectorId: effectiveConnectorId,
      });

      // For composite heartbeat, we return jobs for the whole organization scoped to this connector
      const pendingJobs = await getPendingJobsForOrganization(organization.id, connector.id, {
        baseUrl,
      });

      return NextResponse.json({
        success: true,
        connectorStatus: connector.status,
        pendingJobCount: pendingJobs.length,
        jobs: pendingJobs,
      }, { status: 200 });
    } else {
      // Legacy single-printer heartbeat (keep for backward compatibility during transition)
      const { printerHeartbeat, getPendingJobsForPrinter } = await import("@/services/connector/connector-service");
      const printer = await printerHeartbeat(organization.id, body);
      const pendingJobs = await getPendingJobsForPrinter(organization.id, body.macAddress, {
        baseUrl,
      });

      return NextResponse.json({
        success: true,
        status: printer.status,
        pendingJobCount: pendingJobs.length,
        jobs: pendingJobs,
      }, { status: 200 });
    }
  } catch (error: any) {
    const msg = error?.message || "Heartbeat failed";
    if (msg === "CONNECTOR_ORGANIZATION_MISMATCH" || msg === "CONNECTOR_IDENTITY_CONFLICT") {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    if (error?.name === "ZodError" || error instanceof SyntaxError || msg === "Printer not registered") {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    console.error("Connector heartbeat error:", error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
