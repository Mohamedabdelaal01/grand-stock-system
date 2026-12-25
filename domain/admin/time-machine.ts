import { z } from "zod";
import { withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError } from "@/domain/core/errors";
import { requestIdSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { CLOCK_OFFSET_KEY, applyClockOffsetMs, clockOffsetDays, offsetForDay, realNow, timeMachineAllowed } from "@/domain/core/clock";
import { addDays, cairoToday, daysBetween } from "@/domain/contracts/dates";
import { housekeeping } from "@/domain/jobs/housekeeping";

async function dailyJobs(): Promise<{ ok: boolean; counts: Record<string, number> }> {
  try {
    return { ok: true, counts: await housekeeping() };
  } catch {
    return { ok: false, counts: {} };
  }
}

/** The demo's «آلة الزمن» (see domain/core/clock.ts). ADMIN only, demo only. */
export function timeMachineState() {
  const real = cairoToday(realNow());
  const offset = clockOffsetDays();
  return { allowed: timeMachineAllowed(), realToday: real, today: addDays(real, offset), offset };
}

function assertAllowed(actor: Actor) {
  assertCan(actor, "admin.settings", "آلة الزمن للأدمن بس");
  if (!timeMachineAllowed()) throw new ForbiddenError("آلة الزمن في الديمو بس");
}

export const setTodaySchema = z.object({
  requestId: requestIdSchema,
  /** YYYY-MM-DD; null = back to the real day. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "اختار يوم" }).nullable(),
});

/**
 * Make the demo believe today is `day` (never before the real day, at most a year ahead), then run
 * the daily jobs once so reminders and checks of that day fire.
 */
export async function setToday(actor: Actor, raw: z.input<typeof setTodaySchema>) {
  assertAllowed(actor);
  const input = setTodaySchema.parse(raw);
  const real = cairoToday(realNow());
  const days = input.day ? daysBetween(real, input.day) : 0;
  if (days < 0) throw new DomainError("مينفعش ترجع قبل النهارده الحقيقي", "PAST_DAY");
  if (days > 365) throw new DomainError("أقصى حاجة سنة لقدّام", "TOO_FAR");
  const before = clockOffsetDays();
  // A coming day starts at noon (Cairo), so that day's morning reminders run; the real day = no shift.
  const ms = days ? offsetForDay(addDays(real, days)) : 0;
  await withTx(async (tx) => {
    await tx.appSetting.upsert({
      where: { key: CLOCK_OFFSET_KEY },
      create: { key: CLOCK_OFFSET_KEY, value: ms, updatedBy: actor.id },
      update: { value: ms, updatedBy: actor.id },
    });
    await audit(tx, actor, "admin.time_machine", "app_setting", CLOCK_OFFSET_KEY, { offsetDays: before }, { offsetDays: days, today: addDays(real, days) });
  });
  applyClockOffsetMs(ms);
  return { today: addDays(real, days), offset: days, jobs: await dailyJobs() };
}

/** Run the daily jobs (reminders, far-contract reservations, follow-ups) on the demo's today. */
export async function runDailyJobs(actor: Actor) {
  assertAllowed(actor);
  return { today: timeMachineState().today, jobs: await dailyJobs() };
}

