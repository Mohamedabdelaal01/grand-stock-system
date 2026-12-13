"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import type { PreviewPiece } from "@/domain/contracts/service";
import { Button } from "@/components/ui/button";
import { Field, Input, Label, Select } from "@/components/ui/input";
import { Card, CardBody } from "@/components/ui/card";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { createContractAction, previewContractAction } from "@/app/actions/contracts";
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

export function ContractWizard({ tree, displayAllowed, isManager, holdHours }: { tree: CatalogTree; displayAllowed: boolean; isManager: boolean; holdHours: number }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [contractNumber, setContractNumber] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [preview, setPreview] = useState<PreviewPiece[] | null>(null);

  const previewA = useAction(previewContractAction, { onSuccess: (d) => setPreview(d.pieces) });
  const createA = useAction(createContractAction, {
    success: (r) =>
      r.reservationStatus === "PENDING"
        ? "اتبعت لمدير الفرع"
        : r.reservationStatus === "APPROVED"
          ? "اتسكّنت على العقد"
          : "العقد اتسجل — مدير الفرع هيطلب التصنيع",
    onSuccess: (r) => router.push(`/contracts/${r.contractId}?new=1`),
  });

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
            <Button variant="primary" className="w-full sm:w-auto" onClick={() => validateStep1() && setStep(1)}>
              التالي: القطع
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {step === 1 ? (
        <>
          <AddItem tree={tree} displayAllowed={displayAllowed} onAdd={(l) => setLines((x) => [...x, l])} />
          <h2 className="mb-2 mt-5 text-lg">القطع اللي في العقد</h2>
          {lines.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-6 text-center text-ink-2">لسه ما ضفتش قطع — اختار الموديل وضيفه</p>
          ) : (
            <ul className="space-y-2">
              {lines.map((l, i) => (
                <li key={i} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
                  <span>{describeLine(tree, l)}</span>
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
          {!preview ? (
            <p role="status" className="text-ink-2">
              {previewA.error ?? "بنشوف المتاح..."}
            </p>
          ) : (
            <ul className="space-y-2" aria-live="polite">
              {preview.map((p) => (
                <li key={p.key} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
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
              onClick={() => createA.run({ contractNumber, customerName, customerPhone, lines })}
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

function describeLine(tree: CatalogTree, l: Line) {
  const v = tree.variants.find((x) => x.id === l.variantId);
  const m = tree.models.find((x) => x.id === v?.modelId);
  const piece = l.kind === "PIECE" ? v?.pieces.find((p) => p.id === l.pieceSkuId)?.name : "طقم كامل";
  return `${m?.name ?? ""} ${v?.finishName ?? ""} — ${piece} × ${l.qty}${l.fromDisplay ? " (من المعروض)" : ""}`;
}

function AddItem({ tree, displayAllowed, onAdd }: { tree: CatalogTree; displayAllowed: boolean; onAdd: (l: Line) => void }) {
  const [categoryId, setCategoryId] = useState("");
  const [modelId, setModelId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [kind, setKind] = useState<"SET" | "PIECE">("SET");
  const [pieceSkuId, setPieceSkuId] = useState("");
  const [qty, setQty] = useState("1");
  const [fromDisplay, setFromDisplay] = useState(false);
  const models = useMemo(() => tree.models.filter((m) => m.categoryId === categoryId && tree.variants.some((v) => v.modelId === m.id)), [tree, categoryId]);
  const variants = useMemo(() => tree.variants.filter((v) => v.modelId === modelId), [tree, modelId]);
  const variant = variants.find((v) => v.id === variantId);
  const n = Number(normalizeDigits(qty));
  const valid = variant && Number.isInteger(n) && n >= 1 && n <= 500 && (kind === "SET" || pieceSkuId);

  return (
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
            <Select id="finish" value={variantId} disabled={!modelId} onChange={(e) => { setVariantId(e.target.value); setPieceSkuId(""); }}>
              <option value="">اختار</option>
              {variants.map((v) => <option key={v.id} value={v.id}>{v.finishName}</option>)}
            </Select>
          </Field>
        </div>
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
              {kind === "SET" ? (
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
            {displayAllowed ? (
              <label className="mb-4 flex min-h-12 items-center gap-3">
                <input type="checkbox" checked={fromDisplay} onChange={(e) => setFromDisplay(e.target.checked)} className="size-5 accent-[#1C1917]" />
                <span>من المعروض في الفروع</span>
              </label>
            ) : null}
          </>
        ) : null}
        <Label className="sr-only" htmlFor="add">ضيف</Label>
        <Button
          id="add"
          disabled={!valid}
          onClick={() => {
            onAdd({ variantId, kind, pieceSkuId: kind === "PIECE" ? pieceSkuId : undefined, qty: n, fromDisplay });
            setQty("1");
            setPieceSkuId("");
            setFromDisplay(false);
          }}
        >
          ضيف للعقد
        </Button>
      </CardBody>
    </Card>
  );
}
