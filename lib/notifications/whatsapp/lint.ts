import type { WaTemplateDef } from "./templates";

const EMOJI = /\p{Extended_Pictographic}/u;
const URL_RE = /https?:\/\/|www\.|\.com\b/i;

/** Section 5 template rules. Returns human-readable problems; empty = valid. */
export function lintTemplate(tpl: WaTemplateDef): string[] {
  const p: string[] = [];
  const b = tpl.body;
  if (!/^grand_[a-z0-9_]+_v\d+$/.test(tpl.name)) p.push(`${tpl.name}: name must be snake_case grand_…_vN`);
  if (b.length > 550) p.push(`${tpl.name}: body longer than 550 characters`);
  if (EMOJI.test(b)) p.push(`${tpl.name}: emoji in body`);
  if (URL_RE.test(b)) p.push(`${tpl.name}: URL in body (links go in the button)`);
  if (/^\s*\{\{\d+\}\}/.test(b)) p.push(`${tpl.name}: body starts with a parameter`);
  if (/\{\{\d+\}\}\s*[.!؟?،,]?\s*$/.test(b)) p.push(`${tpl.name}: body ends with a parameter`);
  const between = b.split(/\{\{\d+\}\}/).slice(1, -1);
  if (between.some((txt) => !/[\p{L}\p{N}]/u.test(txt))) p.push(`${tpl.name}: two parameters without fixed words between them`);
  const nums = [...b.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  nums.forEach((n, i) => {
    if (n !== i + 1) p.push(`${tpl.name}: parameters must be numbered 1..n in order`);
  });
  const fixedWords = b.replace(/\{\{\d+\}\}/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (nums.length && fixedWords < nums.length * 3) p.push(`${tpl.name}: more than 1 parameter per 3 fixed words`);
  if (tpl.examples.length !== nums.length) p.push(`${tpl.name}: needs one example per parameter`);
  if (tpl.lang !== "ar" || tpl.category !== "UTILITY") p.push(`${tpl.name}: must be ar / UTILITY`);
  if (!tpl.button.example || tpl.button.example.startsWith("/")) p.push(`${tpl.name}: button example must be a path without a leading slash`);
  return p;
}

const PHONE_LIKE = /(?:\+?20|0)1[0125]\d{8}/;

/**
 * Parameter values at send time: no newlines/tabs, no 4+ spaces, ≤ 60 characters (…), never
 * empty, and never a phone number (customer phones must not reach WhatsApp).
 */
export function sanitizeParam(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  s = s.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
  if (PHONE_LIKE.test(s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[\s\-().]/g, ""))) s = "-";
  if (s.length > 60) s = `${s.slice(0, 59).trimEnd()}…`;
  return s || "-";
}
