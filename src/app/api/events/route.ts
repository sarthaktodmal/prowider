import { NextRequest } from "next/server";
import { getEventVersion, subscribeDashboardUpdates } from "@/lib/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();
  let lastVersion = -1;
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) unsubscribe();
        if (pollTimer) clearInterval(pollTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const send = (event: string, data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          cleanup();
        }
      };

      req.signal.addEventListener("abort", cleanup);

      try {
        lastVersion = await getEventVersion();
      } catch {
        lastVersion = 0;
      }

      send("connected", { version: lastVersion });

      unsubscribe = subscribeDashboardUpdates((payload) => {
        if (payload.version > lastVersion) {
          lastVersion = payload.version;
          send("update", payload);
        }
      });

      // check db version every 2s for updates from other instances
      pollTimer = setInterval(async () => {
        if (closed) return;
        try {
          const current = await getEventVersion();
          if (current > lastVersion) {
            lastVersion = current;
            send("update", {
              reason: "db_change",
              version: current,
              at: new Date().toISOString(),
            });
          }
        } catch {
          // ignore transient db errors
        }
      }, 2000);

      heartbeatTimer = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          cleanup();
        }
      }, 15_000);
    },
    cancel() {
      closed = true;
      if (unsubscribe) unsubscribe();
      if (pollTimer) clearInterval(pollTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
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
