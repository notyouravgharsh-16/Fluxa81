import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey, getPendingJobsForOrganization } from "@/services/connector/connector-service";

export async function GET(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) {
      console.warn("[TRACE_CONNECTOR_API] CONNECTOR_REQUEST_REJECTED", { reason: "missing_api_key" });
      return NextResponse.json({ error: "Missing API Key" }, { status: 401 });
    }

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) {
      console.warn("[TRACE_CONNECTOR_API] CONNECTOR_UNAUTHORIZED", { reason: "invalid_api_key" });
      return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });
    }

    console.log("[TRACE_CONNECTOR_API] CONNECTOR_AUTHORIZED", { 
      organizationId: auth.organization.id,
      organizationName: auth.organization.name
    });

    const jobs = await getPendingJobsForOrganization(auth.organization.id);
    return NextResponse.json({ success: true, jobs });
  } catch (error: any) {
    console.error("Connector jobs fetch error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch jobs" }, { status: 400 });
  }
}
