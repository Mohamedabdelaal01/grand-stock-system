/**
 * Date-only helpers (follow-up 03). Date columns (promised_delivery_date, needed_by,
 * expected_ready_date) are stored as 00:00 UTC of the Cairo calendar day.
 */
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const DAY = 86_400_000;

/** Today's Cairo calendar day as YYYY-MM-DD. */
export function cairoToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(now);
}

/** A YYYY-MM-DD string as the stored Date (00:00 UTC). */
export const dayDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** A stored date-only value back to YYYY-MM-DD. */
export const isoOf = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, n: number): string {
  return isoOf(new Date(dayDate(iso).getTime() + n * DAY));
}

/** Whole days from a to b (b − a), both YYYY-MM-DD. */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayDate(b).getTime() - dayDate(a).getTime()) / DAY);
}

/** "5 يناير" — the wording the screens and notifications use for a date-only value. */
export function dayLabel(d: Date | string): string {
  const x = typeof d === "string" ? dayDate(d) : d;
  return `${x.getUTCDate()} ${MONTHS_AR[x.getUTCMonth()]}`;
}

/** Production "مطلوب قبل" default: promised − buffer, never earlier than today. */
export function defaultNeededBy(promised: string | null, bufferDays: number, today = cairoToday()): string | null {
  if (!promised) return null;
  const d = addDays(promised, -bufferDays);
  return d < today ? today : d;
}

const WEEKDAYS_AR = ["الحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];

/** "الخميس 5 يناير" — weekday and day for factory plans. */
export function weekdayLabel(iso: string): string {
  return `${WEEKDAYS_AR[dayDate(iso).getUTCDay()]} ${dayLabel(iso)}`;
}
