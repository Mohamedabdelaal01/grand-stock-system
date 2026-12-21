"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import type { ContractRequestResult, PreviewBorrow, PreviewFactory, PreviewPiece } from "@/domain/contracts/service";
import type { EarliestDelivery } from "@/domain/contracts/earliest";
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
import { ModelSearch } from "@/components/domain/model-search";
import { EG_MOBILE, normalizeDigits } from "@/domain/core/validation";
import { cn } from "@/lib/utils";
import { dayLabel, weekdayLabel } from "@/domain/contracts/dates";

export interface Line {
  variantId: string;
  kind: "SET" | "PIECE";
  pieceSkuId?: string;
  qty: number;
  fromDisplay: boolean;
  /** Owner 2026-12-17: another showroom's whole displayed set (its manager approves). */
  borrowFrom?: string | null;
}

const STEPS = ["العقد والعميل", "القطع", "مراجعة"];

export function ContractWizard({
  tree,
  displayAllowed,
  isManager,
  holdHours,
  promisedRequired,
}: {
  tree: CatalogTree;
  displayAllowed: boolean;
  isManager: boolean;
  holdHours: number;
  /** Follow-up 03 B: PROMISED_DATE_REQUIRED. */
  promisedRequired: boolean;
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
  const [far, setFar] = useState<{ reserveFrom: string; days: number } | null>(null);
  const [borrow, setBorrow] = useState<PreviewBorrow[]>([]);
  const [factory, setFactory] = useState<(PreviewFactory & { tooEarly: boolean })[]>([]);
  // Owner 2026-12-19 (DECISIONS 101): the date comes after the pieces, never before the earliest.
  const [earliest, setEarliest] = useState<EarliestDelivery | null>(null);

  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ContractRequestResult | null>(null);

  const previewA = useAction(previewContractAction, {
    onSuccess: (d) => {
      setPreview(d.pieces);
      setFar(d.far);
      setBorrow(d.borrow);
      setFactory(d.factory);
      setEarliest(d.earliest);
      setChanged(new Set());
    },
  });
  const createA = useAction(createContractAction, {
    success: (r) =>
      r.changes.length
        ? ""
        : r.far
          ? r.far.sentToFactory
            ? "العقد اتسجل واتبعت للمصنع"
            : "اتبعت لمدير الفرع عشان يبعته للمصنع"
          : r.reservationStatus === "PENDING"
          ? "اتبعت لمدير الفرع"
          : r.reservationStatus === "APPROVED"
            ? "اتسكّنت على العقد"
            : r.borrowed
              ? "اتبعت لمدير الفرع اللي عارض الطقم"
              : r.factoryRequests
                ? "العقد اتسجل والنواقص اتبعتت للمصنع"
                : "اتبعت لمدير الفرع",
    onSuccess: (r) => {
      if (r.changes.length) setResult(r);
      else router.push(`/contracts/${r.contractId}?new=1`);
    },
  });

  const previewRef = useRef(preview);
  useEffect(() => {
    previewRef.current = preview;
  });
  useLiveReview(step === 2 && !!preview && !far && !result && !createA.pending, preview, lines, (next, nextEarliest) => {
    setEarliest(nextEarliest);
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
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function goReview() {
    setPreview(null);
    setStep(2);
    const d = await previewA.run({ lines, promisedDeliveryDate: null });
    if (!d) return;
    // Start on the earliest day (or keep a later day already picked) and re-check with it.
    const day = promised && promised >= d.earliest.day ? promised : d.earliest.day;
    setPromised(day);
    await previewA.run({ lines, promisedDeliveryDate: day });
  }

  async function choosePromised(day: string) {
    setPromised(day);
    if (earliest && day >= earliest.day) await previewA.run({ lines, promisedDeliveryDate: day });
  }
  const promisedError = !earliest
    ? null
    : !promised
      ? promisedRequired
        ? "اختار ميعاد التسليم"
        : null
      : promised < earliest.day
        ? `أقرب ميعاد متاح ${weekdayLabel(earliest.day)} — مينفعش قبله`
        : null;

  /** Pick (or drop) another showroom's displayed set for one SET line and re-check. */
  async function chooseBorrow(lineIndex: number, locationId: string | null) {
    const next = lines.map((l, i) => (i === lineIndex ? { ...l, borrowFrom: locationId } : l));
    setLines(next);
    await previewA.run({ lines: next, promisedDeliveryDate: promised || null });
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
            <p className="rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-6 text-center text-ink-2">لسه ما ضفتش قطع — دوّر على الموديل وضيفه</p>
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
            </CardBody>
          </Card>
          {earliest ? (
            <Card className="mb-4">
              <CardBody>
                <p data-testid="earliest-delivery">
                  أقرب ميعاد تسليم متاح: <b>{weekdayLabel(earliest.day)}</b>
                </p>
                <p className="text-[15px] text-ink-2">
                  {earliest.longest
                    ? `علشان ${earliest.longest.label} هيتعمل في المصنع (${earliest.longest.days} يوم)${earliest.queueDay ? "، والمصنع عنده شغل قبله" : ""}.`
                    : "كل القطع موجودة."}
                </p>
                <Field label="ميعاد التسليم للعميل" htmlFor="cpromised" error={promisedError ?? undefined} hint="لو العميل عايز ميعاد أبعد غيّره. العقد بيتسلّم مرة واحدة كامل.">
                  <Input
                    id="cpromised"
                    type="date"
                    min={earliest.day}
                    value={promised}
                    onChange={(e) => void choosePromised(e.target.value)}
                    dir="ltr"
                    aria-invalid={!!promisedError}
                    className="w-48"
                  />
                </Field>
              </CardBody>
            </Card>
          ) : null}
          {far ? (
            <p className="mb-3 rounded-[10px] border border-transit bg-transit-tint px-3 py-2 text-[15px] text-transit" data-testid="far-note">
              ميعاد التسليم بعد أكتر من {far.days} يوم، فمش هيتمسك حاجة من المخزن. {isManager ? "القطع هتتبعت للمصنع على طول" : "بعد موافقة مدير الفرع القطع هتتبعت للمصنع"}، وهتتحجز للعقد أوتوماتيك يوم {dayLabel(far.reserveFrom)}.
            </p>
          ) : null}
          {preview
            ? factory.map((f) => (
                <p
                  key={f.division}
                  className={cn("mb-3 rounded-[10px] border px-3 py-2 text-[15px]", f.tooEarly ? "border-held bg-held-tint text-held" : "border-sand bg-surface")}
                  data-testid="factory-days"
                  role={f.tooEarly ? "alert" : undefined}
                >
                  الناقص (<span className="num">{f.sets}</span> طقم) هيتعمل في {f.division}. المصنع يخلّصه {weekdayLabel(f.readyDay)}، وأقرب ميعاد تسليم للعميل <b>{weekdayLabel(f.deliveryDay)}</b>.
                  {f.tooEarly ? " الميعاد اللي اتفقت عليه مع العميل قبل كده، والمصنع مش هيلحق. غيّر الميعاد، أو كلّم مدير الفرع عشان المصنع يقدّم الطلب في الدور." : null}
                </p>
              ))
            : null}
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
                    {p.borrowFrom ? <span className="text-ink-2"> (معروض {p.borrowFrom})</span> : null}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {p.borrowed > 0 ? <ToneBadge tone="held">{p.borrowed} من معروض {p.borrowFrom} — لحد موافقة مدير الشركة</ToneBadge> : null}
                    {p.willHold - p.borrowed > 0 ? (
                      <ToneBadge tone="held">
                        موجود {p.willHold - p.borrowed} — {isManager ? "هيتسكّن على العقد" : "هيتمسك لحد موافقة مدير الفرع"}
                      </ToneBadge>
                    ) : null}
                    {p.short > 0 ? (
                      <ToneBadge tone="prod">
                        {far ? `${p.short} — هيتعمل في المصنع` : `ناقص ${p.short} — ${isManager ? "هيروح المصنع على طول" : "هيروح المصنع لما مدير الفرع يوافق"}`}
                      </ToneBadge>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {preview && !far
            ? borrow.map((b) => {
                const line = lines[b.lineIndex];
                if (!line) return null;
                return (
                  <div key={b.lineIndex} className="mt-3 rounded-[10px] border border-sand bg-surface px-3 py-3" data-testid="borrow-options">
                    <p className="font-medium">{describeLine(fullTree, line)}</p>
                    <p className="text-[15px] text-ink-2">
                      {line.kind === "SET" ? "تقدر تاخد الطقم المعروض كله من فرع تاني" : "تقدر تاخد القطعة من المعروض في فرع تاني"}، بعد موافقة مدير الشركة. العميل هيستلمها من هناك:
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="من معرض تاني">
                      {b.options.map((o) => (
                        <Button
                          key={o.locationId}
                          size="sm"
                          role="radio"
                          aria-checked={line.borrowFrom === o.locationId}
                          variant={line.borrowFrom === o.locationId ? "secondary" : "ghost"}
                          disabled={previewA.pending}
                          onClick={() => chooseBorrow(b.lineIndex, o.locationId)}
                        >
                          معروض {o.name}{o.n !== undefined ? ` (${o.n})` : ""}
                        </Button>
                      ))}
                      <Button
                        size="sm"
                        role="radio"
                        aria-checked={!line.borrowFrom}
                        variant={!line.borrowFrom ? "secondary" : "ghost"}
                        disabled={previewA.pending}
                        onClick={() => chooseBorrow(b.lineIndex, null)}
                      >
                        لا، من المخزن أو المصنع
                      </Button>
                    </div>
                  </div>
                );
              })
            : null}
          {!isManager && preview?.some((p) => p.willHold) ? (
            <p className="mt-3 text-[15px] text-ink-2">القطع الموجودة هتفضل ممسوكة {holdHours} ساعة لحد ما مدير الفرع يوافق.</p>
          ) : null}
          <div className="mt-5 flex gap-2">
            <Button onClick={() => setStep(1)} disabled={createA.pending}>
              رجوع
            </Button>
            <Button
              variant="primary"
              disabled={!preview || !earliest || !!promisedError || previewA.pending || createA.pending}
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
              {createA.pending ? "بيتسجل..." : isManager ? (far ? "سجّل وابعت للمصنع" : "سجّل العقد") : "ابعت لمدير الفرع"}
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
function useLiveReview(active: boolean, preview: PreviewPiece[] | null, lines: Line[], onFresh: (p: PreviewPiece[], earliest: EarliestDelivery) => void) {
  const { subscribe } = useLive();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onFresh);
  useEffect(() => {
    latest.current = onFresh;
  });
  const pieceIds = useMemo(() => new Set(preview?.map((p) => p.pieceSkuId) ?? []), [preview]);
  const recheck = useCallback(async () => {
    const res = await previewContractAction({ lines, requestId: crypto.randomUUID() }).catch(() => null);
    if (res?.ok) latest.current(res.data.pieces, res.data.earliest);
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
        <p className="mb-4 text-ink-2">{isManager ? "الناقص اتبعت للمصنع" : "الناقص هيروح المصنع لما مدير الفرع يوافق"}</p>
      ) : null}
      <Button variant="primary" className="w-full sm:w-auto" onClick={onDone}>
        تمام
      </Button>
    </div>
  );
}

export function describeLine(tree: CatalogTree, l: Line) {
  const v = tree.variants.find((x) => x.id === l.variantId);
  const m = tree.models.find((x) => x.id === v?.modelId);
  const piece = l.kind === "PIECE" ? v?.pieces.find((p) => p.id === l.pieceSkuId)?.name : "طقم كامل";
  return `${m?.name ?? ""} ${v?.finishName ?? ""} — ${piece} × ${l.qty}${l.fromDisplay ? " (من المعروض)" : ""}`;
}

const CUSTOM = "__color";

/** One model being added: finish, full set or pieces, colours. Several can be filled and added at once. */
interface Draft {
  key: number;
  modelId: string;
  variantId: string;
  kind: "SET" | "PIECE";
  qty: string;
  /** PIECE: how many of each piece (by piece name); empty or 0 = not taken. */
  pieceQty: Record<string, string>;
  fromDisplay: boolean;
  /** "لون خاص": the colour parts per piece name (none = استاندر). */
  colors: Record<string, DraftColor>;
  /** Reshapeable sets (انتريهات/ركنات, غرف نوم), طقم كامل: how many of each piece in this customer's set. */
  perPiece: Record<string, string>;
}

let draftSeq = 0;
function newDraft(tree: CatalogTree, modelId: string): Draft {
  const vs = tree.variants.filter((v) => v.modelId === modelId);
  const std = vs.find((v) => v.sku.endsWith("-STD")) ?? (vs.length === 1 ? vs[0] : undefined);
  return { key: ++draftSeq, modelId, variantId: std?.id ?? "", kind: "SET", qty: "1", pieceQty: {}, fromDisplay: false, colors: {}, perPiece: {} };
}

const num = (raw: string | undefined) => Number(normalizeDigits(raw ?? "").trim() || "0");

function draftInfo(tree: CatalogTree, d: Draft) {
  const model = tree.models.find((m) => m.id === d.modelId);
  const category = tree.categories.find((c) => c.id === model?.categoryId);
  const variants = tree.variants.filter((v) => v.modelId === d.modelId);
  const custom = d.variantId === CUSTOM;
  // A custom colour copies the standard variant's set (the one without a colour code).
  const base = custom ? (variants.find((v) => v.sku.endsWith("-STD")) ?? variants.find((v) => !v.sku.includes("-C-") && !v.sku.endsWith("-X-OTHER")) ?? variants[0]) : undefined;
  const variant = custom ? base : variants.find((v) => v.id === d.variantId);
  const n = num(d.qty);
  const pieceN = (name: string) => num(d.pieceQty[name]);
  const piecesInPlay = variant ? (d.kind === "SET" ? variant.pieces : variant.pieces.filter((p) => pieceN(p.name) > 0)) : [];
  const badPieceQty = d.kind === "PIECE" && !!variant && variant.pieces.some((p) => { const x = pieceN(p.name); return !Number.isInteger(x) || x < 0 || x > 500; });
  const badColor = custom && piecesInPlay.some((p) => !draftValid(d.colors[p.name] ?? []));
  const adjustable = !!category?.adjustableSet && d.kind === "SET";
  const perSet = (p: { name: string; qtyPerSet: number }) => {
    const raw = d.perPiece[p.name];
    return raw === undefined ? p.qtyPerSet : num(raw);
  };
  const badSetQty = adjustable && (piecesInPlay.some((p) => !Number.isInteger(perSet(p)) || perSet(p) < 0 || perSet(p) > 50) || piecesInPlay.every((p) => perSet(p) === 0));
  const qtyOk = d.kind === "PIECE" || (Number.isInteger(n) && n >= 1 && n <= 500);
  const valid = !!variant && qtyOk && piecesInPlay.length > 0 && !badPieceQty && !badColor && !badSetQty;
  return { model, category, variants, custom, variant, n, pieceN, piecesInPlay, badPieceQty, badColor, adjustable, perSet, badSetQty, qtyOk, valid };
}

export function AddItem({
  tree,
  displayAllowed,
  onAdd,
}: {
  tree: CatalogTree;
  displayAllowed: boolean;
  onAdd: (lines: Line[], newVariants: CatalogTree["variants"]) => void;
}) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const resolveA = useAction(resolveColorsAction);
  const infos = drafts.map((d) => draftInfo(tree, d));
  const allValid = drafts.length > 0 && infos.every((i) => i.valid);
  const update = (key: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  async function addAll() {
    const lines: Line[] = [];
    const newVariants: CatalogTree["variants"] = [];
    for (const [i, d] of drafts.entries()) {
      const info = infos[i]!;
      const variant = info.variant!;
      const picked = info.piecesInPlay.map((p) => {
        const parts = info.custom ? toParts(d.colors[p.name] ?? []) : [];
        return { piece: p, parts, color: colorKey(parts), per: info.adjustable ? info.perSet(p) : p.qtyPerSet };
      });
      const wanted = [...new Map(picked.filter((x) => x.color).map((x) => [x.color, x.parts])).values()];
      let byColor = new Map<string, CatalogTree["variants"][number]>();
      if (wanted.length) {
        const r = await resolveA.run({ modelId: d.modelId, colors: wanted });
        if (!r) return;
        byColor = new Map(r.map(({ color, ...v }) => [color, v]));
        newVariants.push(...byColor.values());
      }
      const variantFor = (color: string) => (color ? byColor.get(color)! : variant);
      const pieceLine = (name: string, color: string, qty: number) => {
        const v = variantFor(color);
        const ps = v.pieces.find((p) => p.name === name);
        // A custom colour piece is made for the contract, never taken from a showroom (DECISIONS 101).
        if (ps && qty > 0) lines.push({ variantId: v.id, kind: "PIECE", pieceSkuId: ps.id, qty, fromDisplay: d.fromDisplay && !color });
      };
      if (d.kind === "PIECE") {
        for (const { piece, color } of picked) pieceLine(piece.name, color, info.pieceN(piece.name));
      } else if (picked.every((x) => x.color === picked[0]!.color && x.per === x.piece.qtyPerSet)) {
        lines.push({ variantId: variantFor(picked[0]!.color).id, kind: "SET", qty: info.n, fromDisplay: d.fromDisplay && !picked[0]!.color });
      } else {
        // Different colours or quantities in one set: one line per piece, each in its colour.
        for (const { piece, color, per } of picked) pieceLine(piece.name, color, per * info.n);
      }
    }
    onAdd(lines, newVariants);
    setDrafts([]);
  }

  return (
    <Card>
      <CardBody>
        <Field label="ضيف موديل" htmlFor="model-search" hint="اكتب جزء من الاسم واختار. تقدر تضيف كذا موديل وبعدين تضيفهم للعقد مرة واحدة.">
          <ModelSearch id="model-search" tree={tree} onPick={(id) => setDrafts((ds) => [...ds, newDraft(tree, id)])} />
        </Field>
        {drafts.length ? (
          <ul className="mb-4 space-y-3" aria-label="الموديلات اللي بتتضاف">
            {drafts.map((d, i) => (
              <DraftEditor
                key={d.key}
                draft={d}
                info={infos[i]!}
                displayAllowed={displayAllowed}
                onChange={(patch) => update(d.key, patch)}
                onRemove={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
              />
            ))}
          </ul>
        ) : null}
        {resolveA.error ? <p role="alert" className="mb-3 text-[15px] text-danger">{resolveA.error}</p> : null}
        {drafts.length ? (
          <Button disabled={!allValid || resolveA.pending} onClick={addAll}>
            {drafts.length > 1 ? `ضيف الـ${drafts.length} للعقد` : "ضيف للعقد"}
          </Button>
        ) : null}
      </CardBody>
    </Card>
  );
}

function DraftEditor({
  draft: d,
  info,
  displayAllowed,
  onChange,
  onRemove,
}: {
  draft: Draft;
  info: ReturnType<typeof draftInfo>;
  displayAllowed: boolean;
  onChange: (patch: Partial<Draft>) => void;
  onRemove: () => void;
}) {
  const { model, category, variants, custom, variant, piecesInPlay, adjustable, badColor, badSetQty, badPieceQty, qtyOk } = info;
  const defaultType = category?.uph ? "UPH" : "PNT";
  const k = d.key;
  return (
    <li className="rounded-[10px] border border-sand bg-band/40 p-3" data-testid="draft">
      <div className="mb-3 flex items-center gap-3">
        <ModelImage url={model?.imageUrl} name={model?.name ?? ""} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{model?.name}</p>
          <p className="text-[14px] text-ink-2">{category?.name}</p>
        </div>
        <Button size="icon" variant="ghost" aria-label={`شيل ${model?.name ?? ""}`} onClick={onRemove}>
          <Trash2 />
        </Button>
      </div>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <Field label={category?.customColor ? "اللون" : "التشطيب"} htmlFor={`finish-${k}`}>
          <Select id={`finish-${k}`} value={d.variantId} onChange={(e) => onChange({ variantId: e.target.value, colors: {}, perPiece: {} })}>
            <option value="">اختار</option>
            {variants.map((v) => <option key={v.id} value={v.id}>{v.finishName}</option>)}
            {category?.customColor && variants.length ? <option value={CUSTOM}>لون خاص (تنجيد / قشرة / دهان)</option> : null}
          </Select>
        </Field>
        {variant && d.kind === "SET" ? (
          <Field label="عدد الأطقم" htmlFor={`qty-${k}`} error={qtyOk ? undefined : "العدد من 1 لـ 500"}>
            <Input id={`qty-${k}`} value={d.qty} onChange={(e) => onChange({ qty: e.target.value })} inputMode="numeric" dir="ltr" className="num" />
          </Field>
        ) : null}
      </div>
      {variant ? (
        <>
          <fieldset className="mb-3">
            <legend className="mb-1 text-[15px] font-medium">طقم ولا قطع؟</legend>
            <div className="flex gap-2">
              {(["SET", "PIECE"] as const).map((x) => (
                <label key={x} className={cn("flex h-12 flex-1 cursor-pointer items-center justify-center rounded-full border text-[15px] font-medium", d.kind === x ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
                  <input type="radio" name={`kind-${k}`} value={x} checked={d.kind === x} onChange={() => onChange({ kind: x })} className="sr-only" />
                  {x === "SET" ? "طقم كامل" : "قطع"}
                </label>
              ))}
            </div>
            {d.kind === "SET" && !custom && !adjustable ? (
              <p className="mt-2 text-[15px] text-ink-2">الطقم: {variant.pieces.map((p) => `${p.name} ${p.qtyPerSet}`).join("، ")}</p>
            ) : null}
          </fieldset>
          {d.kind === "PIECE" ? (
            <fieldset className="mb-3 rounded-[10px] border border-sand bg-surface p-3">
              <legend className="px-1 text-[15px] font-medium">اختار القطع وعدد كل واحدة</legend>
              <ul className="space-y-2">
                {variant.pieces.map((p) => {
                  const raw = d.pieceQty[p.name] ?? "";
                  const on = num(raw) > 0;
                  return (
                    <li key={p.id} className="flex items-center gap-3">
                      <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) => onChange({ pieceQty: { ...d.pieceQty, [p.name]: e.target.checked ? "1" : "" } })}
                          className="size-5 accent-[#1C1917]"
                        />
                        <span>{p.name}</span>
                      </label>
                      <Input
                        aria-label={`عدد ${p.name}`}
                        data-piece-sku={p.id}
                        value={raw}
                        placeholder="0"
                        onChange={(e) => onChange({ pieceQty: { ...d.pieceQty, [p.name]: e.target.value } })}
                        inputMode="numeric"
                        dir="ltr"
                        className="num w-20 text-center"
                      />
                    </li>
                  );
                })}
              </ul>
              {badPieceQty ? <p role="alert" className="mt-2 text-[15px] text-danger">العدد من 0 لـ 500</p> : null}
              {!badPieceQty && !piecesInPlay.length ? <p className="mt-2 text-[15px] text-ink-2">علّم القطع اللي العميل عايزها</p> : null}
            </fieldset>
          ) : null}
          {(custom || adjustable) && piecesInPlay.length ? (
            <fieldset className="mb-3 rounded-[10px] border border-sand bg-band p-3">
              <legend className="px-1 text-[15px] font-medium">{custom ? "ألوان القطع" : "قطع الطقم"}</legend>
              <p className="mb-2 text-[15px] text-ink-2">
                {adjustable ? "غيّر العدد لو العميل عايز غير الطقم العادي (مثلاً فوتيه واحد، أو من غير بوف)، و0 يعني من غير القطعة دي. " : ""}
                {custom ? "لكل قطعة: ضيف نوع اللون (تنجيد، قشرة، دهان) وكوده. القطعة اللي من غير لون بتبقى استاندر." : ""}
              </p>
              {custom && piecesInPlay.length > 1 && (d.colors[piecesInPlay[0]!.name] ?? []).length ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mb-2"
                  onClick={() => {
                    const first = d.colors[piecesInPlay[0]!.name] ?? [];
                    onChange({ colors: Object.fromEntries(piecesInPlay.map((p) => [p.name, first.map((x) => ({ ...x }))])) });
                  }}
                >
                  نفس ألوان {piecesInPlay[0]!.name} لكل القطع
                </Button>
              ) : null}
              <ul className="space-y-3">
                {piecesInPlay.map((p) => {
                  const per = d.perPiece[p.name] ?? String(p.qtyPerSet);
                  return (
                    <li key={p.id} className={cn(custom && "border-b border-sand pb-3 last:border-0 last:pb-0")}>
                      <div className="flex items-center gap-2">
                        <span className="flex-1 font-medium">{p.name}</span>
                        {adjustable ? (
                          <Input
                            id={`per-${k}-${p.id}`}
                            aria-label={`عدد ${p.name} في الطقم`}
                            value={per}
                            onChange={(e) => onChange({ perPiece: { ...d.perPiece, [p.name]: e.target.value } })}
                            inputMode="numeric"
                            dir="ltr"
                            className="num w-16 text-center"
                          />
                        ) : null}
                      </div>
                      {custom ? (
                        <div className="mt-2">
                          <ColorPartsEditor
                            id={`color-${k}-${p.id}`}
                            label={p.name}
                            value={d.colors[p.name] ?? []}
                            onChange={(v) => onChange({ colors: { ...d.colors, [p.name]: v } })}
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
            <label className="flex min-h-12 items-center gap-3">
              <input type="checkbox" checked={d.fromDisplay} onChange={(e) => onChange({ fromDisplay: e.target.checked })} className="size-5 accent-[#1C1917]" />
              <span>من المعروض في الفروع{custom ? " (للقطع الاستاندر بس، اللون الخاص بيتصنع)" : ""}</span>
            </label>
          ) : null}
        </>
      ) : null}
    </li>
  );
}
