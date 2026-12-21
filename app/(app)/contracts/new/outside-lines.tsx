"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Card, CardBody } from "@/components/ui/card";
import type { CatalogTree } from "@/domain/queries/catalog";
import { normalizeDigits } from "@/domain/core/validation";
import { cn } from "@/lib/utils";

/**
 * DECISIONS 119: a contract line the old system makes and hands over. «تصنيع» (a custom colour or a
 * model not on the system) takes room in the factory; «من المعرض – خارج السيستم» is a displayed
 * piece of a model not on the system, sold as it is, from any showroom.
 */
export interface OutsideLine {
  kind: "MADE" | "DISPLAY";
  categoryId: string;
  isPiece: boolean;
  qty: number;
  note: string;
  displayLocationId?: string | null;
}

export interface Showroom {
  id: string;
  name: string;
}

export function describeOutside(tree: CatalogTree, showrooms: Showroom[], o: OutsideLine) {
  const cat = tree.categories.find((c) => c.id === o.categoryId)?.name ?? "";
  if (o.kind === "MADE") return `${cat} تصنيع — ${o.isPiece ? "قطعة" : "طقم"} × ${o.qty}`;
  const place = showrooms.find((s) => s.id === o.displayLocationId)?.name ?? "";
  return `${cat} من معرض ${place.replace(/^فرع\s+/, "")} (خارج السيستم) × ${o.qty}`;
}

export function ownBranchName(showrooms: Showroom[], id: string | null) {
  return showrooms.find((s) => s.id === id)?.name ?? null;
}

export function OutsideAdder({ tree, showrooms, ownBranchId, onAdd }: { tree: CatalogTree; showrooms: Showroom[]; ownBranchId: string | null; onAdd: (o: OutsideLine) => void }) {
  const [kind, setKind] = useState<"MADE" | "DISPLAY" | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [isPiece, setIsPiece] = useState(false);
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [place, setPlace] = useState(ownBranchId ?? "");
  const n = Number(normalizeDigits(qty).trim() || "0");
  const qtyOk = Number.isInteger(n) && n >= 1 && n <= 500;
  const valid = !!kind && !!categoryId && qtyOk && note.trim().length >= 2 && (kind === "MADE" || !!place);

  function reset() {
    setKind(null);
    setCategoryId("");
    setIsPiece(false);
    setQty("1");
    setNote("");
    setPlace(ownBranchId ?? "");
  }

  return (
    <Card className="mt-4">
      <CardBody>
        <p className="mb-1 font-medium">حاجة مش استاندر؟</p>
        <p className="mb-3 text-[15px] text-ink-2">لون خاص، أو موديل مش على السيستم. بتتعمل وتتسلّم من السيستم القديم، وهنا بتتكتب بس عشان المصنع يحسب مكانها.</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="نوع الحاجة">
          {(
            [
              ["MADE", "تصنيع"],
              ["DISPLAY", "من المعرض – خارج السيستم"],
            ] as const
          ).map(([k, label]) => (
            <Button key={k} size="sm" role="radio" aria-checked={kind === k} className={cn(kind === k && "bg-ink text-cream hover:bg-ink")} onClick={() => setKind(kind === k ? null : k)}>
              {label}
            </Button>
          ))}
        </div>
        {kind ? (
          <div className="mt-3 rounded-[10px] border border-sand bg-band/40 p-3" data-testid="outside-form">
            <p className="mb-3 text-[15px] text-ink-2">
              {kind === "MADE"
                ? "بياخد مكانه في طاقة المصنع (الطقم بطقم، والقطعة بخُمس طقم). العقد كله بيتسلّم مرة واحدة بعد مدة التصنيع الخاص."
                : "قطعة معروضة موديلها مش على السيستم، العميل شاريها زي ما هي. مش بتاخد من طاقة المصنع، ولو في معرض تاني مديره بيوصله إشعار."}
            </p>
            <div className="grid gap-x-3 sm:grid-cols-2">
              <Field label="القسم" htmlFor="out-cat">
                <Select id="out-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">اختار</option>
                  {tree.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {kind === "DISPLAY" ? (
                <Field label="المعرض اللي فيه القطعة" htmlFor="out-place">
                  <Select id="out-place" value={place} onChange={(e) => setPlace(e.target.value)}>
                    <option value="">اختار</option>
                    {showrooms.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.id === ownBranchId ? " (فرعك)" : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
            </div>
            {kind === "MADE" ? (
              <fieldset className="mb-3">
                <legend className="mb-1 text-[15px] font-medium">طقم ولا قطعة؟</legend>
                <div className="flex gap-2">
                  {[false, true].map((x) => (
                    <label key={String(x)} className={cn("flex h-12 flex-1 cursor-pointer items-center justify-center rounded-full border text-[15px] font-medium", isPiece === x ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                      <input type="radio" name="out-piece" checked={isPiece === x} onChange={() => setIsPiece(x)} className="sr-only" />
                      {x ? "قطعة لوحدها" : "طقم كامل"}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <Field label="العدد" htmlFor="out-qty" error={qtyOk ? undefined : "العدد من 1 لـ 500"}>
              <Input id="out-qty" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" dir="ltr" className="num w-24" />
            </Field>
            <Field label="ملاحظة" htmlFor="out-note" hint={kind === "MADE" ? "الموديل واللون، زي «سرير لون جوز، موديل كوين»" : "إيه القطعة دي بالظبط"}>
              <Textarea id="out-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            </Field>
            <div className="flex gap-2">
              <Button
                disabled={!valid}
                onClick={() => {
                  onAdd({ kind: kind!, categoryId, isPiece: kind === "MADE" && isPiece, qty: n, note: note.trim(), displayLocationId: kind === "DISPLAY" ? place : null });
                  reset();
                }}
              >
                ضيف للعقد
              </Button>
              <Button variant="ghost" onClick={reset}>
                إلغاء
              </Button>
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
