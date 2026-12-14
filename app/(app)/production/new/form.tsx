"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { FileText } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { createProductionAction } from "@/app/actions/production";
import { resolveColorsAction } from "@/app/actions/contracts";
import { ColorPartsEditor, draftValid, toParts, type DraftColor } from "@/components/domain/color-parts";
import { COLOR_CODE_MESSAGE } from "@/domain/catalog/color-spec";
import { normalizeDigits } from "@/domain/core/validation";
import { bytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { defaultNeededBy } from "@/domain/contracts/dates";

type Purpose = "CONTRACT" | "DISPLAY" | "STOCK";
const OTHER = "__color";
interface ShortContract {
  id: string;
  number: string;
  customer: string;
  promised: string | null;
  variants: Record<string, { requirementId: string; pieceSkuId: string; pieceName: string; short: number }[]>;
}

export function ProductionForm({
  tree,
  contracts,
  warehouses,
  initial,
  pdfMaxMb,
  bufferDays,
  today,
}: {
  tree: CatalogTree;
  contracts: ShortContract[];
  warehouses: { id: string; name: string }[];
  initial: { contractId?: string; variantId?: string; purpose?: string };
  pdfMaxMb: number;
  /** Follow-up 03 B: "مطلوب قبل" defaults to the promised date minus this. */
  bufferDays: number;
  today: string;
}) {
  const router = useRouter();
  const initContract = contracts.find((c) => c.id === initial.contractId);
  const [purpose, setPurpose] = useState<Purpose>(initContract ? "CONTRACT" : ((initial.purpose as Purpose) ?? "CONTRACT"));
  const [contractId, setContractId] = useState(initContract?.id ?? "");
  const initVariant = tree.variants.find((v) => v.id === initial.variantId);
  const initModel = tree.models.find((m) => m.id === initVariant?.modelId);
  const [categoryId, setCategoryId] = useState(initModel?.categoryId ?? "");
  const [modelId, setModelId] = useState(initModel?.id ?? "");
  const [variantId, setVariantId] = useState(initVariant?.id ?? "");
  const [mode, setMode] = useState<"SET" | "PIECE">("SET");
  const [sets, setSets] = useState("1");
  const [qtys, setQtys] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    if (initContract && initial.variantId) for (const r of initContract.variants[initial.variantId] ?? []) out[r.requirementId] = String(r.short);
    return out;
  });
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [notes, setNotes] = useState("");
  const [neededBy, setNeededBy] = useState(() => defaultNeededBy(initContract?.promised ?? null, bufferDays, today) ?? "");
  const [urgent, setUrgent] = useState(false);
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // "لون خاص" for display / stock requests: the colour being typed, and variants made here.
  const [color, setColor] = useState<DraftColor>([]);
  const [extra, setExtra] = useState<CatalogTree["variants"]>([]);
  const allVariants = useMemo(() => [...tree.variants, ...extra.filter((e) => !tree.variants.some((v) => v.id === e.id))], [tree, extra]);
  const colorA = useAction(resolveColorsAction);

  const contract = contracts.find((c) => c.id === contractId);
  const contractVariants = contract ? Object.keys(contract.variants) : [];
  const models = useMemo(() => tree.models.filter((m) => m.categoryId === categoryId && tree.variants.some((v) => v.modelId === m.id)), [tree, categoryId]);
  const variants = allVariants.filter((v) => v.modelId === modelId);
  const variant = allVariants.find((v) => v.id === variantId);
  const category = tree.categories.find((c) => c.id === categoryId);
  async function applyColor() {
    const res = await colorA.run({ modelId, colors: [toParts(color)], purpose: "production" });
    if (!res?.[0]) return;
    const { color: _c, ...v } = res[0];
    setExtra((x) => [...x.filter((e) => e.id !== v.id), v]);
    setVariantId(v.id);
    setColor([]);
  }
  const shortages = contract && variantId ? contract.variants[variantId] ?? [] : [];
  // Follow-up 03: the request is routed automatically to the division of the model's category.
  const routedTo = (() => {
    const m = tree.models.find((x) => x.id === variant?.modelId);
    return tree.categories.find((c) => c.id === m?.categoryId)?.divisionName ?? null;
  })();

  const a = useAction(createProductionAction, {
    success: (r) => `اتبعت للمصنع — ${r.code}`,
    onSuccess: (r) => router.push(`/production/${r.id}`),
  });

  function pickContract(id: string) {
    setContractId(id);
    const c = contracts.find((x) => x.id === id);
    setNeededBy(defaultNeededBy(c?.promised ?? null, bufferDays, today) ?? "");
    const firstVariant = c ? Object.keys(c.variants)[0] : undefined;
    selectVariant(firstVariant ?? "", c);
  }

  function selectVariant(id: string, c = contract) {
    const v = tree.variants.find((x) => x.id === id);
    const m = tree.models.find((x) => x.id === v?.modelId);
    setCategoryId(m?.categoryId ?? "");
    setModelId(m?.id ?? "");
    setVariantId(id);
    const q: Record<string, string> = {};
    if (c && id) for (const r of c.variants[id] ?? []) q[r.requirementId] = String(r.short);
    setQtys(q);
  }

  async function upload(f: File) {
    setUploadError(null);
    if (!f.name.toLowerCase().endsWith(".pdf") && f.type !== "application/pdf") return setUploadError("الملف لازم يكون PDF");
    if (f.size > pdfMaxMb * 1024 * 1024) return setUploadError(`الملف أكبر من ${pdfMaxMb} ميجا`);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", f);
      const r = await fetch("/api/attachments", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) setUploadError(j.error ?? "ما اترفعش — جرّب تاني");
      else setFile(j);
    } catch {
      setUploadError("ما اترفعش — النت فيه مشكلة، جرّب تاني");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function buildLines() {
    const n = (s: string) => Number(normalizeDigits(s || "0"));
    if (purpose === "CONTRACT") {
      return shortages
        .map((r) => ({ pieceSkuId: r.pieceSkuId, requirementId: r.requirementId, qty: n(qtys[r.requirementId] ?? "0") }))
        .filter((l) => l.qty > 0);
    }
    if (!variant) return [];
    if (mode === "SET") return variant.pieces.map((p) => ({ pieceSkuId: p.id, qty: p.qtyPerSet * n(sets) })).filter((l) => l.qty > 0);
    return variant.pieces.map((p) => ({ pieceSkuId: p.id, qty: n(qtys[p.id] ?? "0") })).filter((l) => l.qty > 0);
  }

  const lines = buildLines();
  const overShort = purpose === "CONTRACT" && shortages.some((r) => Number(normalizeDigits(qtys[r.requirementId] ?? "0")) > r.short);
  const canSubmit =
    !!variant && lines.length > 0 && !overShort && (purpose !== "CONTRACT" || (!!contract && !!file)) && (purpose !== "STOCK" || !!warehouseId) && !uploading;

  return (
    <div className="max-w-2xl space-y-4">
      <Card>
        <CardBody>
          <fieldset>
            <legend className="mb-1 font-medium">الطلب ده لإيه؟</legend>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["CONTRACT", "لعقد"],
                  ["DISPLAY", "للعرض في الفرع"],
                  ["STOCK", "للمخزون"],
                ] as const
              ).map(([k, l]) => (
                <label key={k} className={cn("flex min-h-12 cursor-pointer items-center justify-center rounded-full border px-2 text-center text-[15px] font-medium", purpose === k ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                  <input type="radio" name="purpose" className="sr-only" checked={purpose === k} onChange={() => setPurpose(k)} />
                  {l}
                </label>
              ))}
            </div>
          </fieldset>
        </CardBody>
      </Card>

      {purpose === "CONTRACT" ? (
        <Card>
          <CardBody>
            {contracts.length === 0 ? (
              <p className="text-ink-2">مفيش عقود مفتوحة فيها نواقص في فرعك.</p>
            ) : (
              <>
                <Field label="العقد" htmlFor="contract">
                  <Select id="contract" value={contractId} onChange={(e) => pickContract(e.target.value)}>
                    <option value="">اختار العقد</option>
                    {contracts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.number} — {c.customer}
                      </option>
                    ))}
                  </Select>
                </Field>
                {contract ? (
                  <Field label="الموديل والتشطيب (من نواقص العقد)" htmlFor="cvariant">
                    <Select id="cvariant" value={variantId} onChange={(e) => selectVariant(e.target.value)}>
                      {contractVariants.map((id) => {
                        const v = tree.variants.find((x) => x.id === id);
                        const m = tree.models.find((x) => x.id === v?.modelId);
                        return (
                          <option key={id} value={id}>
                            {m?.name} — {v?.finishName}
                          </option>
                        );
                      })}
                    </Select>
                  </Field>
                ) : null}
                {shortages.length ? (
                  <div>
                    <p className="mb-1 font-medium">القطع الناقصة بس (تقدر تقلل الكمية)</p>
                    <ul className="space-y-2">
                      {shortages.map((r) => (
                        <li key={r.requirementId} className="flex items-center justify-between gap-3">
                          <label htmlFor={`q-${r.requirementId}`}>
                            {r.pieceName} <span className="text-ink-2">(ناقص {r.short})</span>
                          </label>
                          <Input
                            id={`q-${r.requirementId}`}
                            className="w-24 text-center num"
                            inputMode="numeric"
                            dir="ltr"
                            value={qtys[r.requirementId] ?? ""}
                            onChange={(e) => setQtys((q) => ({ ...q, [r.requirementId]: e.target.value }))}
                            aria-invalid={Number(normalizeDigits(qtys[r.requirementId] ?? "0")) > r.short}
                          />
                        </li>
                      ))}
                    </ul>
                    {overShort ? <p className="mt-2 text-danger">مينفعش تطلب أكتر من الناقص</p> : null}
                  </div>
                ) : null}
              </>
            )}
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardBody>
            <div className="grid gap-x-3 sm:grid-cols-3">
              <Field label="الفئة" htmlFor="cat">
                <Select id="cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setModelId(""); setVariantId(""); }}>
                  <option value="">اختار</option>
                  {tree.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="الموديل" htmlFor="model">
                <Select id="model" value={modelId} disabled={!categoryId} onChange={(e) => { setModelId(e.target.value); setVariantId(""); }}>
                  <option value="">اختار</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </Field>
              <Field label="التشطيب" htmlFor="finish">
                <Select id="finish" value={variantId} disabled={!modelId} onChange={(e) => { setVariantId(e.target.value); setColor([]); }}>
                  <option value="">اختار</option>
                  {variants.map((v) => <option key={v.id} value={v.id}>{v.finishName}</option>)}
                  {category?.customColor && variants.length ? <option value={OTHER}>لون خاص (تنجيد / قشرة / دهان)</option> : null}
                </Select>
              </Field>
            </div>
            {variantId === OTHER ? (
              <div className="mb-4 space-y-3 rounded-[10px] border border-sand bg-band p-3">
                <p className="text-[15px] font-medium">اللون المطلوب</p>
                <ColorPartsEditor
                  id="pcolor"
                  label="اللون المطلوب"
                  value={color}
                  onChange={setColor}
                  defaultType={category?.uph ? "UPH" : "PNT"}
                  emptyLabel="ضيف نوع اللون (تنجيد، قشرة، دهان) وكوده."
                />
                {!draftValid(color) ? <p role="alert" className="text-[15px] text-danger">اكتب كود كل لون: {COLOR_CODE_MESSAGE}</p> : null}
                <Button onClick={applyColor} disabled={colorA.pending || !color.length || !draftValid(color)}>
                  {colorA.pending ? "لحظة..." : "اعرض القطع"}
                </Button>
                {colorA.error ? <p role="alert" className="text-[15px] text-danger">{colorA.error}</p> : null}
              </div>
            ) : null}
            {variant ? (
              <>
                <div className="mb-3 flex gap-2">
                  {(["SET", "PIECE"] as const).map((k) => (
                    <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k} className={cn("h-12 flex-1 rounded-full border text-[15px] font-medium", mode === k ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                      {k === "SET" ? "طقم كامل" : "قطع"}
                    </button>
                  ))}
                </div>
                {mode === "SET" ? (
                  <Field label="عدد الأطقم" htmlFor="sets" hint={variant.pieces.map((p) => `${p.name} ${p.qtyPerSet}`).join("، ")}>
                    <Input id="sets" value={sets} onChange={(e) => setSets(e.target.value)} inputMode="numeric" dir="ltr" className="w-28 num" />
                  </Field>
                ) : (
                  <ul className="space-y-2">
                    {variant.pieces.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3">
                        <label htmlFor={`p-${p.id}`}>{p.name}</label>
                        <Input id={`p-${p.id}`} className="w-24 text-center num" inputMode="numeric" dir="ltr" value={qtys[p.id] ?? ""} placeholder="0" onChange={(e) => setQtys((q) => ({ ...q, [p.id]: e.target.value }))} />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
            {purpose === "STOCK" ? (
              <Field label="المخزن" htmlFor="wh" className="mt-4">
                <Select id="wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              </Field>
            ) : null}
          </CardBody>
        </Card>
      )}

      <Card>
        <CardBody>
          <p className="mb-1 font-medium">ملف المواصفات PDF {purpose === "CONTRACT" ? "(مطلوب)" : "(اختياري)"}</p>
          {file ? (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand px-3 py-2">
              <span className="flex items-center gap-2">
                <FileText className="size-5" aria-hidden /> {file.name} <span className="text-ink-2 num">({bytes(file.size)})</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => fileRef.current?.click()}>
                غيّر الملف
              </Button>
            </div>
          ) : (
            <Button onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? "بيترفع..." : "ارفع PDF"}
            </Button>
          )}
          <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="ملف PDF" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          {uploadError ? <p role="alert" className="mt-2 text-danger">{uploadError}</p> : null}
          <p className="mt-2 text-[14px] text-ink-2">أقصى حجم {pdfMaxMb} ميجا</p>
        </CardBody>
      </Card>

      {routedTo ? (
        <p className="rounded-[10px] bg-band px-4 py-3 font-medium" data-testid="routed-to">
          هيروح لـ: {routedTo}
        </p>
      ) : null}

      <Card>
        <CardBody>
          <Field label="ملاحظات للمصنع" htmlFor="notes">
            <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </Field>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <Field
              label="مطلوب قبل"
              htmlFor="needed"
              hint={purpose === "CONTRACT" && contract?.promised ? `ميعاد العميل ${contract.promised} ناقص ${bufferDays} أيام للمخزن` : undefined}
            >
              <Input id="needed" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} dir="ltr" />
            </Field>
            <label className="mb-4 flex min-h-12 items-center gap-3 self-end">
              <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="size-5 accent-[#1C1917]" />
              <span className="font-medium">عاجل</span>
            </label>
          </div>
        </CardBody>
      </Card>

      {a.error ? (
        <p role="alert" className="rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
          {a.error}
        </p>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        className="w-full sm:w-auto"
        disabled={!canSubmit || a.pending}
        onClick={() =>
          a.run({
            purpose,
            contractId: purpose === "CONTRACT" ? contractId : null,
            variantId,
            destinationLocationId: purpose === "STOCK" ? warehouseId : null,
            attachmentId: file?.id ?? null,
            notes: notes || null,
            neededBy: neededBy || null,
            urgent,
            lines,
          })
        }
      >
        {a.pending ? "بيتبعت..." : "إرسال للمصنع"}
      </Button>
      {purpose === "CONTRACT" && !file ? <p className="text-[15px] text-ink-2">لازم ترفع ملف المواصفات عشان تبعت طلب العقد.</p> : null}
    </div>
  );
}
