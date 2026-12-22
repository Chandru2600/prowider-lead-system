import { NextResponse } from "next/server";
import { LeadStatus, NotificationStatus } from "@prisma/client";
import { requireTestToolsAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const authErr = await requireTestToolsAuth();
  if (authErr) return authErr;

  try {
    const [
      pendingLeads,
      failedNotifications,
      providers,
      cursors,
      recentPayments,
      recentWebhooks,
    ] = await Promise.all([
      prisma.lead.findMany({
        where: { status: LeadStatus.PENDING_ALLOCATION },
        orderBy: { createdAt: "asc" },
        include: { service: { select: { id: true, code: true, name: true } } },
      }),
      prisma.notification.findMany({
        where: { status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] } },
        orderBy: { updatedAt: "desc" },
        take: 50,
        include: {
          provider: { select: { name: true, email: true } },
          lead: { select: { customerName: true, mobile: true, service: { select: { name: true } } } },
        },
      }),
      prisma.provider.findMany({
        orderBy: { code: "asc" },
        include: {
          providerServices: {
            include: { service: { select: { name: true, code: true } } },
          },
          _count: { select: { leadAssignments: true } },
        },
      }),
      prisma.allocationCursor.findMany({
        include: { service: { select: { code: true, name: true } } },
        orderBy: { service: { code: "asc" } },
      }),
      prisma.payment.findMany({
        orderBy: { createdAt: "desc" },
        take: 15,
        include: {
          provider: { select: { id: true, code: true, name: true } },
          events: { orderBy: { createdAt: "desc" }, take: 5 },
        },
      }),
      prisma.webhookEvent.findMany({
        orderBy: { receivedAt: "desc" },
        take: 20,
      }),
    ]);

    return NextResponse.json({
      pendingLeads: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobile: l.mobile,
        city: l.city,
        service: l.service,
        pendingReason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
      })),
      failedNotifications: failedNotifications.map((n) => ({
        id: n.id,
        leadId: n.leadId,
        providerName: n.provider.name,
        providerEmail: n.provider.email,
        customerName: n.lead.customerName,
        serviceName: n.lead.service.name,
        status: n.status,
        attempts: n.attempts,
        lastError: n.lastError,
        updatedAt: n.updatedAt.toISOString(),
      })),
      providers: providers.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        active: p.active,
        subscriptionStatus: p.subscriptionStatus,
        monthlyQuota: p.monthlyQuota,
        leadsReceived: p.leadsReceived,
        remainingQuota: Math.max(0, p.monthlyQuota - p.leadsReceived),
        totalHistoricalLeads: p._count.leadAssignments,
        services: p.providerServices
          .map((ps) => ({ name: ps.service.name, isMandatory: ps.isMandatory }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      })),
      cursors: cursors.map((c) => ({
        serviceCode: c.service.code,
        serviceName: c.service.name,
        poolProviderCodes: c.poolProviderCodes,
        lastIndex: c.lastIndex,
        updatedAt: c.updatedAt.toISOString(),
      })),
      recentPayments: recentPayments.map((p) => ({
        id: p.id,
        providerId: p.providerId,
        providerName: p.provider.name,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        failureReason: p.failureReason,
        createdAt: p.createdAt.toISOString(),
        events: p.events.map((e) => ({
          eventId: e.eventId,
          eventType: e.eventType,
          createdAt: e.createdAt.toISOString(),
        })),
      })),
      recentWebhooks: recentWebhooks.map((w) => ({
        id: w.id,
        eventId: w.eventId ?? w.rawEventId,
        eventType: w.eventType,
        signatureValid: w.signatureValid,
        processingStatus: w.processingStatus,
        httpStatus: w.httpStatus,
        errorMessage: w.errorMessage,
        receivedAt: w.receivedAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error("GET /api/test/pending failed:", err);
    return NextResponse.json(
      { error: "Failed to load diagnostic state." },
      { status: 500 }
    );
  }
}
