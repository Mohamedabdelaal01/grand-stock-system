"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { createTransferAction } from "@/app/actions/ops";
import { ModelSearch } from "@/components/domain/model-search";
import { ModelImage } from "@/components/domain/model-image";
import { completeSets } from "@/domain/contracts/requirements";
import type { CatalogTree } from "@/domain/queries/catalog";

type Loc = { id: string; nameAr: string; type: string };

export function NewTransferForm({
  locations,
  fromId,
  fromFixed,
  senderIsWarehouse,
  tree,
  free,
}: {
  locations: Loc[];
  fromId: string;
  fromFixed: boolean;
  senderIsWarehouse: boolean;
  tree: CatalogTree;
  free: Record<string, number>;
}) {
  const router = useRouter();
  const from = locations.find((l) => l.id === fromId);
  const [to, setTo] = useState(locations.find((l) => l.id !== fromId && (from?.type === "WAREHOUSE" ? l.type === "BRANCH" : l.type === "WAREHOUSE"))?.id ?? "");
  const [models, setModels] = useState<string[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const a = useAction(createTransferAction, { success: (r) => `اتعمل النقل ${r.code}`, onSuccess: (r) => router.push(`/transfers/${r.id}`) });
  const toLoc = locations.find((l) => l.id === to);
  // The warehouse manager receiving at the warehouse needs nobody's acceptance.
  const needsAcceptance = !(senderIsWarehouse && toLoc?.type === "WAREHOUSE");
  const pieces = Object.entries(qty).filter(([, n]) => n > 0).map(([pieceSkuId, n]) => ({ pieceSkuId, qty: n }));
  const total = pieces.reduce((s, p) => s + p.qty, 0);
  const setPiece = (id: string, n: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(free[id] ?? 0, Math.floor(n) || 0)) }));

  function addSet(v: CatalogTree["variants"][number]) {
    setQty((q) => {
      const next = { ...q };
      for (const p of v.pieces) next[p.id] = Math.min(free[p.id] ?? 0, (next[p.id] ?? 0) + p.qtyPerSet);
      return next;
    });
  }
  function removeModel(modelId: string) {
    setModels((m) => m.filter((x) => x !== modelId));
    setQty((q) => {
      const next = { ...q };
      for (const v of tree.variants.filter((x) => x.modelId === modelId)) for (const p of v.pieces) delete next[p.id];
      return next;
    });
  }

  return (
    <form
      className="max-w-2xl space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ fromLocationId: fromId, toLocationId: to, note: note.trim() || null, pieces });
      }}
    >
      <div className="grid gap-3 rounded-[10px] border border-sand bg-surface p-4 sm:grid-cols-2">
        <Field label="من" htmlFor="tf">
          {fromFixed ? (
            <Input id="tf" value={from?.nameAr ?? ""} readOnly disabled />
          ) : (
            <Select id="tf" value={fromId} onChange={(e) => router.replace(`/transfers/new?from=${e.target.value}`)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
            </Select>
          )}
        </Field>
        <Field label="إلى" htmlFor="tt" error={to === fromId ? "لازم يكون مكان تاني" : undefined}>
          <Select id="tt" value={to} onChange={(e) => setTo(e.target.value)}>
            {locations.filter((l) => l.id !== fromId).map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
          </Select>
        </Field>
      </div>

      <div className="rounded-[10px] border border-sand bg-surface p-4">
        <p className="mb-2 font-medium">القطع اللي هتتنقل</p>
        {tree.models.length === 0 ? (
          <p className="text-ink-2">مفيش قطع فاضية في {from?.nameAr} دلوقتي.</p>
        ) : (
          <ModelSearch tree={tree} id="transfer-model" placeholder="اكتب اسم الموديل" onPick={(id) => setModels((m) => (m.includes(id) ? m : [...m, id]))} />
        )}
        <ul className="mt-3 space-y-3">
          {models.map((modelId) => {
            const m = tree.models.find((x) => x.id === modelId)!;
            const vs = tree.variants.filter((v) => v.modelId === modelId);
            return (
              <li key={modelId} className="rounded-[10px] border border-sand p-3" data-testid="transfer-model-block">
                <div className="mb-2 flex items-center gap-2">
                  <ModelImage url={m.imageUrl} name={m.name} />
                  <span className="flex-1 font-medium">{m.name}</span>
                  <Button type="button" variant="ghost" size="sm" aria-label={`شيل ${m.name}`} onClick={() => removeModel(modelId)}>
                    <X className="size-4" aria-hidden /> شيل
                  </Button>
                </div>
                {vs.map((v) => {
                  const sets = completeSets(v.pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: (free[p.id] ?? 0) - (qty[p.id] ?? 0) })));
                  return (
                    <div key={v.id} className="mb-2 last:mb-0">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        {vs.length > 1 ? <span className="text-[15px] text-ink-2">{v.finishName}</span> : <span />}
                        <Button type="button" size="sm" disabled={sets < 1} onClick={() => addSet(v)} data-testid="add-set">
                          + طقم كامل
                        </Button>
                      </div>
                      <ul className="divide-y divide-sand">
                        {v.pieces.map((p) => {
                          const avail = free[p.id] ?? 0;
                          return (
                            <li key={p.id} className="flex items-center gap-3 py-1.5">
                              <label htmlFor={`tq-${p.id}`} className="min-w-0 flex-1">
                                {p.name} <span className="text-[14px] text-ink-3">(فاضي {avail})</span>
                              </label>
                              <Input
                                id={`tq-${p.id}`}
                                data-piece-sku={p.id}
                                inputMode="numeric"
                                dir="ltr"
                                className="h-10 w-20 text-center num"
                                disabled={avail === 0}
                                value={qty[p.id] ? String(qty[p.id]) : ""}
                                placeholder="0"
                                onChange={(e) => setPiece(p.id, Number(e.target.value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))))}
                              />
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </li>
            );
          })}
        </ul>
      </div>

      <Field label="ملاحظة (اختياري)" htmlFor="tn">
        <Textarea id="tn" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {a.error ? <p role="alert" className="text-danger">{a.error}</p> : null}
      <Button type="submit" variant="primary" disabled={!to || to === fromId || total === 0 || a.pending}>
        {a.pending ? "بيتعمل..." : needsAcceptance ? `ابعت لـ ${toLoc?.nameAr ?? ""} يوافق (${total} قطعة)` : `اعمل النقل (${total} قطعة)`}
      </Button>
    </form>
  );
}
