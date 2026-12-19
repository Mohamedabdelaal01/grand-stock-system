"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PhotoPicker } from "@/components/domain/photo-picker";
import { useAction } from "@/hooks/use-action";
import { receiveProductionAction } from "@/app/actions/production";
import { normalizeDigits } from "@/domain/core/validation";
import { REJECTION_REASON_AR, REJECTION_REASONS } from "@/domain/production/labels";

interface LineState {
  good: string;
  rejected: string;
  reason: string;
  note: string;
  photoIds: string[];
}

export function ReceiveForm({
  id,
  purpose,
  warehouses,
  lines,
  canReject,
  labels,
  bins = [],
}: {
  id: string;
  purpose: "CONTRACT" | "DISPLAY" | "STOCK";
  warehouses: { id: string; name: string }[];
  lines: { id: string; name: string; remaining: number }[];
  canReject: boolean;
  /** DECISIONS 105: QR labels in use (else no print button). */
  labels: boolean;
  /** DECISIONS 106: warehouse bays to put the good pieces in. */
  bins?: string[];
}) {
  const [wh, setWh] = useState(warehouses[0]?.id ?? "");
  const [bin, setBin] = useState("");
  const [st, setSt] = useState<Record<string, LineState>>(
    Object.fromEntries(lines.map((l) => [l.id, { good: String(l.remaining), rejected: "0", reason: "", note: "", photoIds: [] }])),
  );
  const [done, setDone] = useState<{ units: { id: string; serial: string }[]; transferId: string | null; rejected: number } | null>(null);
  const a = useAction(receiveProductionAction, {
    success: (r) =>
      r.rejected && !r.units.length
        ? "اتسجل الرفض والطلب رجع للمصنع"
        : purpose === "CONTRACT"
          ? "اتستلمت واتسكّنت على نفس العقد"
          : purpose === "DISPLAY"
            ? "اتستلمت واتعمل تحويل للفرع"
            : "اتستلمت ودخلت المخزون",
    onSuccess: (r) => setDone({ units: r.units, transferId: r.transferId, rejected: r.rejected }),
  });
  const set = (lineId: string, patch: Partial<LineState>) => setSt((x) => ({ ...x, [lineId]: { ...x[lineId]!, ...patch } }));

  if (done) {
    return (
      <div className="rounded-[10px] border border-success bg-success-tint p-4 text-success" role="status">
        <p className="font-bold">
          {done.units.length ? `اتستلم ${done.units.length} قطعة.` : null}
          {done.rejected ? ` اترفض ${done.rejected} — رجعت للمصنع يعملها تاني.` : null}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {done.units.length && labels ? (
            <Button asChild variant="primary">
              <a href={`/labels?units=${done.units.map((u) => u.id).join(",")}`} target="_blank" rel="noopener">
                اطبع الملصقات
              </a>
            </Button>
          ) : null}
          {done.transferId ? (
            <Button asChild>
              <Link href={`/transfers/${done.transferId}`}>افتح التحويل</Link>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const n = (s: string) => Number(normalizeDigits(s || "0"));
  const problems = lines.flatMap((l) => {
    const s = st[l.id]!;
    const g = n(s.good);
    const r = n(s.rejected);
    const out: string[] = [];
    if (!Number.isInteger(g) || !Number.isInteger(r) || g < 0 || r < 0) out.push(`${l.name}: الكمية لازم تكون رقم صحيح`);
    else if (g + r > l.remaining) out.push(`${l.name}: السليم والمرفوض مع بعض أكتر من الباقي (${l.remaining})`);
    if (r > 0 && !s.reason) out.push(`${l.name}: اختار سبب الرفض`);
    if (r > 0 && s.reason === "OTHER" && s.note.trim().length < 3) out.push(`${l.name}: اكتب السبب`);
    return out;
  });
  const good = lines.reduce((s, l) => s + n(st[l.id]!.good), 0);
  const rejected = lines.reduce((s, l) => s + n(st[l.id]!.rejected), 0);
  const label = rejected ? `استلم ${good} وارفض ${rejected}` : `استلم ${good} قطعة`;

  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4">
      <Field label="المخزن" htmlFor="rwh">
        <Select id="rwh" value={wh} onChange={(e) => setWh(e.target.value)} className="max-w-xs">
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </Select>
      </Field>
      {bins.length ? (
        <Field label="هتتسكّن في" htmlFor="rbin">
          <Select id="rbin" value={bin} onChange={(e) => setBin(e.target.value)} className="max-w-xs">
            <option value="">من غير مكان</option>
            {bins.map((b) => <option key={b} value={b}>{b}</option>)}
          </Select>
        </Field>
      ) : null}
      <p className="mb-1 font-medium">اللي وصل فعلاً</p>
      <ul className="mb-4 space-y-3">
        {lines.map((l) => {
          const s = st[l.id]!;
          const r = n(s.rejected);
          return (
            <li key={l.id} className="rounded-[10px] border border-sand px-3 py-2">
              <p className="mb-2 font-medium">
                {l.name} <span className="text-ink-2">(باقي {l.remaining})</span>
              </p>
              <div className="flex flex-wrap gap-3">
                <span className="flex items-center gap-2">
                  <label htmlFor={`r-${l.id}`} className="text-[15px]">
                    سليم ووصل <span className="sr-only">{l.name} (باقي {l.remaining})</span>
                  </label>
                  <Input id={`r-${l.id}`} className="w-20 text-center num" inputMode="numeric" dir="ltr" value={s.good} onChange={(e) => set(l.id, { good: e.target.value })} />
                </span>
                {canReject ? (
                  <span className="flex items-center gap-2">
                    <label htmlFor={`x-${l.id}`} className="text-[15px]">
                      مرفوض <span className="sr-only">{l.name}</span>
                    </label>
                    <Input
                      id={`x-${l.id}`}
                      className="w-20 text-center num"
                      inputMode="numeric"
                      dir="ltr"
                      value={s.rejected}
                      onChange={(e) => {
                        const nr = n(e.target.value);
                        // Moving pieces to "مرفوض" takes them out of "سليم" while the sum stays at the remaining.
                        const ng = n(s.good);
                        const patch: Partial<LineState> = { rejected: e.target.value };
                        if (Number.isInteger(nr) && nr >= 0 && ng + nr > l.remaining) patch.good = String(Math.max(0, l.remaining - nr));
                        set(l.id, patch);
                      }}
                    />
                  </span>
                ) : null}
              </div>
              {r > 0 ? (
                <div className="mt-3 grid gap-x-3 sm:grid-cols-2">
                  <Field label="سبب الرفض" htmlFor={`xr-${l.id}`}>
                    <Select id={`xr-${l.id}`} value={s.reason} onChange={(e) => set(l.id, { reason: e.target.value })}>
                      <option value="">اختار</option>
                      {REJECTION_REASONS.map((k) => (
                        <option key={k} value={k}>
                          {REJECTION_REASON_AR[k]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={s.reason === "OTHER" ? "اكتب السبب" : "ملاحظة (اختياري)"} htmlFor={`xn-${l.id}`}>
                    <Textarea id={`xn-${l.id}`} rows={2} value={s.note} onChange={(e) => set(l.id, { note: e.target.value })} maxLength={500} />
                  </Field>
                  <div className="sm:col-span-2">
                    <p className="mb-1 text-[15px] font-medium">صور (لحد 3، اختياري)</p>
                    <PhotoPicker id={`xp-${l.id}`} kind="REJECTION_PHOTO" value={s.photoIds} onChange={(ids) => set(l.id, { photoIds: ids })} />
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {problems.length ? (
        <ul className="mb-2 text-danger" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      <Button
        variant="primary"
        disabled={problems.length > 0 || good + rejected === 0 || a.pending || !wh}
        onClick={() =>
          a.run({
            productionRequestId: id,
            warehouseId: wh,
            bin: bin || null,
            lines: lines.map((l) => {
              const s = st[l.id]!;
              const r = n(s.rejected);
              return {
                lineId: l.id,
                qty: n(s.good),
                rejectedQty: r,
                reason: r ? s.reason : null,
                note: r ? s.note.trim() || null : null,
                photoIds: r ? s.photoIds : [],
              };
            }),
          })
        }
      >
        {a.pending ? "بيتسجل..." : label}
      </Button>
    </div>
  );
}
