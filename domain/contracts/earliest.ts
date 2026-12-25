import { addDays } from "@/domain/contracts/dates";

/**
 * Owner 2026-12-19 (DECISIONS 101): the salesperson does not pick the delivery date freely. The
 * contract form shows the earliest day we can deliver and refuses anything before it.
 *
 * - Everything held from stock: the next day.
 * - A short piece: today + its factory days (wood standard 7, wood custom colour 15, upholstery 10,
 *   all in الإعدادات).
 * - A division with a daily limit: never before the day after its queue would finish the pieces.
 * - A «تصنيع» line (DECISIONS 119, made by the old system): the whole contract waits
 *   `outsideMadeDays` (30).
 * - An upholstery supplier with a weekly limit (DECISIONS 125): never before the day after he
 *   would finish the pieces behind what he has and what waits for him.
 * The contract takes the latest of these. Pure, so the form and the service agree (unit-tested).
 */
export interface LeadSettings {
  leadDaysWoodStandard: number;
  leadDaysWoodCustom: number;
  leadDaysUph: number;
}

export function leadDays(settings: LeadSettings, divisionCode: string, custom: boolean): number {
  if (divisionCode === "UPH") return settings.leadDaysUph;
  return custom ? settings.leadDaysWoodCustom : settings.leadDaysWoodStandard;
}

export interface EarliestWait {
  /** What waits, for the sentence on screen: "انتريه نايت" / "غرفة نوم كوين لون خاص". */
  label: string;
  divisionCode: string;
  custom: boolean;
  days: number;
}

export interface EarliestDelivery {
  /** YYYY-MM-DD, the first day the salesperson may promise. */
  day: string;
  /** The wait that decides the day (null = everything is in stock). */
  longest: EarliestWait | null;
  /** The day after the factory queue finishes, when it is later than the factory days. */
  queueDay: string | null;
  /** The supplier whose load decides the day (the day after `readyDay`, when he would finish). */
  supplier: { name: string; readyDay: string } | null;
}

/** The wait's label when a «تصنيع» line decides the day. */
export const OUTSIDE_MADE_LABEL = "التصنيع الخاص";
/** A displayed piece made again for the customer (owner 2026-12-21). */
export const DISPLAY_REMAKE_LABEL = "المعروض اللي بيتعمل جديد";

export function earliestDelivery(input: {
  today: string;
  settings: LeadSettings;
  short: { label: string; divisionCode: string; custom: boolean }[];
  /** Per division with a daily limit: the day its queue would finish the short pieces. */
  queueReadyDays?: string[];
  /** DECISIONS 119: the contract has a «تصنيع» line; days it takes (null = none). */
  outsideMadeDays?: number | null;
  /** The label of that wait (a displayed piece made again waits less). */
  outsideLabel?: string;
  /** Per upholstery supplier with a weekly limit: the day he would finish the short pieces. */
  supplierReadyDays?: { supplier: string; day: string }[];
}): EarliestDelivery {
  let day = addDays(input.today, 1);
  let longest: EarliestWait | null = null;
  if (input.outsideMadeDays !== null && input.outsideMadeDays !== undefined) {
    const days = Math.max(0, input.outsideMadeDays);
    longest = { label: input.outsideLabel ?? OUTSIDE_MADE_LABEL, divisionCode: "", custom: true, days };
    const d = addDays(input.today, Math.max(1, days));
    if (d > day) day = d;
  }
  for (const s of input.short) {
    const days = leadDays(input.settings, s.divisionCode, s.custom);
    const d = addDays(input.today, Math.max(1, days));
    if (!longest || days > longest.days) longest = { ...s, days };
    if (d > day) day = d;
  }
  let queueDay: string | null = null;
  for (const r of input.queueReadyDays ?? []) {
    const d = addDays(r, 1);
    if (d > day) {
      day = d;
      queueDay = d;
    }
  }
  let supplier: EarliestDelivery["supplier"] = null;
  for (const r of input.supplierReadyDays ?? []) {
    const d = addDays(r.day, 1);
    if (d > day) {
      day = d;
      supplier = { name: r.supplier, readyDay: r.day };
    }
  }
  return { day, longest, queueDay, supplier };
}
