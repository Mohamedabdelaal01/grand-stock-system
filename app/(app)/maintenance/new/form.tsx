"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { PhotoPicker } from "@/components/domain/photo-picker";
import { useAction } from "@/hooks/use-action";
import { recordMaintenanceAction } from "@/app/actions/maintenance";
import { MAINTENANCE_REASONS, MAINTENANCE_REASON_AR } from "@/domain/maintenance/labels";
import { normalizeDigits } from "@/domain/core/validation";
import { cn } from "@/lib/utils";

/** DECISIONS 114: which delivered pieces, what kind of problem, what the customer says, ≤ 3 photos. */
export function MaintenanceForm({ contractId, pieces }: { contractId: string; pieces: { requirementId: string; label: string; delivered: number }[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Record<string, string>>(pieces.length === 1 ? { [pieces[0]!.requirementId]: "1" } : {});
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const save = useAction(recordMaintenanceAction, {
    success: (r) => `اتسجل طلب الصيانة ${r.code}`,
    onSuccess: (r) => router.push(`/maintenance/${r.id}`),
  });
  const items = Object.entries(picked)
    .map(([requirementId, q]) => ({ requirementId, qty: Number(normalizeDigits(q).trim() || "0") }))
    .filter((i) => i.qty > 0);
  const ok = items.length > 0 && !!reason && problem.trim().length >= 3;
  return (
    <div className="max-w-xl">
      <fieldset className="mb-4 rounded-[10px] border border-sand bg-surface p-3">
        <legend className="px-1 font-medium">القطعة اللي فيها المشكلة</legend>
        <ul className="space-y-2">
          {pieces.map((p) => {
            const raw = picked[p.requirementId] ?? "";
            const on = Number(normalizeDigits(raw) || "0") > 0;
            return (
              <li key={p.requirementId} className="flex items-center gap-3">
                <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="size-5 accent-[#1C1917]"
                    checked={on}
                    onChange={(e) => setPicked((x) => ({ ...x, [p.requirementId]: e.target.checked ? "1" : "" }))}
                  />
                  <span>{p.label}</span>
                </label>
                {p.delivered > 1 ? (
                  <Input
                    aria-label={`عدد ${p.label}`}
                    value={raw}
                    placeholder="0"
                    onChange={(e) => setPicked((x) => ({ ...x, [p.requirementId]: e.target.value }))}
                    inputMode="numeric"
                    dir="ltr"
                    className="num w-16 text-center"
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </fieldset>
      <fieldset className="mb-4">
        <legend className="mb-1 font-medium">نوع المشكلة</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {MAINTENANCE_REASONS.map((r) => (
            <label key={r} className={cn("flex h-11 cursor-pointer items-center rounded-full border px-4 text-[15px]", reason === r ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
              <input type="radio" name="mreason" value={r} checked={reason === r} onChange={() => setReason(r)} className="sr-only" />
              {MAINTENANCE_REASON_AR[r]}
            </label>
          ))}
        </div>
        {reason === "MANUFACTURING_DEFECT" ? <p className="mt-2 text-[15px] text-ink-2">المصنع هيعرف القطعة والمشكلة بس، من غير بيانات العميل.</p> : null}
      </fieldset>
      <Field label="المشكلة" htmlFor="mproblem" error={save.fieldErrors.problem} hint="زي ما العميل قالها: مفصلة الدولاب واقعة، خدش في السفرة…">
        <Textarea id="mproblem" rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} />
      </Field>
      <div className="mb-4">
        <p className="mb-1 font-medium">صور (اختياري، لحد 3)</p>
        <PhotoPicker id="mphotos" kind="MAINTENANCE_PHOTO" value={photoIds} onChange={setPhotoIds} />
      </div>
      {save.error ? (
        <p role="alert" className="mb-3 rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
          {save.error}
        </p>
      ) : null}
      <Button variant="primary" disabled={!ok || save.pending} onClick={() => save.run({ contractId, reason, problem: problem.trim(), items, photoIds })}>
        {save.pending ? "بيتسجل..." : "سجّل طلب الصيانة"}
      </Button>
    </div>
  );
}
