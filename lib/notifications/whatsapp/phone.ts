/**
 * Egyptian mobile numbers for WhatsApp (follow-up 02, Section 6): stored as typed (01xxxxxxxxx),
 * sent as 201xxxxxxxxx. Arabic-Indic digits, spaces, dashes and a leading + or 00 are accepted.
 */
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export const WA_PHONE_RE = /^201[0125]\d{8}$/;

export function normalizeWaPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  if (/^01\d{9}$/.test(s)) s = `2${s}`;
  else if (/^1[0125]\d{8}$/.test(s)) s = `20${s}`;
  return WA_PHONE_RE.test(s) ? s : null;
}

/** 201095430679 → 0109•••0679, for screens and logs. */
export function maskPhone(p: string | null | undefined): string {
  if (!p) return "-";
  const local = p.startsWith("20") ? `0${p.slice(2)}` : p;
  return local.length > 7 ? `${local.slice(0, 4)}•••${local.slice(-4)}` : "•••";
}
