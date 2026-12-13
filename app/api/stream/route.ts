import { getSessionUser } from "@/lib/auth/session";
import { appEvents } from "@/lib/realtime/listener";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Ev {
  type: string;
  ids?: string[];
  branchId?: string | null;
  userIds?: string[];
}

/** SSE: forwards committed app events. Pings every 25s; closes after 10 min (client reconnects). */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return new Response("unauthorized", { status: 401 });
  const bus = appEvents();
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (s: string) => {
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          cleanup();
        }
      };
      const onEvent = (e: Ev) => {
        // Notification events are private: only forward to their recipients.
        if (e.type === "notification" && !(e.userIds ?? []).includes(user.id)) return;
        send(`event: app\ndata: ${JSON.stringify({ type: e.type, ids: e.ids ?? [] })}\n\n`);
      };
      bus.on("event", onEvent);
      send(`retry: 3000\n: connected\n\n`);
      const ping = setInterval(() => send(`: ping\n\n`), 25_000);
      const close = setTimeout(() => cleanup(), 10 * 60_000);
      cleanup = () => {
        clearInterval(ping);
        clearTimeout(close);
        bus.off("event", onEvent);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", () => cleanup());
    },
    cancel() {
      cleanup();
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
