/**
 * Quiet hours and Cairo clock math (follow-up 02, Section 6). "00:30-10:30" in Africa/Cairo:
 * non-urgent messages created inside the window wait until it ends. Windows may cross midnight
 * ("22:00-07:00").
 */
const TZ = "Africa/Cairo";

export function cairoParts(d: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), min: get("minute"), s: get("second") };
}

/** YYYY-MM-DD in Cairo. */
export function cairoDate(d: Date): string {
  const p = cairoParts(d);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** First instant of the Cairo calendar month containing d. */
export function cairoMonthStart(d: Date): Date {
  const p = cairoParts(d);
  return cairoWallToUtc(p.y, p.m, 1, 0, 0);
}

/** Convert a Cairo wall-clock time to a UTC Date (handles DST by checking the offset twice). */
export function cairoWallToUtc(y: number, m: number, d: number, h: number, min: number): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const offset = (t: number) => {
    const p = cairoParts(new Date(t));
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - t;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t);
}

export function parseHm(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) throw new Error(`وقت غلط: ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function parseWindow(spec: string): { start: number; end: number } | null {
  if (!spec || spec.trim() === "" || spec.trim() === "off") return null;
  const [a, b] = spec.split("-");
  if (!a || !b) throw new Error(`QUIET_HOURS غلط: ${spec}`);
  return { start: parseHm(a), end: parseHm(b) };
}

const minuteOfDay = (d: Date) => {
  const p = cairoParts(d);
  return p.h * 60 + p.min;
};

export function inQuietHours(d: Date, spec: string): boolean {
  const w = parseWindow(spec);
  if (!w || w.start === w.end) return false;
  const t = minuteOfDay(d);
  return w.start < w.end ? t >= w.start && t < w.end : t >= w.start || t < w.end;
}

/** When the quiet window containing d ends (d itself if it is not inside one). */
export function quietEnd(d: Date, spec: string): Date {
  const w = parseWindow(spec);
  if (!w || !inQuietHours(d, spec)) return d;
  const p = cairoParts(d);
  const t = p.h * 60 + p.min;
  const endToday = cairoWallToUtc(p.y, p.m, p.d, Math.floor(w.end / 60), w.end % 60);
  if (w.start < w.end || t < w.end) return endToday;
  // Window crosses midnight and we are before midnight: it ends tomorrow (Date.UTC rolls the day over).
  return cairoWallToUtc(p.y, p.m, p.d + 1, Math.floor(w.end / 60), w.end % 60);
}

/** Is it time for today's summary (at or after DAILY_SUMMARY_TIME, Cairo)? */
export function summaryDue(now: Date, at: string): boolean {
  return minuteOfDay(now) >= parseHm(at);
}
