"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { addMissingPartAction, resolveMissingPartAction, setUnitsBinAction } from "@/app/actions/ops";
import { formatDate } from "@/lib/format";

const NONE = "__none";

/** DECISIONS 106: the bay this piece sits in inside the warehouse. */
export function UnitBin({ unitId, bin, bins, canEdit }: { unitId: string; bin: string | null; bins: string[]; canEdit: boolean }) {
  const router = useRouter();
  const [to, setTo] = useState(bin ?? NONE);
  const a = useAction(setUnitsBinAction, { success: "المكان اتغيّر", onSuccess: () => router.refresh() });
  const options = bin && !bins.includes(bin) ? [...bins, bin] : bins;
  if (!canEdit) return null;
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4" data-testid="unit-bin">
      <Field label="مكانها في المخزن" htmlFor="ubin">
        <div className="flex flex-wrap gap-2">
          <Select id="ubin" value={to} onChange={(e) => setTo(e.target.value)} className="w-40">
            <option value={NONE}>من غير مكان</option>
            {options.map((b) => <option key={b} value={b}>{b}</option>)}
          </Select>
          <Button disabled={to === (bin ?? NONE) || a.pending} onClick={() => a.run({ unitIds: [unitId], bin: to === NONE ? null : to })}>
            {a.pending ? "لحظة..." : "احفظ المكان"}
          </Button>
        </div>
      </Field>
    </div>
  );
}

interface Part {
  id: string;
  note: string;
  createdAt: Date;
  by: string;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  resolveNote: string | null;
}

/** DECISIONS 106: parts missing from this piece (برواز، رف…), open until "اتستكمل". */
export function UnitParts({ unitId, parts, canEdit }: { unitId: string; parts: Part[]; canEdit: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const a = useAction(addMissingPartAction, {
    success: "اتسجل الجزء الناقص",
    onSuccess: () => {
      setNote("");
      router.refresh();
    },
  });
  const open = parts.filter((p) => !p.resolvedAt);
  const done = parts.filter((p) => p.resolvedAt);
  if (!canEdit && !parts.length) return null;
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4" data-testid="unit-parts">
      <p className="mb-2 font-medium">أجزاء ناقصة</p>
      {open.length ? (
        <ul className="mb-3 space-y-2">
          {open.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <ToneBadge tone="damaged">ناقص: {p.note}</ToneBadge>
                <span className="ms-2 text-[15px] text-ink-2">{p.by} — {formatDate(p.createdAt)}</span>
              </span>
              {canEdit ? (
                <ConfirmAction
                  label="اتستكمل"
                  size="sm"
                  title={`الجزء "${p.note}" وصل واتركب؟`}
                  confirmLabel="اتستكمل"
                  reason="optional"
                  action={resolveMissingPartAction}
                  payload={{ partId: p.id }}
                  success="اتقفل"
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-[15px] text-ink-2">القطعة كاملة، مفيش أجزاء ناقصة.</p>
      )}
      {canEdit ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run({ unitId, note });
          }}
        >
          <Field label="ناقصها جزء؟" htmlFor="upart" error={a.fieldErrors.note} className="mb-0 grow">
            <Input id="upart" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="مثلاً برواز، رف، قرصة بوفيه" />
          </Field>
          <Button type="submit" disabled={note.trim().length < 2 || a.pending}>{a.pending ? "لحظة..." : "سجّل"}</Button>
        </form>
      ) : null}
      {done.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-[15px] text-ink-2">اتستكملت قبل كده ({done.length})</summary>
          <ul className="mt-2 space-y-1 text-[15px] text-ink-2">
            {done.map((p) => (
              <li key={p.id}>
                {p.note} — اتستكمل {p.resolvedAt ? formatDate(p.resolvedAt) : ""} ({p.resolvedBy}){p.resolveNote ? ` — ${p.resolveNote}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
