"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, Trash2 } from "lucide-react";
import type { CatalogTree } from "@/domain/queries/catalog";
import type { PreviewPiece } from "@/domain/contracts/service";
import type { EarliestDelivery } from "@/domain/contracts/earliest";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { editContractAction, previewContractAction } from "@/app/actions/contracts";
import { AddItem, describeLine, type Line } from "@/app/(app)/contracts/new/wizard";
import { EG_MOBILE, normalizeDigits } from "@/domain/core/validation";
import { weekdayLabel } from "@/domain/contracts/dates";
import { cn } from "@/lib/utils";

export interface EditPiece {
  requirementId: string;
  pieceName: string;
  modelName: string;
  finishName: string;
  variantId: string;
  /** Still owed to the customer (required − delivered): the most that can be taken off. */
  owed: number;
  delivered: number;
  status: string;
}

export function EditContractForm({
  contractId,
  contractNumber,
  customerName: name0,
  customerPhone: phone0,
  promised,
  pieces,
  tree,
  displayAllowed,
}: {
  contractId: string;
  contractNumber: string;
  customerName: string;
  customerPhone: string;
  promised: string | null;
  pieces: EditPiece[];
  tree: CatalogTree;
  displayAllowed: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [customerName, setCustomerName] = useState(name0);
  const [customerPhone, setCustomerPhone] = useState(phone0);
  const [remove, setRemove] = useState<Record<string, number>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [colorVariants, setColorVariants] = useState<CatalogTree["variants"]>([]);
  const fullTree = useMemo(
    () => ({ ...tree, variants: [...tree.variants, ...colorVariants.filter((c) => !tree.variants.some((v) => v.id === c.id))] }),
    [tree, colorVariants],
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PreviewPiece[] | null>(null);
  const [earliest, setEarliest] = useState<EarliestDelivery | null>(null);

  const previewA = useAction(previewContractAction, {
    onSuccess: (d) => {
      setPreview(d.pieces);
      setEarliest(d.earliest);
    },
  });
  const saveA = useAction(editContractAction, {
    success: (r) => (r.released ? `العقد اتعدّل — ${r.released} قطعة رجعت متاحة` : "العقد اتعدّل"),
    onSuccess: () => {
      router.push(`/contracts/${contractId}`);
      router.refresh();
    },
  });

  const phone = normalizeDigits(customerPhone).replace(/[\s-]/g, "");
  const customerChanged = customerName.trim() !== name0 || phone !== phone0;
  const removals = Object.entries(remove).filter(([, n]) => n > 0).map(([requirementId, qty]) => ({ requirementId, qty }));
  const piecesChanged = removals.length > 0 || lines.length > 0;
  const changed = customerChanged || piecesChanged;
  const late = !!(promised && earliest && earliest.day > promised);

  function validate() {
    const e: Record<string, string> = {};
    if (customerName.trim().length < 2) e.customerName = "اكتب اسم العميل";
    if (!EG_MOBILE.test(phone)) e.customerPhone = "رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015";
    if (piecesChanged && reason.trim().length < 3) e.reason = "اكتب سبب التعديل";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function goReview() {
    if (!validate()) return;
    setPreview(null);
    setEarliest(null);
    setStep(1);
    if (lines.length) await previewA.run({ lines, promisedDeliveryDate: promised });
  }

  const byModel = [...new Map(pieces.map((p) => [p.variantId, p])).values()];
  const setN = (id: string, n: number, max: number) => setRemove((r) => ({ ...r, [id]: Math.max(0, Math.min(max, n)) }));

  if (step === 1) {
    return (
      <div className="max-w-2xl" data-testid="edit-review">
        {customerChanged ? (
          <Card className="mb-4">
            <CardBody>
              <h2 className="mb-1 text-lg">بيانات العميل</h2>
              {customerName.trim() !== name0 ? <p>الاسم: {name0} ← <b>{customerName.trim()}</b></p> : null}
              {phone !== phone0 ? (
                <p>
                  الموبايل: <bdi dir="ltr">{phone0}</bdi> ← <b><bdi dir="ltr">{phone}</bdi></b>
                </p>
              ) : null}
            </CardBody>
          </Card>
        ) : null}
        {removals.length ? (
          <Card className="mb-4">
            <CardBody>
              <h2 className="mb-2 text-lg">هيتشال من العقد</h2>
              <ul className="space-y-1">
                {removals.map((r) => {
                  const p = pieces.find((x) => x.requirementId === r.requirementId)!;
                  return (
                    <li key={r.requirementId}>
                      {p.pieceName} — {p.modelName} {p.finishName} <span className="num">× {r.qty}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-[15px] text-ink-2">
                لو كانت محجوزة من المخزن هترجع متاحة. لو المصنع لسه ما بدأش فيها طلب التصنيع هيقلّ، ولو بدأ هيكمّلها وتدخل المخزن متاحة.
              </p>
            </CardBody>
          </Card>
        ) : null}
        {lines.length ? (
          <Card className="mb-4">
            <CardBody>
              <h2 className="mb-2 text-lg">هيتضاف للعقد</h2>
              {!preview ? (
                <p role="status" className="text-ink-2">{previewA.error ?? "بنشوف المتاح..."}</p>
              ) : (
                <ul className="space-y-2">
                  {preview.map((p) => (
                    <li key={p.key} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                      <p className="font-medium">
                        {p.pieceName} — {p.modelName} {p.finishName} <span className="num">× {p.qty}</span>
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {p.willHold - p.borrowed > 0 ? <ToneBadge tone="reserved">موجود {p.willHold - p.borrowed} — هيتسكّن على العقد</ToneBadge> : null}
                        {p.borrowed > 0 ? <ToneBadge tone="held">{p.borrowed} من معروض {p.borrowFrom} — لحد موافقة مدير الشركة</ToneBadge> : null}
                        {p.short > 0 ? <ToneBadge tone="prod">ناقص {p.short} — هيروح المصنع على طول</ToneBadge> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {late && earliest ? (
                <p role="alert" className="mt-3 rounded-[10px] border border-held bg-held-tint px-3 py-2 text-[15px] text-held" data-testid="edit-late">
                  أقرب ميعاد للقطع الجديدة {weekdayLabel(earliest.day)}، وميعاد العميل {weekdayLabel(promised!)}. بعد ما تحفظ غيّر ميعاد التسليم من صفحة العقد.
                </p>
              ) : null}
            </CardBody>
          </Card>
        ) : null}
        {reason.trim() ? (
          <p className="mb-4 text-[15px]">
            <span className="text-ink-2">السبب: </span>
            {reason.trim()}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button onClick={() => setStep(0)} disabled={saveA.pending}>
            رجوع
          </Button>
          <Button
            variant="primary"
            disabled={saveA.pending || previewA.pending || (lines.length > 0 && !preview)}
            onClick={() => saveA.run({ contractId, customerName: customerName.trim(), customerPhone: phone, removals, lines, reason: reason.trim() || null })}
          >
            {saveA.pending ? "بيتحفظ..." : "احفظ التعديل"}
          </Button>
        </div>
        {saveA.error ? (
          <p role="alert" className="mt-3 rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
            {saveA.error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="max-w-2xl">
      <Card className="mb-5">
        <CardBody>
          <h2 className="mb-2 text-lg">العميل</h2>
          <Field label="اسم العميل" htmlFor="cname" error={errors.customerName}>
            <Input id="cname" value={customerName} onChange={(e) => setCustomerName(e.target.value)} aria-invalid={!!errors.customerName} />
          </Field>
          <Field label="موبايل العميل" htmlFor="cphone" error={errors.customerPhone}>
            <Input id="cphone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} dir="ltr" inputMode="tel" aria-invalid={!!errors.customerPhone} />
          </Field>
        </CardBody>
      </Card>

      <h2 className="mb-2 text-lg">القطع اللي في العقد</h2>
      {pieces.length === 0 ? (
        <p className="mb-5 rounded-[10px] border border-dashed border-sand-2 bg-surface px-4 py-4 text-ink-2">كل القطع اتسلّمت — تقدر تزوّد قطع بس.</p>
      ) : (
        <ul className="mb-5 space-y-3" aria-label="القطع اللي في العقد">
          {byModel.map((m) => {
            const mine = pieces.filter((p) => p.variantId === m.variantId);
            const all = mine.every((p) => (remove[p.requirementId] ?? 0) === p.owed);
            return (
              <li key={m.variantId} className="rounded-[10px] border border-sand bg-surface px-3 py-2" data-testid="edit-model">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {m.modelName} {m.finishName}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRemove((r) => ({ ...r, ...Object.fromEntries(mine.map((p) => [p.requirementId, all ? 0 : p.owed])) }))}
                  >
                    {all ? "رجّع الموديل" : "شيل الموديل كله"}
                  </Button>
                </div>
                <ul className="mt-1 space-y-2">
                  {mine.map((p) => {
                    const n = remove[p.requirementId] ?? 0;
                    return (
                      <li key={p.requirementId} className="flex flex-wrap items-center justify-between gap-2 border-t border-sand pt-2" data-edit-piece={p.requirementId}>
                        <div className="min-w-0">
                          <p className={cn(n === p.owed && "text-ink-2 line-through")}>
                            {p.pieceName} <span className="num">× {p.owed}</span>
                            {p.delivered ? <span className="text-[14px] text-ink-2"> (اتسلّم {p.delivered})</span> : null}
                          </p>
                          {p.status ? <p className="text-[14px] text-ink-2">{p.status}</p> : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] text-ink-2">شيل</span>
                          <Button size="icon" variant="ghost" aria-label={`قلّل اللي هيتشال من ${p.pieceName}`} disabled={n === 0} onClick={() => setN(p.requirementId, n - 1, p.owed)}>
                            <Minus />
                          </Button>
                          <span className={cn("num w-6 text-center font-semibold", n > 0 && "text-danger")} aria-label={`هيتشال ${n} من ${p.pieceName}`}>
                            {n}
                          </span>
                          <Button size="icon" variant="ghost" aria-label={`شيل ${p.pieceName}`} disabled={n === p.owed} onClick={() => setN(p.requirementId, n + 1, p.owed)}>
                            <Plus />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}

      <h2 className="mb-2 text-lg">زوّد قطع أو أطقم</h2>
      <AddItem
        tree={fullTree}
        displayAllowed={displayAllowed}
        onAdd={(added, newVariants) => {
          if (newVariants.length) setColorVariants((x) => [...x.filter((v) => !newVariants.some((n) => n.id === v.id)), ...newVariants]);
          setLines((x) => [...x, ...added]);
        }}
      />
      {lines.length ? (
        <ul className="mt-3 space-y-2" aria-label="هيتضاف للعقد">
          {lines.map((l, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-[10px] border border-success bg-success-tint px-3 py-2">
              <span>+ {describeLine(fullTree, l)}</span>
              <Button size="icon" variant="ghost" aria-label="شيل" onClick={() => setLines((x) => x.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <Field label="سبب التعديل" htmlFor="ereason" error={errors.reason} hint="لازم لو شلت أو زوّدت قطع. بيوصل للسيلز وبيفضل مكتوب في العقد." className="mt-5">
        <Textarea id="ereason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: العميل غيّر لون الدولاب لأبيض" />
      </Field>

      <div className="mt-2 flex gap-2">
        <Button variant="primary" disabled={!changed} onClick={goReview}>
          التالي: مراجعة
        </Button>
      </div>
      {!changed ? <p className="mt-2 text-[15px] text-ink-2">عقد رقم <bdi dir="ltr" className="font-mono">{contractNumber}</bdi> — غيّر حاجة الأول.</p> : null}
    </div>
  );
}
