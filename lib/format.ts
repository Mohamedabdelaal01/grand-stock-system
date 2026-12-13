import { formatInTimeZone } from "date-fns-tz";
import { settings } from "@/config/company";

/** R16: store UTC, display Africa/Cairo. Numbers per DIGITS (latin by default). */
export const TZ = settings.timezone;
type Digits = "latin" | "arabic-indic";

const toArabicIndic = (s: string) => s.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!);

export function digits(s: string, mode: Digits = settings.digits): string {
  return mode === "arabic-indic" ? toArabicIndic(s) : s;
}

export function formatNumber(n: number, mode: Digits = settings.digits): string {
  const s = new Intl.NumberFormat("en-US").format(n);
  return mode === "arabic-indic" ? toArabicIndic(s).replace(/,/g, "٬") : s;
}

type D = Date | string | number | null | undefined;
const asDate = (d: D) => (d == null ? null : d instanceof Date ? d : new Date(d));

export function formatDate(d: D, mode: Digits = settings.digits): string {
  const x = asDate(d);
  return x ? digits(formatInTimeZone(x, TZ, "yyyy/MM/dd"), mode) : "—";
}

export function formatDateTime(d: D, mode: Digits = settings.digits): string {
  const x = asDate(d);
  return x ? digits(formatInTimeZone(x, TZ, "yyyy/MM/dd HH:mm"), mode) : "—";
}

export function formatTime(d: D, mode: Digits = settings.digits): string {
  const x = asDate(d);
  return x ? digits(formatInTimeZone(x, TZ, "HH:mm"), mode) : "—";
}

/** Date-only values (needed_by, expected_ready_date) are stored at 00:00 UTC. */
export function formatDay(d: D, mode: Digits = settings.digits): string {
  const x = asDate(d);
  return x ? digits(formatInTimeZone(x, "UTC", "yyyy/MM/dd"), mode) : "—";
}

export function isoDay(d: D): string {
  const x = asDate(d);
  return x ? formatInTimeZone(x, "UTC", "yyyy-MM-dd") : "";
}

/** "منذ 3 ساعات" style relative time in plain Egyptian Arabic. */
export function timeAgo(d: D, now = new Date(), mode: Digits = settings.digits): string {
  const x = asDate(d);
  if (!x) return "—";
  const mins = Math.round((now.getTime() - x.getTime()) / 60000);
  if (mins < 1) return "دلوقتي";
  if (mins < 60) return digits(`من ${mins} دقيقة`, mode);
  const h = Math.floor(mins / 60);
  if (h < 24) return digits(`من ${h} ساعة`, mode);
  const days = Math.floor(h / 24);
  return digits(`من ${days} يوم`, mode);
}

/** "فاضل 5 ساعات" countdown; "خلصت" when past. */
export function countdown(until: D, now = new Date(), mode: Digits = settings.digits): string {
  const x = asDate(until);
  if (!x) return "—";
  const mins = Math.round((x.getTime() - now.getTime()) / 60000);
  if (mins <= 0) return "المهلة خلصت";
  if (mins < 60) return digits(`فاضل ${mins} دقيقة`, mode);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return digits(`فاضل ${h} ساعة${m ? ` و${m} دقيقة` : ""}`, mode);
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} كيلو`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} ميجا`;
  return `${(n / 1024 ** 3).toFixed(2)} جيجا`;
}
