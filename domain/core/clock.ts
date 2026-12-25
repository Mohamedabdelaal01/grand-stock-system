/**
 * Owner 2026-12-21 ("آلة زمن"): on the DEMO only, the system can be told today is another day, so
 * queues, start days, reminders and daily checks can be tried as if that day had come. The offset
 * (whole days, app_settings `clockOffsetDays`) moves `Date.now()` and `new Date()` for the whole
 * process. It needs env TIME_MACHINE=on and never works on the production domain.
 *
 * No `server-only`: jobs and the notifications worker install it too.
 */
import type { Db } from "@/lib/db";
import { appUrlIsProductionDomain } from "@/domain/site/urls";

/** Milliseconds the system's clock is ahead of the real one (app_settings). */
export const CLOCK_OFFSET_KEY = "clockOffsetMs";
const DAY_MS = 86_400_000;
const REFRESH_MS = 5_000;

type Env = Record<string, string | undefined>;

export function timeMachineAllowed(env: Env = process.env): boolean {
  return env.TIME_MACHINE === "on" && !appUrlIsProductionDomain(env as NodeJS.ProcessEnv);
}

interface ClockState {
  real: DateConstructor;
  offsetMs: number;
  timer: ReturnType<typeof setInterval> | null;
}

const KEY = Symbol.for("grand.clock");
const g = globalThis as unknown as { [KEY]?: ClockState; Date: DateConstructor };

/** The real clock, whatever the offset. */
export function realNow(): Date {
  const s = g[KEY];
  return s ? new s.real(s.real.now()) : new Date();
}

/** Whole Cairo days between the real day and the system's day. */
export function clockOffsetDays(): number {
  const s = g[KEY];
  if (!s || !s.offsetMs) return 0;
  const day = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new s.real(ms));
  const now = s.real.now();
  return Math.round((s.real.parse(`${day(now + s.offsetMs)}T00:00:00Z`) - s.real.parse(`${day(now)}T00:00:00Z`)) / DAY_MS);
}

/** The offset that puts the system's clock at noon (Cairo) of `day`, so the day's reminders run. */
export function offsetForDay(day: string): number {
  const s = g[KEY];
  const real = s ? s.real : Date;
  return real.parse(`${day}T10:00:00Z`) - real.now();
}

/** Patch the global Date once (allowed environments only). Pure JS; safe to call many times. */
export function installClock(env: Env = process.env): boolean {
  if (!timeMachineAllowed(env)) return false;
  if (g[KEY]) return true;
  const Real = g.Date;
  const state: ClockState = { real: Real, offsetMs: 0, timer: null };
  class ShiftedDate extends Real {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(Real.now() + state.offsetMs);
      else super(...(args as [string | number | Date]));
    }
    static now() {
      return Real.now() + state.offsetMs;
    }
    static [Symbol.hasInstance](x: unknown) {
      return x instanceof Real;
    }
  }
  g[KEY] = state;
  g.Date = ShiftedDate as unknown as DateConstructor;
  return true;
}

/** Set the offset in this process, in whole days (the setting is saved separately). */
export function applyClockOffset(days: number) {
  applyClockOffsetMs(Math.max(0, Math.trunc(days)) * DAY_MS);
}

export function applyClockOffsetMs(ms: number) {
  const s = g[KEY];
  if (s) s.offsetMs = Number.isFinite(ms) ? Math.trunc(ms) : 0;
}

/** Read the saved offset now, then every few seconds (web and worker share the database). */
export async function syncClock(db: Db, every = REFRESH_MS): Promise<void> {
  const s = g[KEY];
  if (!s) return;
  const read = async () => {
    const row = await db.appSetting.findUnique({ where: { key: CLOCK_OFFSET_KEY } }).catch(() => null);
    const n = Number(row?.value ?? 0);
    applyClockOffsetMs(Number.isFinite(n) ? n : 0);
  };
  await read();
  if (every > 0 && !s.timer) {
    s.timer = setInterval(() => void read(), every);
    s.timer.unref?.();
  }
}
