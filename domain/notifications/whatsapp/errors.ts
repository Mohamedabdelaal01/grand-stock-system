/**
 * Meta Cloud API error codes (follow-up 02, Section 6). Retryable: rate limits, spam-rate
 * limits, throttling, transient 5xx and network errors. Permanent: not on WhatsApp, template
 * parameter/format problems, unsupported/blocked, re-engagement window. Anything unknown is
 * treated as retryable so a new Meta code never silently drops a message (attempts still cap it).
 */
export const RETRYABLE_CODES = new Set(["130429", "131056", "80007", "4", "80004", "131000", "131016", "133004", "2"]);
export const PERMANENT_CODES = new Set([
  "131026",
  ...Array.from({ length: 17 }, (_, i) => String(132000 + i)),
  "131008",
  "131009",
  "131047",
  "131051",
  "131052",
  "100",
  "190",
  "10",
  "200",
]);

export const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200];
export const MAX_ATTEMPTS = 6;

export type ErrorClass = "retryable" | "permanent";

export function classifyError(code: string | number | null | undefined, httpStatus?: number): ErrorClass {
  const c = code == null ? "" : String(code);
  if (PERMANENT_CODES.has(c)) return "permanent";
  if (RETRYABLE_CODES.has(c)) return "retryable";
  if (httpStatus && httpStatus >= 500) return "retryable";
  if (!c) return "retryable"; // network error / no body
  return "retryable";
}

/** Delay before attempt n+1 after n failed attempts (1-based), or null when attempts are used up. */
export function backoffAfter(attempts: number): number | null {
  if (attempts >= MAX_ATTEMPTS) return null;
  return BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)]!;
}

/** Short Arabic explanation for the admin screen. */
export function errorLabelAr(code: string | null | undefined): string {
  switch (code) {
    case "131026":
      return "الرقم مش عليه واتساب أو مش قادر يستقبل";
    case "131047":
      return "عدّى أكتر من 24 ساعة من آخر رد — لازم قالب";
    case "130429":
    case "80007":
    case "4":
    case "80004":
      return "ميتا بتقول بطّأ شوية (حد السرعة)";
    case "131056":
      return "رسايل كتير لنفس الرقم في وقت قصير";
    case "132001":
      return "القالب مش موجود أو مش متوافق عليه باللغة دي";
    case "132000":
      return "عدد المتغيرات مش مطابق للقالب";
    case "190":
      return "توكن ميتا انتهى أو غلط";
    case "network":
      return "مشكلة شبكة";
    default:
      return code ? `كود ${code}` : "-";
  }
}
