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
  /** isPiece: the pieces and the count of each. */
  pieces: { name: string; qty: number }[];
  note: string;
  displayLocationId?: string | null;
  /** DISPLAY: the customer won't take the displayed piece now — a new one is made like it. */
  remake: boolean;
}

export interface Showroom {
  id: string;
  name: string;
}

/** `contractMakes`: the contract has a «تصنيع» line, so a displayed piece is made again too. */
export function describeOutside(tree: CatalogTree, showrooms: Showroom[], o: OutsideLine, contractMakes = false) {
  const cat = tree.categories.find((c) => c.id === o.categoryId)?.name ?? "";
  const what = o.isPiece ? o.pieces.map((p) => `${p.name} × ${p.qty}`).join("، ") : `طقم × ${o.qty}`;
  if (o.kind === "MADE") return `${cat} تصنيع — ${what}`;
  const place = (showrooms.find((s) => s.id === o.displayLocationId)?.name ?? "").replace(/^فرع\s+/, "");
  if (o.remake || contractMakes) return `${cat} تصنيع زي المعروض في ${place} — ${what}`;
  return `${cat} من معرض ${place} (خارج السيستم) — ${what}`;
}

/** The piece names used by the category's models, most used first (e.g. سرير، كومود، دولاب). */
export function categoryPieceNames(tree: CatalogTree, categoryId: string): string[] {
  const models = new Set(tree.models.filter((m) => m.categoryId === categoryId).map((m) => m.id));
  const seen = new Map<string, number>();
  for (const v of tree.variants) {
    if (!models.has(v.modelId)) continue;
    for (const p of v.pieces) seen.set(p.name, (seen.get(p.name) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

const OTHER = "__other";

export function OutsideAdder({
  tree,
  showrooms,
  ownBranchId,
  remakeDays,
  contractMakes,
  madeAllowed = true,
  onAdd,
}: {
  tree: CatalogTree;
  showrooms: Showroom[];
  ownBranchId: string | null;
  remakeDays: number;
  /** The contract already has a «تصنيع» line: a displayed set is always made again. */
  contractMakes: boolean;
  /** false on the edit of a contract whose pieces are already held: «تصنيع» would make them wait. */
  madeAllowed?: boolean;
  onAdd: (o: OutsideLine) => void;
}) {
  const [kind, setKind] = useState<"MADE" | "DISPLAY" | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [isPiece, setIsPiece] = useState(false);
  const [qty, setQty] = useState("1");
  const [pieceQty, setPieceQty] = useState<Record<string, string>>({});
  const [otherName, setOtherName] = useState("");
  const [note, setNote] = useState("");
  const [place, setPlace] = useState(ownBranchId ?? "");
  const [remake, setRemake] = useState(false);
  const num = (v: string) => Number(normalizeDigits(v).trim() || "0");
  const n = num(qty);
  const names = categoryId ? categoryPieceNames(tree, categoryId) : [];
  const picked = [
    ...names.map((name) => ({ name, qty: num(pieceQty[name] ?? "") })),
    { name: otherName.trim(), qty: num(pieceQty[OTHER] ?? "") },
  ].filter((p) => p.qty !== 0);
  const badPieceQty = picked.some((p) => !Number.isInteger(p.qty) || p.qty < 0 || p.qty > 500) || picked.some((p) => !p.name);
  const qtyOk = isPiece && kind === "MADE" ? picked.length > 0 && !badPieceQty : Number.isInteger(n) && n >= 1 && n <= 500;
  const valid = !!kind && !!categoryId && qtyOk && note.trim().length >= 2 && (kind === "MADE" || !!place);

  function reset() {
    setKind(null);
    setCategoryId("");
    setIsPiece(false);
    setQty("1");
    setPieceQty({});
    setOtherName("");
    setNote("");
    setPlace(ownBranchId ?? "");
    setRemake(false);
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
          )
            .filter(([k]) => madeAllowed || k !== "MADE")
            .map(([k, label]) => (
            <Button key={k} size="sm" role="radio" aria-checked={kind === k} className={cn(kind === k && "bg-ink text-cream hover:bg-ink")} onClick={() => setKind(kind === k ? null : k)}>
              {label}
            </Button>
          ))}
        </div>
        {!madeAllowed ? (
          <p className="mt-2 text-[15px] text-ink-2" data-testid="made-not-allowed">
            «تصنيع» مش متاح هنا: قطع العقد ده محجوزة وتسليمه قريب، والتصنيع الخاص بيأخّر العقد كله. سجّله في عقد جديد.
          </p>
        ) : null}
        {kind ? (
          <div className="mt-3 rounded-[10px] border border-sand bg-band/40 p-3" data-testid="outside-form">
            <p className="mb-3 text-[15px] text-ink-2">
              {kind === "MADE"
                ? "بياخد مكانه في طاقة المصنع (الطقم بطقم، وكل قطعة بخُمس طقم). العقد كله بيتسلّم مرة واحدة بعد مدة التصنيع الخاص."
                : contractMakes
                  ? `طقم معروض موديله مش على السيستم. العقد فيه «تصنيع»، فالمعروض بيفضل مكانه وبيتعمله طقم جديد زيه (${remakeDays} يوم).`
                  : "طقم معروض موديله مش على السيستم، بيتباع طقم كامل. لو العميل هياخده دلوقتي، بياخد المعروض. لو هيستلم بعدين، المعروض يفضل مكانه ويتعمله واحد جديد زيه."}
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
            {kind === "DISPLAY" && !contractMakes && !remake && place && place !== ownBranchId ? (
              <p className="mb-3 rounded-[10px] border border-held bg-held-tint px-3 py-2 text-[15px] text-held" data-testid="floor-note">
                ده من أرضية فرع تاني: لازم مدير الشركة يوافق قبل ما العميل ياخده.
              </p>
            ) : null}
            {kind === "DISPLAY" && !contractMakes ? (
              <fieldset className="mb-3">
                <legend className="mb-1 text-[15px] font-medium">العميل هياخد إيه؟</legend>
                <div className="flex gap-2">
                  {[false, true].map((x) => (
                    <label key={String(x)} className={cn("flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-full border px-3 text-center text-[15px] font-medium", remake === x ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                      <input type="radio" name="out-remake" checked={remake === x} onChange={() => setRemake(x)} className="sr-only" />
                      {x ? `يتعمله جديد زيه (${remakeDays} يوم)` : "ياخد المعروض"}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {kind === "MADE" ? (
            <fieldset className="mb-3">
              <legend className="mb-1 text-[15px] font-medium">طقم ولا قطع؟</legend>
              <div className="flex gap-2">
                {[false, true].map((x) => (
                  <label key={String(x)} className={cn("flex h-12 flex-1 cursor-pointer items-center justify-center rounded-full border text-[15px] font-medium", isPiece === x ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                    <input type="radio" name="out-piece" checked={isPiece === x} onChange={() => setIsPiece(x)} className="sr-only" />
                    {x ? "قطع" : "طقم كامل"}
                  </label>
                ))}
              </div>
            </fieldset>
            ) : null}
            {isPiece && kind === "MADE" ? (
              <fieldset className="mb-3 rounded-[10px] border border-sand bg-surface p-3" data-testid="outside-pieces">
                <legend className="px-1 text-[15px] font-medium">اختار القطع وعدد كل واحدة</legend>
                {!categoryId ? <p className="text-[15px] text-ink-2">اختار القسم الأول</p> : null}
                <ul className="space-y-2">
                  {names.map((name) => {
                    const raw = pieceQty[name] ?? "";
                    return (
                      <li key={name} className="flex items-center gap-3">
                        <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3">
                          <input
                            type="checkbox"
                            checked={num(raw) > 0}
                            onChange={(e) => setPieceQty((x) => ({ ...x, [name]: e.target.checked ? "1" : "" }))}
                            className="size-5 accent-[#1C1917]"
                          />
                          <span>{name}</span>
                        </label>
                        <Input
                          aria-label={`عدد ${name}`}
                          value={raw}
                          placeholder="0"
                          onChange={(e) => setPieceQty((x) => ({ ...x, [name]: e.target.value }))}
                          inputMode="numeric"
                          dir="ltr"
                          className="num w-20 text-center"
                        />
                      </li>
                    );
                  })}
                  {categoryId ? (
                    <li className="flex items-center gap-3">
                      <Input aria-label="قطعة تانية" value={otherName} placeholder="قطعة تانية (اكتب اسمها)" onChange={(e) => setOtherName(e.target.value)} className="flex-1" />
                      <Input
                        aria-label="عدد القطعة التانية"
                        value={pieceQty[OTHER] ?? ""}
                        placeholder="0"
                        onChange={(e) => setPieceQty((x) => ({ ...x, [OTHER]: e.target.value }))}
                        inputMode="numeric"
                        dir="ltr"
                        className="num w-20 text-center"
                      />
                    </li>
                  ) : null}
                </ul>
                {badPieceQty ? <p role="alert" className="mt-2 text-[15px] text-danger">العدد من 0 لـ 500، والقطعة التانية محتاجة اسم</p> : null}
                {categoryId && !badPieceQty && !picked.length ? <p className="mt-2 text-[15px] text-ink-2">علّم القطع اللي العميل عايزها</p> : null}
              </fieldset>
            ) : (
              <Field label={kind === "DISPLAY" ? "عدد الأطقم المعروضة" : "عدد الأطقم"} htmlFor="out-qty" error={qtyOk ? undefined : "العدد من 1 لـ 500"}>
                <Input id="out-qty" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" dir="ltr" className="num w-24" />
              </Field>
            )}
            <Field label="ملاحظة" htmlFor="out-note" hint={kind === "MADE" ? "اسم الموديل واللون" : "اسم الموديل وشكل القطعة"}>
              <Textarea id="out-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            </Field>
            <div className="flex gap-2">
              <Button
                disabled={!valid}
                onClick={() => {
                  const asPieces = isPiece && kind === "MADE";
                  const pieces = asPieces ? picked : [];
                  onAdd({ kind: kind!, categoryId, isPiece: asPieces, qty: asPieces ? pieces.reduce((t, p) => t + p.qty, 0) : n, pieces, note: note.trim(), displayLocationId: kind === "DISPLAY" ? place : null, remake: kind === "DISPLAY" && (remake || contractMakes) });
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
