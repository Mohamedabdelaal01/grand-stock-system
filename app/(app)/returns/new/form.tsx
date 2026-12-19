"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { PhotoPicker } from "@/components/domain/photo-picker";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { checkReturnScanAction, recordReturnAction } from "@/app/actions/returns";
import { RETURN_REASON_AR, RETURN_REASONS } from "@/domain/returns/labels";
import { cn } from "@/lib/utils";
import { useLabels } from "@/components/domain/serial";

interface Item {
  unitId: string;
  serial: string;
  piece: string;
  condition: "" | "GOOD" | "DAMAGED";
  reason: string;
  note: string;
  photoIds: string[];
}

/**
 * C2: scan or type serials; for each piece pick condition, reason, optional note and ≤ 3 photos.
 * Without labels (DECISIONS 105) the pieces the customer has are listed and picked with a button.
 */
export function ReturnForm({ contractId, pickable }: { contractId: string; pickable: { unitId: string; serial: string; piece: string }[] }) {
  const router = useRouter();
  const labels = useLabels();
  const [pickError, setPickError] = useState<string | null>(null);
  /** How a piece is named on screen: its serial, or (no labels) its name and number among equals. */
  const nameOf = (i: { unitId: string; serial: string; piece: string }) => {
    if (labels) return i.serial;
    const same = pickable.filter((p) => p.piece === i.piece);
    return same.length > 1 ? `${i.piece} (${same.findIndex((p) => p.unitId === i.unitId) + 1})` : i.piece;
  };
  const [items, setItems] = useState<Item[]>([]);
  const save = useAction(recordReturnAction, {
    success: (r) => `اتسجل المرتجع ${r.code}`,
    onSuccess: (r) => router.push(`/returns/${r.returnId}`),
  });
  const set = (unitId: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.unitId === unitId ? { ...x, ...patch } : x)));

  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await checkReturnScanAction({ requestId: crypto.randomUUID(), contractId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      let dup = false;
      setItems((xs) => {
        if (xs.some((x) => x.unitId === r.data.unitId)) {
          dup = true;
          return xs;
        }
        return [...xs, { ...r.data, condition: "", reason: "", note: "", photoIds: [] }];
      });
      return dup ? { ok: false, message: `القطعة ${r.data.serial} متسجلة في المرتجع ده` } : { ok: true, message: `اتضافت ${r.data.serial}`, detail: r.data.piece };
    },
    [contractId],
  );

  const problems = items.flatMap((i) => [
    ...(i.condition ? [] : [`${nameOf(i)}: اختار حالة القطعة`]),
    ...(i.reason ? [] : [`${nameOf(i)}: اختار سبب المرتجع`]),
    ...(i.reason === "OTHER" && i.note.trim().length < 3 ? [`${nameOf(i)}: اكتب السبب`] : []),
  ]);

  return (
    <div className="max-w-2xl">
      {labels ? (
        <Scanner onScan={onScan} />
      ) : (
        <section aria-labelledby="pick-h">
          <h2 id="pick-h" className="mb-2 text-lg">القطع اللي مع العميل</h2>
          {pickable.length === 0 ? (
            <p className="text-ink-2">مفيش قطع مع العميل على العقد ده.</p>
          ) : (
            <ul className="space-y-1" data-testid="return-pick">
              {pickable.map((p) => {
                const added = items.some((x) => x.unitId === p.unitId);
                return (
                  <li key={p.unitId} className="flex items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
                    <span>{nameOf(p)}</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={added}
                      onClick={async () => {
                        const r = await onScan(p.serial);
                        setPickError(r.ok ? null : r.message);
                      }}
                    >
                      {added ? "اتضافت" : "راجعة"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {pickError ? <p role="alert" className="mt-2 text-danger">{pickError}</p> : null}
        </section>
      )}
      <h2 className="mb-2 mt-5 text-lg">القطع الراجعة ({items.length})</h2>
      {items.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-6 text-center text-ink-2">
          {labels ? "امسح ملصق كل قطعة راجعة أو اكتب السيريال" : "دوس «راجعة» قدام كل قطعة العميل رجّعها"}
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <li key={i.unitId} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-serial={i.serial}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="font-medium">
                  {labels ? (
                    <>
                      <bdi dir="ltr" className="font-mono">{i.serial}</bdi> — {i.piece}
                    </>
                  ) : (
                    nameOf(i)
                  )}
                </p>
                <Button size="icon" variant="ghost" aria-label={`شيل ${nameOf(i)}`} onClick={() => setItems((xs) => xs.filter((x) => x.unitId !== i.unitId))}>
                  <Trash2 />
                </Button>
              </div>
              <fieldset className="mb-3">
                <legend className="mb-1 text-[15px] font-medium">حالة القطعة</legend>
                <div className="flex gap-2">
                  {(["GOOD", "DAMAGED"] as const).map((c) => (
                    <label
                      key={c}
                      className={cn(
                        "flex h-12 flex-1 cursor-pointer items-center justify-center rounded-full border text-[15px] font-medium",
                        i.condition === c ? "border-ink bg-ink text-cream" : "border-sand bg-surface",
                      )}
                    >
                      <input type="radio" name={`cond-${i.unitId}`} value={c} checked={i.condition === c} onChange={() => set(i.unitId, { condition: c })} className="sr-only" />
                      {c === "GOOD" ? "سليمة" : "تالفة"}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-x-3 sm:grid-cols-2">
                <Field label="السبب" htmlFor={`rr-${i.unitId}`}>
                  <Select id={`rr-${i.unitId}`} value={i.reason} onChange={(e) => set(i.unitId, { reason: e.target.value })}>
                    <option value="">اختار</option>
                    {RETURN_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {RETURN_REASON_AR[r]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={i.reason === "OTHER" ? "اكتب السبب" : "ملاحظة (اختياري)"} htmlFor={`rn-${i.unitId}`}>
                  <Textarea id={`rn-${i.unitId}`} rows={2} maxLength={500} value={i.note} onChange={(e) => set(i.unitId, { note: e.target.value })} />
                </Field>
              </div>
              <p className="mb-1 text-[15px] font-medium">صور (لحد 3، اختياري)</p>
              <PhotoPicker id={`rp-${i.unitId}`} kind="RETURN_PHOTO" value={i.photoIds} onChange={(ids) => set(i.unitId, { photoIds: ids })} />
            </li>
          ))}
        </ul>
      )}
      {items.length && problems.length ? (
        <ul className="mt-3 text-danger" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {save.error ? (
        <p role="alert" className="mt-3 rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
          {save.error}
        </p>
      ) : null}
      <Button
        variant="primary"
        className="mt-4"
        disabled={!items.length || problems.length > 0 || save.pending}
        onClick={() =>
          save.run({
            contractId,
            items: items.map((i) => ({
              scan: i.serial,
              condition: i.condition as "GOOD" | "DAMAGED",
              reason: i.reason,
              note: i.note.trim() || null,
              photoIds: i.photoIds,
            })),
          })
        }
      >
        {save.pending ? "بيتسجل..." : `سجّل المرتجع (${items.length})`}
      </Button>
    </div>
  );
}
