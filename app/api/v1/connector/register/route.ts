import { NextRequest, NextResponse } from "next/server";
import {
  verifyOrganizationApiKey,
  registerPrinter,
  resolveConnectorForApiRequest,
} from "@/services/connector/connector-service";

export async function POST(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) return NextResponse.json({ error: "Missing API Key" }, { status: 401 });

    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });

    const body = await req.json();
    const headerConnectorId =
      req.headers.get("x-connector-id")?.trim() || req.headers.get("x-terminal-id")?.trim();
    const rawConnectorId =
      typeof body?.connectorId === "string" && body.connectorId.trim()
        ? body.connectorId.trim()
        : headerConnectorId;

    let resolvedConnectorId: string | undefined;
    if (rawConnectorId) {
      const connector = await resolveConnectorForApiRequest(
        auth.organization.id,
        auth.apiKeyId,
        rawConnectorId
      );
      resolvedConnectorId = connector.id;
    }

    const printer = await registerPrinter(auth.organization.id, {
      ...body,
      ...(resolvedConnectorId ? { connectorId: resolvedConnectorId } : {}),
    });

    return NextResponse.json({ success: true, printer });
  } catch (error: any) {
    const msg = error?.message || "Registration failed";
    if (msg === "CONNECTOR_ORGANIZATION_MISMATCH" || msg === "CONNECTOR_IDENTITY_CONFLICT") {
      return NextResponse.json({ error: msg, code: msg }, { status: 403 });
    }
    console.error("Connector registration error:", error);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
