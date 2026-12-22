import { EventEmitter } from "events";
import { prisma } from "@/lib/prisma";

export interface DashboardEventPayload {
  type: "update";
  reason: string;
  version: string;
  timestamp: string;
}

const globalForEvents = globalThis as unknown as {
  prowiderEmitter: EventEmitter | undefined;
};

function getEmitter(): EventEmitter {
  if (!globalForEvents.prowiderEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(100);
    globalForEvents.prowiderEmitter = emitter;
  }
  return globalForEvents.prowiderEmitter;
}

export function publishDashboardUpdate(reason: string): void {
  const payload: DashboardEventPayload = {
    type: "update",
    reason,
    version: `${Date.now()}`,
    timestamp: new Date().toISOString(),
  };
  getEmitter().emit("dashboard-update", payload);
}

export function subscribeDashboardUpdates(
  listener: (payload: DashboardEventPayload) => void
): () => void {
  const emitter = getEmitter();
  emitter.on("dashboard-update", listener);
  return () => {
    emitter.off("dashboard-update", listener);
  };
}

/**
 * Computes a lightweight PostgreSQL fingerprint so SSE streams detect changes
 * even across separate Vercel serverless invocations (no Redis required).
 */
export async function getDatabaseChangeVersion(): Promise<string> {
  const [row] = await prisma.$queryRaw<Array<{ version: string }>>`
    SELECT concat_ws(
      ':',
      (SELECT count(*) FROM "Lead"),
      (SELECT coalesce(extract(epoch from max("updatedAt"))::text, '0') FROM "Lead"),
      (SELECT count(*) FROM "LeadAssignment"),
      (SELECT coalesce(sum("leadsReceived")::text, '0') FROM "Provider"),
      (SELECT coalesce(extract(epoch from max("updatedAt"))::text, '0') FROM "Provider"),
      (SELECT coalesce(extract(epoch from max("updatedAt"))::text, '0') FROM "Notification"),
      (SELECT count(*) FROM "Payment"),
      (SELECT coalesce(extract(epoch from max("updatedAt"))::text, '0') FROM "Payment")
    ) AS version
  `;
  return row?.version ?? "0";
}
