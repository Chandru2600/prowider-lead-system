import {
  getDatabaseChangeVersion,
  subscribeDashboardUpdates,
} from "@/lib/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DB_CHECK_INTERVAL_MS = 2000;
const HEARTBEAT_INTERVAL_MS = 15000;
const MAX_STREAM_DURATION_MS = 50000; // Clean close before Vercel 60s limit; EventSource auto-reconnects.

export async function GET(req: Request) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastDbVersion = "";

      const sendEvent = (event: string, data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const sendComment = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ${text}\n\n`));
        } catch {
          closed = true;
        }
      };

      // Initial snapshot version from PostgreSQL.
      try {
        lastDbVersion = await getDatabaseChangeVersion();
      } catch {
        lastDbVersion = "0";
      }

      sendEvent("connected", {
        version: lastDbVersion,
        timestamp: new Date().toISOString(),
      });

      // Instant notification for events on the same Node.js process.
      const unsubscribe = subscribeDashboardUpdates((payload) => {
        sendEvent("update", {
          reason: payload.reason,
          version: payload.version,
          timestamp: payload.timestamp,
        });
      });

      // Cross-instance DB fingerprint check so SSE works even across Vercel lambdas.
      const dbTimer = setInterval(async () => {
        if (closed) return;
        try {
          const currentVersion = await getDatabaseChangeVersion();
          if (currentVersion !== lastDbVersion) {
            lastDbVersion = currentVersion;
            sendEvent("update", {
              reason: "db_change",
              version: currentVersion,
              timestamp: new Date().toISOString(),
            });
          }
        } catch {
          // Transient DB errors shouldn't crash the SSE stream.
        }
      }, DB_CHECK_INTERVAL_MS);

      const heartbeatTimer = setInterval(() => {
        sendComment(`keepalive ${Date.now()}`);
      }, HEARTBEAT_INTERVAL_MS);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(dbTimer);
        clearInterval(heartbeatTimer);
        clearTimeout(maxLifeTimer);
        try {
          controller.close();
        } catch {
          // Stream already closed by client.
        }
      };

      const maxLifeTimer = setTimeout(() => {
        sendEvent("reconnect", { reason: "stream_rotation" });
        cleanup();
      }, MAX_STREAM_DURATION_MS);

      req.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
