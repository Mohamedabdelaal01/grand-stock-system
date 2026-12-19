import { normalizeDigits } from "@/domain/core/validation";

/**
 * A custom colour, per piece: one or more parts, each a kind (تنجيد، قشرة، دهان) with its code.
 * A bed can be تنجيد 512 + قشرة W12; a dining chair دهان 7 + تنجيد 40. Pure helpers, shared by the
 * forms (client) and resolveColorVariants (server), so both name the same colour the same way.
 */
export const COLOR_PART_TYPES = ["UPH", "VEN", "PNT"] as const;
/** CLR: the single "لون <code>" of the first version (follow-up of 2026-12-14), still accepted. */
export type ColorPartType = (typeof COLOR_PART_TYPES)[number] | "CLR";
export const COLOR_PART_LABEL: Record<ColorPartType, string> = { UPH: "تنجيد", VEN: "قشرة", PNT: "دهان", CLR: "لون" };
const ORDER: ColorPartType[] = ["UPH", "VEN", "PNT", "CLR"];
export const COLOR_PARTS_MAX = 4;

export interface ColorPart {
  type: ColorPartType;
  code: string;
}

export const COLOR_CODE_RE = /^[A-Z0-9][A-Z0-9-]{0,14}$/;
export const COLOR_CODE_MESSAGE = "كود اللون حروف إنجليزي وأرقام بس (لحد 15)";
export const normColorCode = (s: string) => normalizeDigits(s).trim().toUpperCase().replace(/\s+/g, "-");

/** Normalised codes, fixed order, no repeats: the same colour always gives the same parts. */
export function canonicalParts(parts: ColorPart[]): ColorPart[] {
  const seen = new Set<string>();
  return parts
    .map((p) => ({ type: p.type, code: normColorCode(p.code) }))
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.code.localeCompare(b.code))
    .filter((p) => {
      const k = `${p.type}:${p.code}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** The colour's identity, e.g. "UPH:512|VEN:W12"; "" = another colour whose code isn't known. */
export const colorKey = (parts: ColorPart[]) => canonicalParts(parts).map((p) => `${p.type}:${p.code}`).join("|");

export function colorName(parts: ColorPart[]) {
  const c = canonicalParts(parts);
  return c.length ? c.map((p) => `${COLOR_PART_LABEL[p.type]} ${p.code}`).join(" · ") : "لون مختلف (من غير كود)";
}

export const colorPartsValid = (parts: { code: string }[]) => parts.every((p) => COLOR_CODE_RE.test(normColorCode(p.code)));

/**
 * A finish made from a typed colour (C-…) or an unknown colour (X-OTHER), i.e. not standard.
 * Owner 2026-12-19 (DECISIONS 101): such pieces are always made by the factory for the contract,
 * never taken from the warehouse or a showroom.
 */
export const isCustomFinishCode = (code: string) => code.startsWith("C-") || code === "X-OTHER";
