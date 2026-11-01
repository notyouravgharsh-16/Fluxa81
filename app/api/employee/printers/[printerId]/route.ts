import { NextRequest, NextResponse } from "next/server";
import { removePrinterAction } from "@/app/employee/actions";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ printerId: string }> }
) {
  try {
    const { printerId } = await params;
    const result = await removePrinterAction(printerId);
    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to remove printer" },
      { status: 500 }
    );
  }
}
