import { NextResponse } from "next/server";
import { requireTestToolsAuth } from "@/lib/auth";
import { retryPendingAllocations } from "@/lib/allocator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  try {
    const summary = await retryPendingAllocations();
    return NextResponse.json(summary);
  } catch (err) {
    console.error("POST /api/test/retry-allocations failed:", err);
    return NextResponse.json(
      { error: "Failed to retry pending allocations." },
      { status: 500 }
    );
  }
}
