import { NotificationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { publishDashboardUpdate } from "@/lib/events";

export interface NotificationDispatchResult {
  notificationId: string;
  providerId: string;
  leadId: string;
  status: NotificationStatus;
  attempts: number;
  error?: string | null;
}

/**
 * Simulates sending an email notification for a single Notification record.
 * Never throws and never touches LeadAssignment rows.
 */
export async function dispatchNotification(
  notificationId: string,
  options?: { forceFailure?: boolean }
): Promise<NotificationDispatchResult> {
  const existing = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      provider: { select: { email: true, name: true } },
      lead: { select: { id: true, customerName: true } },
    },
  });

  if (!existing) {
    throw new Error(`Notification ${notificationId} not found.`);
  }

  if (existing.status === NotificationStatus.SENT) {
    return {
      notificationId: existing.id,
      providerId: existing.providerId,
      leadId: existing.leadId,
      status: existing.status,
      attempts: existing.attempts,
      error: existing.lastError,
    };
  }

  const configuredRate = Number(process.env.NOTIFICATION_FAILURE_RATE ?? "0");
  const failureRate = Number.isFinite(configuredRate)
    ? Math.max(0, Math.min(1, configuredRate))
    : 0;
  const shouldFail =
    options?.forceFailure === true ||
    (options?.forceFailure !== false && failureRate > 0 && Math.random() < failureRate);

  if (shouldFail) {
    const errorMessage = options?.forceFailure
      ? "Simulated SMTP timeout while delivering lead notification."
      : "Transient email gateway error (503 Service Unavailable).";
    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: NotificationStatus.FAILED,
        attempts: { increment: 1 },
        lastError: errorMessage,
      },
    });
    return {
      notificationId: updated.id,
      providerId: updated.providerId,
      leadId: updated.leadId,
      status: updated.status,
      attempts: updated.attempts,
      error: updated.lastError,
    };
  }

  // Successful simulated email delivery.
  const updated = await prisma.notification.update({
    where: { id: existing.id },
    data: {
      status: NotificationStatus.SENT,
      attempts: { increment: 1 },
      lastError: null,
      sentAt: new Date(),
    },
  });

  return {
    notificationId: updated.id,
    providerId: updated.providerId,
    leadId: updated.leadId,
    status: updated.status,
    attempts: updated.attempts,
    error: null,
  };
}

export async function dispatchNotificationsForLead(
  leadId: string,
  options?: { forceFailure?: boolean }
): Promise<NotificationDispatchResult[]> {
  const notifications = await prisma.notification.findMany({
    where: {
      leadId,
      status: { in: [NotificationStatus.PENDING, NotificationStatus.FAILED] },
    },
    orderBy: { createdAt: "asc" },
  });

  const results: NotificationDispatchResult[] = [];
  for (const notif of notifications) {
    try {
      results.push(
        await dispatchNotification(notif.id, {
          forceFailure: options?.forceFailure,
        })
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown notification error.";
      results.push({
        notificationId: notif.id,
        providerId: notif.providerId,
        leadId: notif.leadId,
        status: NotificationStatus.FAILED,
        attempts: notif.attempts + 1,
        error: message,
      });
    }
  }

  if (results.length > 0) {
    publishDashboardUpdate("notifications_dispatched");
  }
  return results;
}

export async function retryFailedNotifications(): Promise<{
  attempted: number;
  sent: number;
  failed: number;
  results: NotificationDispatchResult[];
}> {
  const pendingOrFailed = await prisma.notification.findMany({
    where: {
      status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] },
    },
    orderBy: { createdAt: "asc" },
  });

  const results: NotificationDispatchResult[] = [];
  for (const notif of pendingOrFailed) {
    // Pass forceFailure: false so explicit retry succeeds cleanly in demos/tests.
    results.push(await dispatchNotification(notif.id, { forceFailure: false }));
  }

  const sent = results.filter((r) => r.status === NotificationStatus.SENT).length;
  const failed = results.length - sent;

  if (results.length > 0) {
    publishDashboardUpdate("notifications_retried");
  }

  return {
    attempted: results.length,
    sent,
    failed,
    results,
  };
}
