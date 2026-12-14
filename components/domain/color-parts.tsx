"use client";

import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { COLOR_CODE_RE, COLOR_PART_LABEL, COLOR_PART_TYPES, COLOR_PARTS_MAX, normColorCode, type ColorPart, type ColorPartType } from "@/domain/catalog/color-spec";

/** One piece's colour as the user types it: parts with raw (unnormalised) codes. */
export type DraftColor = { type: ColorPartType; code: string }[];

export const toParts = (d: DraftColor): ColorPart[] => d.map((p) => ({ type: p.type, code: normColorCode(p.code) }));
export const draftValid = (d: DraftColor) => d.every((p) => COLOR_CODE_RE.test(normColorCode(p.code)));

/**
 * The colour of one piece: e.g. تنجيد 512 + قشرة W12. No parts = استاندر (contract) or an
 * unknown colour (opening balance), as the caller's `emptyLabel` says.
 */
export function ColorPartsEditor({
  id,
  label,
  value,
  onChange,
  defaultType,
  emptyLabel,
}: {
  id: string;
  label: string;
  value: DraftColor;
  onChange: (v: DraftColor) => void;
  defaultType: ColorPartType;
  emptyLabel: string;
}) {
  const set = (i: number, patch: Partial<DraftColor[number]>) => onChange(value.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const next = COLOR_PART_TYPES.find((t) => !value.some((p) => p.type === t)) ?? defaultType;
  return (
    <div className="space-y-2" data-testid={`colors-${id}`}>
      {value.length === 0 ? <p className="text-[15px] text-ink-2">{emptyLabel}</p> : null}
      {value.map((p, i) => {
        const bad = !!p.code && !COLOR_CODE_RE.test(normColorCode(p.code));
        return (
          <div key={i} className="flex items-center gap-2">
            <Select id={`${id}-t${i}`} aria-label={`نوع اللون ${i + 1} — ${label}`} value={p.type} onChange={(e) => set(i, { type: e.target.value as ColorPartType })} className="w-28">
              {(p.type === "CLR" ? [...COLOR_PART_TYPES, "CLR" as const] : COLOR_PART_TYPES).map((t) => (
                <option key={t} value={t}>{COLOR_PART_LABEL[t]}</option>
              ))}
            </Select>
            <Input
              id={`${id}-c${i}`}
              aria-label={`كود ${COLOR_PART_LABEL[p.type]} — ${label}`}
              value={p.code}
              onChange={(e) => set(i, { code: e.target.value })}
              dir="ltr"
              placeholder="الكود"
              aria-invalid={bad || !p.code}
              className="w-32 font-mono"
            />
            <Button variant="ghost" size="sm" aria-label={`شيل ${COLOR_PART_LABEL[p.type]}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <X className="size-4" aria-hidden />
            </Button>
          </div>
        );
      })}
      {value.length < COLOR_PARTS_MAX ? (
        <Button variant="secondary" size="sm" onClick={() => onChange([...value, { type: value.length ? next : defaultType, code: "" }])}>
          <Plus className="size-4" aria-hidden /> {value.length ? "لون كمان" : "ضيف لون"}
        </Button>
      ) : null}
    </div>
  );
}
