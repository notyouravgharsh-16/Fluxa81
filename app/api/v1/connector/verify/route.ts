import { NextRequest, NextResponse } from "next/server";
import { verifyOrganizationApiKey } from "@/services/connector/connector-service";

export async function POST(req: NextRequest) {
  try {
    const apiKey = req.headers.get("x-api-key");
    if (!apiKey) return NextResponse.json({ error: "Missing API Key" }, { status: 401 });
    
    const auth = await verifyOrganizationApiKey(apiKey);
    if (!auth) return NextResponse.json({ error: "Invalid API Key" }, { status: 401 });
    
    return NextResponse.json({ 
      success: true, 
      organizationName: auth.organization.name,
      organizationId: auth.organization.id
    });
  } catch (error: any) {
    console.error("Connector verify error:", error);
    return NextResponse.json({ error: error.message || "Verification failed" }, { status: 400 });
  }
}
