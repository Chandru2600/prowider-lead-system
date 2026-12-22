import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, NotificationStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const url = req.nextUrl;
    const search = (url.searchParams.get("search") ?? "").trim();
    const serviceFilter = (url.searchParams.get("service") ?? "").trim();
    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    const pageSizeRaw = Number(url.searchParams.get("pageSize") ?? "5");

    const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
    const pageSize =
      Number.isInteger(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 50
        ? pageSizeRaw
        : 5;

    const leadWhere: Prisma.LeadWhereInput = {};
    if (serviceFilter && serviceFilter !== "ALL") {
      leadWhere.service = {
        OR: [{ id: serviceFilter }, { code: serviceFilter }],
      };
    }
    if (search) {
      leadWhere.OR = [
        { customerName: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }

    const [
      services,
      providers,
      totalLeads,
      allocatedLeads,
      pendingLeads,
      failedNotifications,
    ] = await Promise.all([
      prisma.service.findMany({
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true },
      }),
      prisma.provider.findMany({
        orderBy: { code: "asc" },
        include: {
          providerServices: {
            include: {
              service: { select: { id: true, code: true, name: true } },
            },
          },
          _count: { select: { leadAssignments: true } },
        },
      }),
      prisma.lead.count(),
      prisma.lead.count({ where: { status: LeadStatus.ALLOCATED } }),
      prisma.lead.count({ where: { status: LeadStatus.PENDING_ALLOCATION } }),
      prisma.notification.count({ where: { status: NotificationStatus.FAILED } }),
    ]);

    const providerData = await Promise.all(
      providers.map(async (p) => {
        const assignmentWhere: Prisma.LeadAssignmentWhereInput = {
          providerId: p.id,
          ...(Object.keys(leadWhere).length > 0 ? { lead: leadWhere } : {}),
        };

        const [filteredCount, assignments] = await Promise.all([
          prisma.leadAssignment.count({ where: assignmentWhere }),
          prisma.leadAssignment.findMany({
            where: assignmentWhere,
            orderBy: { assignedAt: "desc" },
            skip: (page - 1) * pageSize,
            take: pageSize,
            include: {
              lead: {
                include: {
                  service: { select: { id: true, code: true, name: true } },
                  notifications: {
                    where: { providerId: p.id },
                    select: { status: true, attempts: true, lastError: true, sentAt: true },
                    take: 1,
                  },
                },
              },
            },
          }),
        ]);

        const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));

        return {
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
          quotaPeriodStart: p.quotaPeriodStart.toISOString(),
          services: p.providerServices
            .map((ps) => ({
              id: ps.service.id,
              code: ps.service.code,
              name: ps.service.name,
              isMandatory: ps.isMandatory,
            }))
            .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
          pagination: {
            page,
            pageSize,
            totalItems: filteredCount,
            totalPages,
          },
          leads: assignments.map((a) => ({
            assignmentId: a.id,
            leadId: a.lead.id,
            isMandatory: a.isMandatory,
            assignedAt: a.assignedAt.toISOString(),
            customerName: a.lead.customerName,
            mobile: a.lead.mobile,
            city: a.lead.city,
            description: a.lead.description,
            service: a.lead.service,
            notification: a.lead.notifications[0]
              ? {
                  status: a.lead.notifications[0].status,
                  attempts: a.lead.notifications[0].attempts,
                  lastError: a.lead.notifications[0].lastError,
                  sentAt: a.lead.notifications[0].sentAt?.toISOString() ?? null,
                }
              : null,
          })),
        };
      })
    );

    return NextResponse.json({
      updatedAt: new Date().toISOString(),
      summary: {
        totalLeads,
        allocatedLeads,
        pendingLeads,
        failedNotifications,
        activeProviders: providers.filter((p) => p.active).length,
        totalProviders: providers.length,
      },
      services,
      providers: providerData,
    });
  } catch (err) {
    console.error("GET /api/dashboard failed:", err);
    return NextResponse.json(
      { error: "Failed to load dashboard data." },
      { status: 500 }
    );
  }
}
