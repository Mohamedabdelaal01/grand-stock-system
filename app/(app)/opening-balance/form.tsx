"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { ModelSearch } from "@/components/domain/model-search";
import { useAction } from "@/hooks/use-action";
import { openingBalanceAction } from "@/app/actions/ops";
import { resolveColorsAction } from "@/app/actions/contracts";
import { PhotoPicker } from "@/components/domain/photo-picker";
import { ColorPartsEditor, draftValid, toParts, type DraftColor } from "@/components/domain/color-parts";
import { COLOR_CODE_MESSAGE } from "@/domain/catalog/color-spec";
import { normalizeDigits } from "@/domain/core/validation";
import type { CatalogTree } from "@/domain/queries/catalog";

type St = "IN_STOCK" | "ON_DISPLAY" | "DAMAGED";
type Row = {
  key: number;
  modelId: string;
  /** A variant id, or OTHER while the colour code is being typed. */
  variantId: string;
  qty: Record<string, string>;
  status: St;
  color: DraftColor;
  photoIds: string[];
  /** DECISIONS 106: the warehouse bay, and a part missing from each piece of a kind. */
  bin: string;
  parts: Record<string, string>;
  partOpen: Record<string, boolean>;
};
const OTHER = "__other";
const newRow = (status: St = "IN_STOCK"): Row => ({ key: Date.now() + Math.random(), modelId: "", variantId: "", qty: {}, status, color: [], photoIds: [], bin: "", parts: {}, partOpen: {} });

const STATUS: Record<St, string> = { IN_STOCK: "سليمة في المخزن", ON_DISPLAY: "معروضة", DAMAGED: "تالفة" };

export function OpeningBalanceForm({ tree, locations, labels, canPrint, showroom = false, bins = [] }: { tree: CatalogTree; locations: { id: string; nameAr: string; type: string }[]; labels: boolean; canPrint: boolean; showroom?: boolean; bins?: string[] }) {
  /** A branch manager records his showroom: lines start as "معروضة". */
  const first: St = showroom ? "ON_DISPLAY" : "IN_STOCK";
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [rows, setRows] = useState<Row[]>([newRow(first)]);
  const inWarehouse = locations.find((l) => l.id === loc)?.type === "WAREHOUSE";
  const [done, setDone] = useState<{ count: number; first?: string; last?: string; unitIds: string[] } | null>(null);
  // Colour variants made here ("لون مختلف"), merged into the catalog until the page reloads.
  const [extra, setExtra] = useState<CatalogTree["variants"]>([]);
  const allVariants = useMemo(() => [...tree.variants, ...extra.filter((e) => !tree.variants.some((v) => v.id === e.id))], [tree, extra]);
  const colorA = useAction(resolveColorsAction);
  const a = useAction(openingBalanceAction, {
    success: (r) => `اتضاف ${r.count} قطعة`,
    onSuccess: (r) => {
      setDone(r);
      setRows([newRow(first)]);
    },
  });
  const n = (s: string | undefined) => Number(normalizeDigits(s || "0"));
  const payload = rows.flatMap((r) => {
    const v = allVariants.find((x) => x.id === r.variantId);
    if (!v) return [];
    return v.pieces
      .filter((p) => n(r.qty[p.id]) > 0)
      .map((p) => ({
        pieceSkuId: p.id,
        qty: n(r.qty[p.id]),
        status: r.status,
        photoIds: r.photoIds.length ? r.photoIds : undefined,
        bin: inWarehouse && r.bin ? r.bin : null,
        missingPart: r.partOpen[p.id] && r.parts[p.id]?.trim() ? r.parts[p.id]!.trim() : null,
      }));
  });
  const invalid = rows.some((r) => Object.values(r.qty).some((q) => q !== "" && (!Number.isInteger(n(q)) || n(q) < 0 || n(q) > 500)));
  const shortPart = rows.some((r) => Object.entries(r.partOpen).some(([id, open]) => open && (r.parts[id] ?? "").trim().length === 1));
  const total = payload.reduce((s, p) => s + p.qty, 0);
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  async function applyColor(r: Row) {
    const parts = toParts(r.color);
    const res = await colorA.run({ modelId: r.modelId, colors: [parts.length ? parts : ""], purpose: "stock" });
    if (!res?.[0]) return;
    const { color: _c, ...v } = res[0];
    setExtra((x) => [...x.filter((e) => e.id !== v.id), v]);
    set(r.key, { variantId: v.id, qty: {} });
  }

  return (
    <div className="space-y-4">
      {done ? (
        <div className="rounded-[10px] border border-success bg-success-tint p-4 text-success" role="status">
          <p className="font-bold">
            اتضاف {done.count} قطعة{labels && done.first ? <> (من <bdi dir="ltr">{done.first}</bdi> لـ <bdi dir="ltr">{done.last}</bdi>)</> : null}.
          </p>
          {canPrint ? (
            <Button asChild variant="primary" className="mt-2">
              <a href={`/labels?units=${done.unitIds.join(",")}`} target="_blank" rel="noopener">اطبع الملصقات</a>
            </Button>
          ) : labels ? (
            <p className="mt-1 text-[15px]">الملصقات بقت في طابور الطباعة عند مدير المخزن.</p>
          ) : null}
        </div>
      ) : null}
      <Field label="المكان" htmlFor="obl">
        <Select id="obl" value={loc} onChange={(e) => setLoc(e.target.value)} className="max-w-xs">
          {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
        </Select>
      </Field>
      {rows.map((r, i) => {
        const variants = allVariants.filter((v) => v.modelId === r.modelId);
        const v = allVariants.find((x) => x.id === r.variantId);
        const uph = tree.categories.find((c) => c.id === tree.models.find((m) => m.id === r.modelId)?.categoryId)?.uph;
        const badColor = !draftValid(r.color);
        return (
          <fieldset key={r.key} className="rounded-[10px] border border-sand bg-surface p-4">
            <legend className="px-1 font-bold">سطر {i + 1}</legend>
            <Field label="الموديل" htmlFor={`m${r.key}`}>
              <ModelSearch
                id={`m${r.key}`}
                tree={tree}
                value={r.modelId}
                onPick={(id) => set(r.key, { modelId: id, variantId: "", qty: {}, color: [] })}
                onClear={() => set(r.key, { modelId: "", variantId: "", qty: {}, color: [] })}
              />
            </Field>
            <div className="grid gap-x-3 sm:grid-cols-2">
              <Field label="اللون" htmlFor={`v${r.key}`}>
                <Select id={`v${r.key}`} value={r.variantId} disabled={!r.modelId} onChange={(e) => set(r.key, { variantId: e.target.value, qty: {}, color: [] })}>
                  <option value="">اختار</option>
                  {variants.map((x) => <option key={x.id} value={x.id}>{x.finishName}</option>)}
                  {variants.length ? <option value={OTHER}>لون مختلف…</option> : null}
                </Select>
              </Field>
              <Field label="الحالة" htmlFor={`s${r.key}`}>
                <Select id={`s${r.key}`} value={r.status} onChange={(e) => set(r.key, { status: e.target.value as St })}>
                  {Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              {inWarehouse && bins.length ? (
                <Field label="مكان التسكين" htmlFor={`b${r.key}`}>
                  <Select id={`b${r.key}`} value={r.bin} onChange={(e) => set(r.key, { bin: e.target.value })}>
                    <option value="">من غير مكان</option>
                    {bins.map((b) => <option key={b} value={b}>{b}</option>)}
                  </Select>
                </Field>
              ) : null}
            </div>
            {r.variantId === OTHER ? (
              <div className="mb-3 space-y-3 rounded-[10px] border border-sand bg-band p-3">
                <p className="text-[15px] font-medium">اللون المختلف</p>
                <ColorPartsEditor
                  id={`c${r.key}`}
                  label={`سطر ${i + 1}`}
                  value={r.color}
                  onChange={(color) => set(r.key, { color })}
                  defaultType={uph ? "UPH" : "PNT"}
                  emptyLabel="ضيف نوع اللون (تنجيد، قشرة، دهان) وكوده. لو الكود مش معروف سيبها كده وهتتسجل لون مختلف من غير كود."
                />
                {badColor ? <p role="alert" className="text-[15px] text-danger">اكتب كود كل لون: {COLOR_CODE_MESSAGE}</p> : null}
                <Button onClick={() => applyColor(r)} disabled={colorA.pending || badColor}>
                  {colorA.pending ? "لحظة..." : "اعرض القطع"}
                </Button>
                {colorA.error ? <p role="alert" className="w-full text-[15px] text-danger">{colorA.error}</p> : null}
              </div>
            ) : null}
            {v ? (
              <>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {v.pieces.map((p) => (
                    <li key={p.id}>
                      <div className="flex items-center justify-between gap-3">
                        <label htmlFor={`q${r.key}${p.id}`}>{p.name}</label>
                        <Input id={`q${r.key}${p.id}`} className="w-24 text-center num" dir="ltr" inputMode="numeric" placeholder="0"
                          value={r.qty[p.id] ?? ""} onChange={(e) => set(r.key, { qty: { ...r.qty, [p.id]: e.target.value } })} />
                      </div>
                      {r.partOpen[p.id] ? (
                        <Input aria-label={`الجزء الناقص من ${p.name}`} className="mt-1" placeholder="ناقصها إيه؟ مثلاً برواز" maxLength={200}
                          value={r.parts[p.id] ?? ""} onChange={(e) => set(r.key, { parts: { ...r.parts, [p.id]: e.target.value } })} />
                      ) : n(r.qty[p.id]) > 0 ? (
                        <button type="button" className="mt-1 min-h-9 text-[15px] text-ink-2 underline underline-offset-4" onClick={() => set(r.key, { partOpen: { ...r.partOpen, [p.id]: true } })}>
                          ناقصها جزء؟
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {Object.values(r.partOpen).some(Boolean) ? (
                  <p className="mt-2 text-[15px] text-ink-2">الجزء الناقص بيتسجل على كل قطع النوع ده في السطر. لو قطعة واحدة بس اللي ناقصة، سجّلها في سطر لوحدها. ولو القطعة كلها مش موجودة (زي الكراسي) متكتبهاش أصلاً.</p>
                ) : null}
              </>
            ) : null}
            {v ? (
              <div className="mt-3">
                <p className="mb-1 text-[15px] font-medium">صور القطع (اختياري)</p>
                <p className="mb-2 text-[15px] text-ink-2">مفيدة للمعروض بلون مختلف: كل الفروع هتشوف الصورة في صفحة المخزون.</p>
                <PhotoPicker id={`p${r.key}`} kind="UNIT_PHOTO" value={r.photoIds} onChange={(ids) => set(r.key, { photoIds: ids })} />
              </div>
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
        <Button variant="secondary" onClick={() => setRows((rs) => [...rs, newRow(first)])}>
          <Plus className="size-4" aria-hidden /> سطر كمان
        </Button>
        <Button variant="primary" disabled={!loc || !total || invalid || shortPart || a.pending} onClick={() => a.run({ locationId: loc, rows: payload })}>
          {a.pending ? "بيتسجل..." : `سجّل ${total} قطعة`}
        </Button>
      </div>
      {invalid ? <p className="text-danger">الكمية لازم تكون رقم من 0 لـ 500</p> : null}
    </div>
  );
}
