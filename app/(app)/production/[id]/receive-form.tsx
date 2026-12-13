"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { receiveProductionAction } from "@/app/actions/production";
import { normalizeDigits } from "@/domain/core/validation";

export function ReceiveForm({
  id,
  purpose,
  warehouses,
  lines,
}: {
  id: string;
  purpose: "CONTRACT" | "DISPLAY" | "STOCK";
  warehouses: { id: string; name: string }[];
  lines: { id: string; name: string; remaining: number }[];
}) {
  const [wh, setWh] = useState(warehouses[0]?.id ?? "");
  const [q, setQ] = useState<Record<string, string>>(Object.fromEntries(lines.map((l) => [l.id, String(l.remaining)])));
  const [done, setDone] = useState<{ units: { id: string; serial: string }[]; transferId: string | null } | null>(null);
  const a = useAction(receiveProductionAction, {
    success: purpose === "CONTRACT" ? "اتستلمت واتسكّنت على نفس العقد" : purpose === "DISPLAY" ? "اتستلمت واتعمل تحويل للفرع" : "اتستلمت ودخلت المخزون",
    onSuccess: (r) => setDone({ units: r.units, transferId: r.transferId }),
  });
  if (done) {
    return (
      <div className="rounded-[10px] border border-success bg-success-tint p-4 text-success" role="status">
        <p className="font-bold">اتستلم {done.units.length} قطعة.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button asChild variant="primary"><a href={`/labels?units=${done.units.map((u) => u.id).join(",")}`} target="_blank" rel="noopener">اطبع الملصقات</a></Button>
          {done.transferId ? <Button asChild><Link href={`/transfers/${done.transferId}`}>افتح التحويل</Link></Button> : null}
        </div>
      </div>
    );
  }
  const n = (s: string) => Number(normalizeDigits(s || "0"));
  const invalid = lines.some((l) => !Number.isInteger(n(q[l.id] ?? "")) || n(q[l.id] ?? "") < 0 || n(q[l.id] ?? "") > l.remaining);
  const total = lines.reduce((s, l) => s + n(q[l.id] ?? ""), 0);
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4">
      <Field label="المخزن" htmlFor="rwh">
        <Select id="rwh" value={wh} onChange={(e) => setWh(e.target.value)} className="max-w-xs">
          {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
      </Field>
      <p className="mb-1 font-medium">الكمية اللي وصلت فعلاً</p>
      <ul className="mb-4 space-y-2">
        {lines.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-3">
            <label htmlFor={`r-${l.id}`}>{l.name} <span className="text-ink-2">(باقي {l.remaining})</span></label>
            <Input id={`r-${l.id}`} className="w-24 text-center num" inputMode="numeric" dir="ltr" value={q[l.id] ?? ""} onChange={(e) => setQ((x) => ({ ...x, [l.id]: e.target.value }))} />
          </li>
        ))}
      </ul>
      {invalid ? <p className="mb-2 text-danger">الكمية مينفعش تكون أكتر من الباقي</p> : null}
      <Button variant="primary" disabled={invalid || total === 0 || a.pending || !wh} onClick={() => a.run({ productionRequestId: id, warehouseId: wh, lines: lines.map((l) => ({ lineId: l.id, qty: n(q[l.id] ?? "") })) })}>
        {a.pending ? "بيتسجل..." : `استلم ${total} قطعة`}
      </Button>
    </div>
  );
}
