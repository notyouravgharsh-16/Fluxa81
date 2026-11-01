import { NextRequest, NextResponse } from "next/server";
import { testPrintAction } from "@/app/employee/actions";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ printerId: string }> }
) {
  try {
    const { printerId } = await params;
    const result = await testPrintAction(printerId);
    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to trigger test print" },
      { status: 500 }
    );
  }
}
