import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [services, providers] = await Promise.all([
      prisma.service.findMany({
        orderBy: { code: "asc" },
        include: {
          allocationCursor: {
            select: { lastIndex: true, poolProviderCodes: true, updatedAt: true },
          },
          providerServices: {
            include: { provider: { select: { id: true, code: true, name: true } } },
          },
        },
      }),
      prisma.provider.findMany({
        orderBy: { code: "asc" },
        include: {
          providerServices: {
            include: { service: { select: { id: true, code: true, name: true } } },
          },
          _count: { select: { leadAssignments: true } },
        },
      }),
    ]);

    return NextResponse.json({
      services: services.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        description: s.description,
        mandatoryProviders: s.providerServices
          .filter((ps) => ps.isMandatory)
          .map((ps) => ps.provider)
          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
        optionalProviders: s.providerServices
          .filter((ps) => !ps.isMandatory)
          .map((ps) => ps.provider)
          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
        cursor: s.allocationCursor,
      })),
      providers: providers.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        email: p.email,
        active: p.active,
        subscriptionStatus: p.subscriptionStatus,
        monthlyQuota: p.monthlyQuota,
        leadsReceived: p.leadsReceived,
        remainingQuota: Math.max(0, p.monthlyQuota - p.leadsReceived),
        totalHistoricalLeads: p._count.leadAssignments,
        services: p.providerServices
          .map((ps) => ({
            id: ps.service.id,
            code: ps.service.code,
            name: ps.service.name,
            isMandatory: ps.isMandatory,
          }))
          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
      })),
    });
  } catch (err) {
    console.error("GET /api/providers failed:", err);
    return NextResponse.json(
      { error: "Failed to load providers and services." },
      { status: 500 }
    );
  }
}
