import "server-only";
import { EventEmitter } from "node:events";
import { Client } from "pg";
import { logger } from "@/lib/logger";

/**
 * One dedicated pg connection per server process LISTENs on "app_events".
 * NOTIFY is issued inside the mutating transaction, so Postgres delivers it only after commit.
 */
const g = globalThis as unknown as { __appEvents?: { bus: EventEmitter; started: boolean } };
const state = (g.__appEvents ??= { bus: new EventEmitter(), started: false });
state.bus.setMaxListeners(1000);

async function connect(attempt = 0): Promise<void> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    await client.query("LISTEN app_events");
    client.on("notification", (msg) => {
      if (!msg.payload) return;
      try {
        state.bus.emit("event", JSON.parse(msg.payload));
      } catch {
        /* malformed payloads are ignored */
      }
    });
    const retry = (err?: unknown) => {
      logger.warn({ err }, "realtime listener disconnected, reconnecting");
      client.removeAllListeners();
      client.end().catch(() => undefined);
      setTimeout(() => void connect(0), 2000);
    };
    client.on("error", retry);
    client.on("end", () => retry());
  } catch (err) {
    logger.error({ err }, "realtime listener failed to connect");
    setTimeout(() => void connect(attempt + 1), Math.min(30_000, 1000 * 2 ** attempt));
  }
}

export function appEvents(): EventEmitter {
  if (!state.started) {
    state.started = true;
    void connect();
  }
  return state.bus;
}
