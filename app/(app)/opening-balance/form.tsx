"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { openingBalanceAction } from "@/app/actions/ops";
import { normalizeDigits } from "@/domain/core/validation";
import type { CatalogTree } from "@/domain/queries/catalog";

type St = "IN_STOCK" | "ON_DISPLAY" | "DAMAGED";
type Row = { key: number; modelId: string; variantId: string; qty: Record<string, string>; status: St };

const STATUS: Record<St, string> = { IN_STOCK: "سليمة في المخزن", ON_DISPLAY: "معروضة", DAMAGED: "تالفة" };

export function OpeningBalanceForm({ tree, locations }: { tree: CatalogTree; locations: { id: string; nameAr: string }[] }) {
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [rows, setRows] = useState<Row[]>([{ key: 1, modelId: "", variantId: "", qty: {}, status: "IN_STOCK" }]);
  const [done, setDone] = useState<{ count: number; first?: string; last?: string; unitIds: string[] } | null>(null);
  const models = useMemo(() => tree.models.filter((m) => tree.variants.some((v) => v.modelId === m.id)), [tree]);
  const a = useAction(openingBalanceAction, {
    success: (r) => `اتضاف ${r.count} قطعة`,
    onSuccess: (r) => {
      setDone(r);
      setRows([{ key: Date.now(), modelId: "", variantId: "", qty: {}, status: "IN_STOCK" }]);
    },
  });
  const n = (s: string | undefined) => Number(normalizeDigits(s || "0"));
  const payload = rows.flatMap((r) => {
    const v = tree.variants.find((x) => x.id === r.variantId);
    if (!v) return [];
    return v.pieces.filter((p) => n(r.qty[p.id]) > 0).map((p) => ({ pieceSkuId: p.id, qty: n(r.qty[p.id]), status: r.status }));
  });
  const invalid = rows.some((r) => Object.values(r.qty).some((q) => q !== "" && (!Number.isInteger(n(q)) || n(q) < 0 || n(q) > 500)));
  const total = payload.reduce((s, p) => s + p.qty, 0);
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-4">
      {done ? (
        <div className="rounded-[10px] border border-success bg-success-tint p-4 text-success" role="status">
          <p className="font-bold">
            اتضاف {done.count} قطعة{done.first ? <> (من <bdi dir="ltr">{done.first}</bdi> لـ <bdi dir="ltr">{done.last}</bdi>)</> : null}.
          </p>
          <Button asChild variant="primary" className="mt-2">
            <a href={`/labels?units=${done.unitIds.join(",")}`} target="_blank" rel="noopener">اطبع الملصقات</a>
          </Button>
        </div>
      ) : null}
      <Field label="المكان" htmlFor="obl">
        <Select id="obl" value={loc} onChange={(e) => setLoc(e.target.value)} className="max-w-xs">
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      {rows.map((r, i) => {
        const variants = tree.variants.filter((v) => v.modelId === r.modelId);
        const v = tree.variants.find((x) => x.id === r.variantId);
        return (
          <fieldset key={r.key} className="rounded-[10px] border border-sand bg-surface p-4">
            <legend className="px-1 font-bold">سطر {i + 1}</legend>
            <div className="grid gap-x-3 sm:grid-cols-3">
              <Field label="الموديل" htmlFor={`m${r.key}`}>
                <Select id={`m${r.key}`} value={r.modelId} onChange={(e) => set(r.key, { modelId: e.target.value, variantId: "", qty: {} })}>
                  <option value="">اختار</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </Field>
              <Field label="اللون" htmlFor={`v${r.key}`}>
                <Select id={`v${r.key}`} value={r.variantId} disabled={!r.modelId} onChange={(e) => set(r.key, { variantId: e.target.value, qty: {} })}>
                  <option value="">اختار</option>
                  {variants.map((x) => <option key={x.id} value={x.id}>{x.finishName}</option>)}
                </Select>
              </Field>
              <Field label="الحالة" htmlFor={`s${r.key}`}>
                <Select id={`s${r.key}`} value={r.status} onChange={(e) => set(r.key, { status: e.target.value as St })}>
                  {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
            </div>
            {v ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {v.pieces.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <label htmlFor={`q${r.key}${p.id}`}>{p.name}</label>
                    <Input id={`q${r.key}${p.id}`} className="w-24 text-center num" dir="ltr" inputMode="numeric" placeholder="0"
                      value={r.qty[p.id] ?? ""} onChange={(e) => set(r.key, { qty: { ...r.qty, [p.id]: e.target.value } })} />
                  </li>
                ))}
              </ul>
            ) : null}
            {rows.length > 1 ? (
              <Button variant="ghost" size="sm" className="mt-2" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                <Trash2 className="size-4" aria-hidden /> شيل السطر
              </Button>
            ) : null}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setRows((rs) => [...rs, { key: Date.now(), modelId: "", variantId: "", qty: {}, status: "IN_STOCK" }])}>
          <Plus className="size-4" aria-hidden /> سطر كمان
        </Button>
        <Button variant="primary" disabled={!loc || !total || invalid || a.pending} onClick={() => a.run({ locationId: loc, rows: payload })}>
          {a.pending ? "بيتسجل..." : `سجّل ${total} قطعة`}
        </Button>
      </div>
      {invalid ? <p className="text-danger">الكمية لازم تكون رقم من 0 لـ 500</p> : null}
    </div>
  );
}
