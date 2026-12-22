import { NextResponse } from "next/server";
import { requireTestToolsAuth } from "@/lib/auth";
import { retryFailedNotifications } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  try {
    const summary = await retryFailedNotifications();
    return NextResponse.json(summary);
  } catch (err) {
    console.error("POST /api/test/retry-notifications failed:", err);
    return NextResponse.json(
      { error: "Failed to retry notifications." },
      { status: 500 }
    );
  }
}
