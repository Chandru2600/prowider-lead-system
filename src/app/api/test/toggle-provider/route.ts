import { NextRequest, NextResponse } from "next/server";
import { requireTestToolsAuth } from "@/lib/auth";
import { publishDashboardUpdate } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { formatZodErrors, toggleProviderSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = toggleProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", fields: formatZodErrors(parsed.error) },
      { status: 400 }
    );
  }

  try {
    const provider = await prisma.provider.update({
      where: { id: parsed.data.providerId },
      data: { active: parsed.data.active },
      select: { id: true, code: true, name: true, active: true },
    });
    publishDashboardUpdate("provider_toggled");
    return NextResponse.json({ provider });
  } catch (err) {
    console.error("POST /api/test/toggle-provider failed:", err);
    return NextResponse.json(
      { error: "Failed to update provider active status." },
      { status: 500 }
    );
  }
}
