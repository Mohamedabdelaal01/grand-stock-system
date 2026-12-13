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
  });
  const a = useAction(saveSettingsAction, { success: "الإعدادات اتحفظت" });
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: "approvalHoldHours" | "reservationAgingDays" | "countApprovalThreshold" | "pdfMaxMb", label: string, hint: string) => (
    <Field label={label} htmlFor={k} hint={hint} error={a.fieldErrors[k]}>
      <Input id={k} value={s[k]} disabled={readOnly} onChange={(e) => set(k, e.target.value)} dir="ltr" inputMode="numeric" className="w-28 text-center num" />
    </Field>
  );
  return (
    <form
      className="max-w-xl rounded-[10px] border border-sand bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ ...s, approvalHoldHours: Number(s.approvalHoldHours), reservationAgingDays: Number(s.reservationAgingDays), countApprovalThreshold: Number(s.countApprovalThreshold), pdfMaxMb: Number(s.pdfMaxMb) });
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
      {!readOnly ? <Button type="submit" variant="primary" disabled={a.pending}>{a.pending ? "بيتحفظ..." : "احفظ"}</Button> : <p className="text-ink-2">التعديل للأدمن بس.</p>}
    </form>
  );
}
