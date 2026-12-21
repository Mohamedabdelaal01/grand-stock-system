import { supplierDivisions } from "@/config/company";
import { addDays } from "@/domain/contracts/dates";

/**
 * Owner 2026-12-21: everything in a contract is in the warehouse `farReserveDays` (3) before the
 * customer's day, and not much earlier — nothing waits on a warehouse shelf for weeks. So work for
 * a far contract (and every «تصنيع» line) gets a start day: the customer's day − the warehouse
 * days − the days it takes to make (the lead days in the admin settings: wood standard, wood custom,
 * upholstery from the supplier). Before that day it takes no factory room. Pure; unit-tested.
 */
export interface StartDaySettings {
  farReserveDays: number;
  leadDaysWoodStandard: number;
  leadDaysWoodCustom: number;
  leadDaysUph: number;
}

export function workStartDay(
  i: { promised: string | null; divisionCode: string; custom: boolean },
  s: StartDaySettings,
): string | null {
  if (!i.promised) return null;
  const uph = (supplierDivisions as readonly string[]).includes(i.divisionCode);
  const lead = uph ? s.leadDaysUph : i.custom ? s.leadDaysWoodCustom : s.leadDaysWoodStandard;
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return addDays(i.promised, -(n(s.farReserveDays) + n(lead)));
}

/** A start day still ahead (after `today`), else null — nothing to wait for. */
export function pendingStart(start: string | null, today: string): string | null {
  return start && start > today ? start : null;
}
