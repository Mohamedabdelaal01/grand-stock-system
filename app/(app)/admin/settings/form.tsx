"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { saveSettingsAction } from "@/app/actions/admin";
import type { EffectiveSettings } from "@/domain/core/settings";

export function SettingsForm({ initial, readOnly }: { initial: EffectiveSettings; readOnly: boolean }) {
  const [s, setS] = useState({
    approvalHoldHours: String(initial.approvalHoldHours),
    reservationAgingDays: String(initial.reservationAgingDays),
    countApprovalThreshold: String(initial.countApprovalThreshold),
    pdfMaxMb: String(initial.pdfMaxMb),
    displayUnitsReservable: initial.displayUnitsReservable as boolean,
    contractNumberScope: initial.contractNumberScope as "branch" | "company",
    digits: initial.digits as "latin" | "arabic-indic",
    promisedDateRequired: initial.promisedDateRequired as boolean,
    productionBufferDays: String(initial.productionBufferDays),
    coordinationGapDays: String(initial.coordinationGapDays),
    partialDeliveryException: initial.partialDeliveryException as boolean,
    lowStockSets: String(initial.lowStockSets),
    farContractDays: String(initial.farContractDays),
    farReserveDays: String(initial.farReserveDays),
  });
  const a = useAction(saveSettingsAction, { success: "الإعدادات اتحفظت" });
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: "approvalHoldHours" | "reservationAgingDays" | "countApprovalThreshold" | "pdfMaxMb" | "productionBufferDays" | "coordinationGapDays" | "lowStockSets" | "farContractDays" | "farReserveDays", label: string, hint: string) => (
    <Field label={label} htmlFor={k} hint={hint} error={a.fieldErrors[k]}>
      <Input id={k} value={s[k]} disabled={readOnly} onChange={(e) => set(k, e.target.value)} dir="ltr" inputMode="numeric" className="w-28 text-center num" />
    </Field>
  );
  return (
    <form
      className="max-w-xl rounded-[10px] border border-sand bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ ...s, approvalHoldHours: Number(s.approvalHoldHours), reservationAgingDays: Number(s.reservationAgingDays), countApprovalThreshold: Number(s.countApprovalThreshold), pdfMaxMb: Number(s.pdfMaxMb), productionBufferDays: Number(s.productionBufferDays), coordinationGapDays: Number(s.coordinationGapDays), lowStockSets: Number(s.lowStockSets), farContractDays: Number(s.farContractDays), farReserveDays: Number(s.farReserveDays) });
      }}
    >
      {num("approvalHoldHours", "مهلة مسك القطع لحد موافقة مدير الفرع (بالساعات)", "لو المدير ما وافقش في المهلة دي القطع بترجع متاحة")}
      {num("reservationAgingDays", "الحجز يتعتبر قديم بعد (يوم)", "حجز متسكّن وما اتسلّمش بعد المدة دي بيظهر للمدير")}
      {num("countApprovalThreshold", "حد اعتماد الجرد (عدد قطع)", "لو الفروق أكتر من الرقم ده، مدير الشركة هو اللي يعتمد")}
      {num("pdfMaxMb", "أقصى حجم لملف PDF (ميجا)", "")}
      <label className="mb-4 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.displayUnitsReservable} onChange={(e) => set("displayUnitsReservable", e.target.checked)} />
        القطع المعروضة في الفروع ينفع تتحجز للعملاء
      </label>
      <Field label="رقم العقد بيتكرر؟" htmlFor="cns">
        <Select id="cns" disabled={readOnly} value={s.contractNumberScope} onChange={(e) => set("contractNumberScope", e.target.value as "branch" | "company")}>
          <option value="branch">مينفعش يتكرر في نفس الفرع (ينفع في فرع تاني)</option>
          <option value="company">مينفعش يتكرر في الشركة كلها</option>
        </Select>
      </Field>
      <h2 className="mb-3 mt-2 text-[17px] font-bold">المصنع والتسليم</h2>
      <label className="mb-4 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.promisedDateRequired} onChange={(e) => set("promisedDateRequired", e.target.checked)} />
        ميعاد التسليم المتفق عليه مع العميل إجباري في العقد الجديد
      </label>
      {num("productionBufferDays", "\"مطلوب قبل\" في طلب التصنيع = ميعاد العميل ناقص (يوم)", "مدة للمخزن بين ما القطع تيجي من المصنع وتسليم العميل")}
      {num("coordinationGapDays", "فرق المواعيد بين قسمين المصنع (يوم)", "لو الفرق بين الميعادين المتوقعين أكتر من كده بيظهر تنبيه للقسمين")}
      {num("lowStockSets", "تنبيه المصنع لما الأطقم الفاضية في المخزن الرئيسي تقل عن", "مدير القسم المختص بيوصله إشعار لما موديل ينزل تحت الرقم ده (0 = مفيش تنبيه)")}
      {num("farContractDays", "العقد اللي ميعاد تسليمه بعد أكتر من (يوم) يروح للمصنع من غير ما يمسك من المخزن", "مدة التصنيع تقريباً. بعد موافقة مدير الفرع بيتعمل طلب تصنيع أوتوماتيك (0 = مقفول)")}
      {num("farReserveDays", "العقد ده يتحجزله أوتوماتيك قبل التسليم بـ (يوم)", "يتحجز اللي المصنع خلّصه، ولو المصنع اتأخر في قطعة تتاخد من المخزن لو موجودة")}
      <label className="mb-4 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.partialDeliveryException} onChange={(e) => set("partialDeliveryException", e.target.checked)} />
        مدير الفرع يقدر يوافق على تسليم جزئي مرة واحدة بسبب مكتوب (استثناء)
      </label>
      {!readOnly ? <Button type="submit" variant="primary" disabled={a.pending}>{a.pending ? "بيتحفظ..." : "احفظ"}</Button> : <p className="text-ink-2">التعديل للأدمن بس.</p>}
    </form>
  );
}
