"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import type { ContractRequestResult, PreviewPiece } from "@/domain/contracts/service";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Card, CardBody } from "@/components/ui/card";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { useLive } from "@/components/shell/live";
import { createContractAction, previewContractAction, resolveColorsAction } from "@/app/actions/contracts";
import { ColorPartsEditor, draftValid, toParts, type DraftColor } from "@/components/domain/color-parts";
import { COLOR_CODE_MESSAGE, colorKey } from "@/domain/catalog/color-spec";
import { ModelImage } from "@/components/domain/model-image";
import { EG_MOBILE, normalizeDigits } from "@/domain/core/validation";
import { cn } from "@/lib/utils";

interface Line {
  variantId: string;
  kind: "SET" | "PIECE";
  pieceSkuId?: string;
  qty: number;
  fromDisplay: boolean;
}

const STEPS = ["العقد والعميل", "القطع", "مراجعة"];

export function ContractWizard({
  tree,
  displayAllowed,
  isManager,
  holdHours,
  promisedRequired,
  today,
}: {
  tree: CatalogTree;
  displayAllowed: boolean;
  isManager: boolean;
  holdHours: number;
  /** Follow-up 03 B: PROMISED_DATE_REQUIRED. */
  promisedRequired: boolean;
  /** Cairo day (YYYY-MM-DD), the earliest allowed promised date. */
  today: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [contractNumber, setContractNumber] = useState("");
  const [promised, setPromised] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>([]);
  // Colour variants created from this form ("لون خاص"), merged into the catalog until the page reloads.
  const [colorVariants, setColorVariants] = useState<CatalogTree["variants"]>([]);
  const fullTree = useMemo(
    () => ({ ...tree, variants: [...tree.variants, ...colorVariants.filter((c) => !tree.variants.some((v) => v.id === c.id))] }),
    [tree, colorVariants],
  );
  const [preview, setPreview] = useState<PreviewPiece[] | null>(null);

  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ContractRequestResult | null>(null);

  const previewA = useAction(previewContractAction, {
    onSuccess: (d) => {
      setPreview(d.pieces);
      setChanged(new Set());
    },
  });
  const createA = useAction(createContractAction, {
    success: (r) =>
      r.changes.length
        ? ""
        : r.reservationStatus === "PENDING"
          ? "اتبعت لمدير الفرع"
          : r.reservationStatus === "APPROVED"
            ? "اتسكّنت على العقد"
            : "العقد اتسجل — مدير الفرع هيطلب التصنيع",
    onSuccess: (r) => {
      if (r.changes.length) setResult(r);
      else router.push(`/contracts/${r.contractId}?new=1`);
    },
  });

  const previewRef = useRef(preview);
  useEffect(() => {
    previewRef.current = preview;
  });
  useLiveReview(step === 2 && !!preview && !result && !createA.pending, preview, lines, (next) => {
    const prev = new Map((previewRef.current ?? []).map((p) => [p.key, p]));
    const moved = next.filter((p) => {
      const o = prev.get(p.key);
      return o && (o.willHold !== p.willHold || o.short !== p.short);
    });
    if (moved.length) setChanged((c) => new Set([...c, ...moved.map((p) => p.key)]));
    setPreview(next);
  });

  if (result && preview) {
    return <ChangeResult result={result} preview={preview} isManager={isManager} onDone={() => router.push(`/contracts/${result.contractId}?new=1`)} />;
  }

  function validateStep1() {
    const e: Record<string, string> = {};
    if (!contractNumber.trim()) e.contractNumber = "اكتب رقم العقد";
    if (customerName.trim().length < 2) e.customerName = "اكتب اسم العميل";
    const p = normalizeDigits(customerPhone).replace(/[\s-]/g, "");
    if (!EG_MOBILE.test(p)) e.customerPhone = "رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015";
    if (promisedRequired && !promised) e.promisedDeliveryDate = "اكتب ميعاد التسليم المتفق عليه مع العميل";
    else if (promised && promised < today) e.promisedDeliveryDate = "الميعاد لازم يكون النهارده أو بعد كده";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function goReview() {
    setPreview(null);
    setStep(2);
    await previewA.run({ lines });
  }

  return (
    <div className="max-w-2xl">
      <ol className="mb-5 flex gap-2" aria-label="الخطوات">
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={i === step ? "step" : undefined}
            className={cn(
              "flex-1 rounded-full border px-3 py-1.5 text-center text-[14px] font-medium",
              i === step ? "border-ink bg-ink text-cream" : i < step ? "border-sand bg-surface text-ink" : "border-sand bg-band text-ink-2",
            )}
          >
            {s}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <Card>
          <CardBody>
            <Field label="رقم العقد" htmlFor="cn" error={errors.contractNumber}>
              <Input id="cn" value={contractNumber} onChange={(e) => setContractNumber(e.target.value)} dir="ltr" inputMode="text" aria-invalid={!!errors.contractNumber} className="font-mono" />
            </Field>
            <Field label="اسم العميل" htmlFor="cname" error={errors.customerName}>
              <Input id="cname" value={customerName} onChange={(e) => setCustomerName(e.target.value)} aria-invalid={!!errors.customerName} />
            </Field>
            <Field label="موبايل العميل" htmlFor="cphone" error={errors.customerPhone}>
              <Input id="cphone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" aria-invalid={!!errors.customerPhone} />
            </Field>
            <Field
              label="ميعاد التسليم المتفق عليه مع العميل"
              htmlFor="cpromised"
              error={errors.promisedDeliveryDate}
              hint="العقد بيتسلّم للعميل مرة واحدة كامل، والمصنع بيشتغل على الميعاد ده."
            >
              <Input id="cpromised" type="date" min={today} value={promised} onChange={(e) => setPromised(e.target.value)} dir="ltr" aria-invalid={!!errors.promisedDeliveryDate} className="w-48" />
            </Field>
            <Button variant="primary" className="w-full sm:w-auto" onClick={() => validateStep1() && setStep(1)}>
              التالي: القطع
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {step === 1 ? (
        <>
          <AddItem
            tree={fullTree}
            displayAllowed={displayAllowed}
            onAdd={(added, newVariants) => {
              if (newVariants.length) setColorVariants((x) => [...x.filter((v) => !newVariants.some((n) => n.id === v.id)), ...newVariants]);
              setLines((x) => [...x, ...added]);
            }}
          />
          <h2 className="mb-2 mt-5 text-lg">القطع اللي في العقد</h2>
          {lines.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-6 text-center text-ink-2">لسه ما ضفتش قطع — اختار الموديل وضيفه</p>
          ) : (
            <ul className="space-y-2">
              {lines.map((l, i) => (
                <li key={i} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
                  <span>{describeLine(fullTree, l)}</span>
                  <Button size="icon" variant="ghost" aria-label="شيل" onClick={() => setLines((x) => x.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex gap-2">
            <Button onClick={() => setStep(0)}>رجوع</Button>
            <Button variant="primary" disabled={!lines.length || previewA.pending} onClick={goReview}>
              التالي: مراجعة
            </Button>
          </div>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Card className="mb-4">
            <CardBody>
              <p>
                عقد رقم <bdi dir="ltr" className="font-mono">{contractNumber}</bdi> — {customerName} — <bdi dir="ltr">{customerPhone}</bdi>
              </p>
              {promised ? <p className="text-ink-2">ميعاد التسليم: <bdi dir="ltr" className="num">{promised}</bdi></p> : null}
            </CardBody>
          </Card>
          {!preview ? (
            <p role="status" className="text-ink-2">
              {previewA.error ?? "بنشوف المتاح..."}
            </p>
          ) : (
            <ul className="space-y-2" aria-live="polite">
              {preview.map((p) => (
                <li
                  key={p.key}
                  data-piece={p.key}
                  className={cn("rounded-[10px] border bg-surface px-3 py-2", changed.has(p.key) ? "border-held" : "border-sand")}
                >
                  {changed.has(p.key) ? (
                    <p className="mb-1 text-[14px] font-semibold text-held" role="status">
                      اتغيّرت دلوقتي
                    </p>
                  ) : null}
                  <p className="font-medium">
                    {p.pieceName} — {p.modelName} {p.finishName} <span className="num">× {p.qty}</span>
                    {p.fromDisplay ? <span className="text-ink-2"> (من المعروض)</span> : null}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {p.willHold > 0 ? (
                      <ToneBadge tone="held">
                        موجود {p.willHold} — {isManager ? "هيتسكّن على العقد" : "هيتمسك لحد موافقة مدير الفرع"}
                      </ToneBadge>
                    ) : null}
                    {p.short > 0 ? <ToneBadge tone="prod">ناقص {p.short} — مدير الفرع هيطلب تصنيعه</ToneBadge> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!isManager && preview?.some((p) => p.willHold) ? (
            <p className="mt-3 text-[15px] text-ink-2">القطع الموجودة هتفضل ممسوكة {holdHours} ساعة لحد ما مدير الفرع يوافق.</p>
          ) : null}
          <div className="mt-5 flex gap-2">
            <Button onClick={() => setStep(1)} disabled={createA.pending}>
              رجوع
            </Button>
            <Button
              variant="primary"
              disabled={!preview || createA.pending}
              onClick={() =>
                createA.run({
                  contractNumber,
                  customerName,
                  customerPhone,
                  promisedDeliveryDate: promised || null,
                  lines,
                  snapshot: preview?.map((p) => ({ lineRef: p.key, pieceSkuId: p.pieceSkuId, expected: p.willHold })),
                })
              }
            >
              {createA.pending ? "بيتسجل..." : isManager ? "سجّل العقد" : "ابعت لمدير الفرع"}
            </Button>
          </div>
          {createA.error ? (
            <p role="alert" className="mt-3 rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
              {createA.error}
            </p>
          ) : null}
        </>
      ) : null}
      <p className="mt-6 text-[15px] text-ink-2">
        لو العقد ده متسجل قبل كده باسمك، القطع الجديدة هتتضاف عليه. <Link href="/contracts" className="underline">عقودي</Link>
      </p>
    </div>
  );
}

/**
 * A1: while the review step is open, re-run the read-only availability check whenever a stock
 * or hold event arrives for one of the pieces on screen. Nothing on the form is reset.
 */
function useLiveReview(active: boolean, preview: PreviewPiece[] | null, lines: Line[], onFresh: (p: PreviewPiece[]) => void) {
  const { subscribe } = useLive();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onFresh);
  useEffect(() => {
    latest.current = onFresh;
  });
  const pieceIds = useMemo(() => new Set(preview?.map((p) => p.pieceSkuId) ?? []), [preview]);
  const recheck = useCallback(async () => {
    const res = await previewContractAction({ lines, requestId: crypto.randomUUID() }).catch(() => null);
    if (res?.ok) latest.current(res.data.pieces);
  }, [lines]);
  useEffect(() => {
    if (!active) return;
    const off = subscribe((e) => {
      if (e.type !== "stock" && e.type !== "reservation") return;
      if (e.type === "stock" && e.ids.length && !e.ids.some((id) => pieceIds.has(id))) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(recheck, 400);
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [active, subscribe, pieceIds, recheck]);
}

function statusLine(held: number, short: number, isManager: boolean) {
  const parts: string[] = [];
  if (held) parts.push(`موجود ${held} — ${isManager ? "اتسكّن على العقد" : "اتمسك لحد موافقة مدير الفرع"}`);
  if (short) parts.push(`ناقص ${short}`);
  return parts.join(" · ");
}

/** A3: shown only when what was held on submit differs from the review step. Needs a tap. */
function ChangeResult({ result, preview, isManager, onDone }: { result: ContractRequestResult; preview: PreviewPiece[]; isManager: boolean; onDone: () => void }) {
  const names = new Map(preview.map((p) => [p.key, `${p.pieceName} — ${p.modelName} ${p.finishName}`]));
  const byRef = new Map(result.pieces.map((p) => [p.lineRef, p]));
  return (
    <div className="max-w-2xl" role="alertdialog" aria-labelledby="chg-title">
      <h2 id="chg-title" className="mb-1 text-xl">
        {isManager ? "اتسجل، بس فيه تغيير" : "اتبعت، بس فيه تغيير"}
      </h2>
      <p className="mb-4 text-ink-2">
        عقد رقم <bdi dir="ltr" className="font-mono">{result.contractNumber}</bdi> اتسجل. المخزون اتغيّر وانت بتراجع:
      </p>
      <ul className="mb-5 space-y-2">
        {result.changes.map((c) => {
          const p = byRef.get(c.lineRef);
          return (
            <li key={c.lineRef} className="rounded-[10px] border border-held bg-surface px-3 py-2">
              <p className="font-medium">{names.get(c.lineRef) ?? ""}</p>
              <p>{c.kind === "TAKEN" ? "القطعة دي اتمسكت لطلب تاني، بقت ناقصة" : "القطعة دي بقت موجودة واتمسكت"}</p>
              {p ? <p className="text-[15px] text-ink-2">دلوقتي: {statusLine(p.held, p.short, isManager)}</p> : null}
            </li>
          );
        })}
      </ul>
      <h3 className="mb-2 text-lg">كل القطع</h3>
      <ul className="mb-4 space-y-2">
        {result.pieces.map((p) => (
          <li key={p.lineRef} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
            <p className="font-medium">
              {names.get(p.lineRef) ?? ""} <span className="num">× {p.qty}</span>
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {p.held ? <ToneBadge tone={isManager ? "reserved" : "held"}>موجود {p.held}</ToneBadge> : null}
              {p.short ? <ToneBadge tone="prod">ناقص {p.short}</ToneBadge> : null}
            </div>
          </li>
        ))}
      </ul>
      {result.short ? (
        <p className="mb-4 text-ink-2">{isManager ? "الناقص هيظهر في صفحة العقد تطلب تصنيعه" : "الناقص هيظهر عند مدير الفرع يطلب تصنيعه"}</p>
      ) : null}
      <Button variant="primary" className="w-full sm:w-auto" onClick={onDone}>
        تمام
      </Button>
    </div>
  );
}

function describeLine(tree: CatalogTree, l: Line) {
  const v = tree.variants.find((x) => x.id === l.variantId);
  const m = tree.models.find((x) => x.id === v?.modelId);
  const piece = l.kind === "PIECE" ? v?.pieces.find((p) => p.id === l.pieceSkuId)?.name : "طقم كامل";
  return `${m?.name ?? ""} ${v?.finishName ?? ""} — ${piece} × ${l.qty}${l.fromDisplay ? " (من المعروض)" : ""}`;
}

const CUSTOM = "__color";

function AddItem({
  tree,
  displayAllowed,
  onAdd,
}: {
  tree: CatalogTree;
  displayAllowed: boolean;
  onAdd: (lines: Line[], newVariants: CatalogTree["variants"]) => void;
}) {
  const [categoryId, setCategoryId] = useState("");
  const [modelId, setModelId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [kind, setKind] = useState<"SET" | "PIECE">("SET");
  const [pieceSkuId, setPieceSkuId] = useState("");
  const [qty, setQty] = useState("1");
  const [fromDisplay, setFromDisplay] = useState(false);
  /** "لون خاص": the colour parts per piece name (none = استاندر). */
  const [colors, setColors] = useState<Record<string, DraftColor>>({});
  /** Reshapeable sets (انتريهات/ركنات, غرف نوم), طقم كامل: how many of each piece in this customer's set (e.g. one فوتيه instead of two). */
  const [perPiece, setPerPiece] = useState<Record<string, string>>({});
  const resolveA = useAction(resolveColorsAction);
  const category = tree.categories.find((c) => c.id === categoryId);
  const model = tree.models.find((m) => m.id === modelId);
  const models = useMemo(() => tree.models.filter((m) => m.categoryId === categoryId && tree.variants.some((v) => v.modelId === m.id)), [tree, categoryId]);
  const variants = useMemo(() => tree.variants.filter((v) => v.modelId === modelId), [tree, modelId]);
  const custom = variantId === CUSTOM;
  // A custom colour copies the standard variant's set (the one without a colour code).
  const base = custom ? (variants.find((v) => v.sku.endsWith("-STD")) ?? variants.find((v) => !v.sku.includes("-C-") && !v.sku.endsWith("-X-OTHER")) ?? variants[0]) : undefined;
  const variant = custom ? base : variants.find((v) => v.id === variantId);
  const n = Number(normalizeDigits(qty));
  const piecesInPlay = variant ? (kind === "SET" ? variant.pieces : variant.pieces.filter((p) => p.id === pieceSkuId)) : [];
  const badColor = custom && piecesInPlay.some((p) => !draftValid(colors[p.name] ?? []));
  const adjustable = !!category?.adjustableSet && kind === "SET";
  const defaultType = category?.uph ? "UPH" : "PNT";
  const perSet = (p: { name: string; qtyPerSet: number }) => {
    const raw = perPiece[p.name];
    return raw === undefined ? p.qtyPerSet : Number(normalizeDigits(raw));
  };
  const badSetQty = adjustable && (piecesInPlay.some((p) => !Number.isInteger(perSet(p)) || perSet(p) < 0 || perSet(p) > 50) || piecesInPlay.every((p) => perSet(p) === 0));
  const valid = variant && Number.isInteger(n) && n >= 1 && n <= 500 && (kind === "SET" || pieceSkuId) && !badColor && !badSetQty;

  function reset() {
    setQty("1");
    setPieceSkuId("");
    setFromDisplay(false);
    setColors({});
    setPerPiece({});
  }

  async function add() {
    if (!variant) return;
    const picked = piecesInPlay.map((p) => {
      const parts = custom ? toParts(colors[p.name] ?? []) : [];
      return { piece: p, parts, color: colorKey(parts), per: adjustable ? perSet(p) : p.qtyPerSet };
    });
    const wanted = [...new Map(picked.filter((x) => x.color).map((x) => [x.color, x.parts])).values()];
    let byColor = new Map<string, CatalogTree["variants"][number]>();
    let newVariants: CatalogTree["variants"] = [];
    if (wanted.length) {
      const r = await resolveA.run({ modelId, colors: wanted });
      if (!r) return;
      byColor = new Map(r.map(({ color, ...v }) => [color, v]));
      newVariants = [...byColor.values()];
    }
    const variantFor = (color: string) => (color ? byColor.get(color)! : variant);
    if (kind === "PIECE") {
      const { piece, color } = picked[0]!;
      const v = variantFor(color);
      const ps = v.pieces.find((p) => p.name === piece.name);
      if (ps) onAdd([{ variantId: v.id, kind: "PIECE", pieceSkuId: ps.id, qty: n, fromDisplay }], newVariants);
    } else if (picked.every((x) => x.color === picked[0]!.color && x.per === x.piece.qtyPerSet)) {
      onAdd([{ variantId: variantFor(picked[0]!.color).id, kind: "SET", qty: n, fromDisplay }], newVariants);
    } else {
      // Different colours or quantities in one set: one line per piece, each in its colour.
      const lines: Line[] = [];
      for (const { piece, color, per } of picked) {
        if (!per) continue;
        const v = variantFor(color);
        const ps = v.pieces.find((p) => p.name === piece.name);
        if (ps) lines.push({ variantId: v.id, kind: "PIECE", pieceSkuId: ps.id, qty: per * n, fromDisplay });
      }
      onAdd(lines, newVariants);
    }
    reset();
  }

  return (
    <Card>
      <CardBody>
        <div className="grid gap-x-3 sm:grid-cols-3">
          <Field label="الفئة" htmlFor="cat">
            <Select id="cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setModelId(""); setVariantId(""); setColors({}); setPerPiece({}); }}>
              <option value="">اختار</option>
              {tree.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="الموديل" htmlFor="model">
            <Select id="model" value={modelId} disabled={!categoryId} onChange={(e) => { setModelId(e.target.value); setVariantId(""); setColors({}); setPerPiece({}); }}>
              <option value="">اختار</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label={category?.customColor ? "اللون" : "التشطيب"} htmlFor="finish">
            <Select id="finish" value={variantId} disabled={!modelId} onChange={(e) => { setVariantId(e.target.value); setPieceSkuId(""); setColors({}); setPerPiece({}); }}>
              <option value="">اختار</option>
              {variants.map((v) => <option key={v.id} value={v.id}>{v.finishName}</option>)}
              {category?.customColor && variants.length ? <option value={CUSTOM}>لون خاص (تنجيد / قشرة / دهان)</option> : null}
            </Select>
          </Field>
        </div>
        {model ? <ModelImage url={model.imageUrl} name={model.name} size="lg" className="mb-4" /> : null}
        {variant ? (
          <>
            <fieldset className="mb-4">
              <legend className="mb-1 text-[15px] font-medium">طقم ولا قطع؟</legend>
              <div className="flex gap-2">
                {(["SET", "PIECE"] as const).map((k) => (
                  <label key={k} className={cn("flex h-12 flex-1 cursor-pointer items-center justify-center rounded-full border text-[15px] font-medium", kind === k ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                    <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
                    {k === "SET" ? "طقم كامل" : "قطع"}
                  </label>
                ))}
              </div>
              {kind === "SET" && !custom && !adjustable ? (
                <p className="mt-2 text-[15px] text-ink-2">الطقم: {variant.pieces.map((p) => `${p.name} ${p.qtyPerSet}`).join("، ")}</p>
              ) : null}
            </fieldset>
            <div className="grid gap-x-3 sm:grid-cols-2">
              {kind === "PIECE" ? (
                <Field label="القطعة" htmlFor="piece">
                  <Select id="piece" value={pieceSkuId} onChange={(e) => setPieceSkuId(e.target.value)}>
                    <option value="">اختار</option>
                    {variant.pieces.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                </Field>
              ) : null}
              <Field label="الكمية" htmlFor="qty">
                <Input id="qty" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" dir="ltr" className="num" />
              </Field>
            </div>
            {(custom || adjustable) && piecesInPlay.length ? (
              <fieldset className="mb-4 rounded-[10px] border border-sand bg-band p-3">
                <legend className="px-1 text-[15px] font-medium">{custom ? "ألوان القطع" : "قطع الطقم"}</legend>
                <p className="mb-2 text-[15px] text-ink-2">
                  {adjustable ? "غيّر العدد لو العميل عايز غير الطقم العادي (مثلاً فوتيه واحد، أو من غير بوف)، و0 يعني من غير القطعة دي. " : ""}
                  {custom ? "لكل قطعة: ضيف نوع اللون (تنجيد، قشرة، دهان) وكوده. القطعة اللي من غير لون بتبقى استاندر." : ""}
                </p>
                {custom && kind === "SET" && piecesInPlay.length > 1 && (colors[piecesInPlay[0]!.name] ?? []).length ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mb-2"
                    onClick={() => {
                      const first = colors[piecesInPlay[0]!.name] ?? [];
                      setColors(Object.fromEntries(piecesInPlay.map((p) => [p.name, first.map((x) => ({ ...x }))])));
                    }}
                  >
                    نفس ألوان {piecesInPlay[0]!.name} لكل القطع
                  </Button>
                ) : null}
                <ul className="space-y-3">
                  {piecesInPlay.map((p) => {
                    const per = perPiece[p.name] ?? String(p.qtyPerSet);
                    return (
                      <li key={p.id} className={cn(custom && "border-b border-sand pb-3 last:border-0 last:pb-0")}>
                        <div className="flex items-center gap-2">
                        <span className="flex-1 font-medium">{p.name}</span>
                        {adjustable ? (
                          <Input
                            id={`per-${p.id}`}
                            aria-label={`عدد ${p.name} في الطقم`}
                            value={per}
                            onChange={(e) => setPerPiece((q) => ({ ...q, [p.name]: e.target.value }))}
                            inputMode="numeric"
                            dir="ltr"
                            className="num w-16 text-center"
                          />
                        ) : null}
                        </div>
                        {custom ? (
                          <div className="mt-2">
                            <ColorPartsEditor
                              id={`color-${p.id}`}
                              label={p.name}
                              value={colors[p.name] ?? []}
                              onChange={(v) => setColors((c) => ({ ...c, [p.name]: v }))}
                              defaultType={defaultType}
                              emptyLabel="استاندر"
                            />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                {badColor ? <p role="alert" className="mt-2 text-[15px] text-danger">اكتب كود كل لون: {COLOR_CODE_MESSAGE}</p> : null}
                {badSetQty ? <p role="alert" className="mt-2 text-[15px] text-danger">العدد من 0 لـ 50، وقطعة واحدة على الأقل</p> : null}
              </fieldset>
            ) : null}
            {displayAllowed ? (
              <label className="mb-4 flex min-h-12 items-center gap-3">
                <input type="checkbox" checked={fromDisplay} onChange={(e) => setFromDisplay(e.target.checked)} className="size-5 accent-[#1C1917]" />
                <span>من المعروض في الفروع</span>
              </label>
            ) : null}
          </>
        ) : null}
        {resolveA.error ? <p role="alert" className="mb-3 text-[15px] text-danger">{resolveA.error}</p> : null}
        <Button disabled={!valid || resolveA.pending} onClick={add}>
          ضيف للعقد
        </Button>
      </CardBody>
    </Card>
  );
}
