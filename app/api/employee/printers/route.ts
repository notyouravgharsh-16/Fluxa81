import { NextResponse } from "next/server";
import { fetchLivePrintersAction } from "@/app/employee/actions";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await fetchLivePrintersAction();
    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed to fetch live printers" },
      { status: 500 }
    );
  }
}
