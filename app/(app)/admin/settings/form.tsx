"use client";

import { useState } from "react";
import { normalizeDigits } from "@/domain/core/validation";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { saveSettingsAction } from "@/app/actions/admin";
import type { EffectiveSettings } from "@/domain/core/settings";
import { factoryDivisions } from "@/config/company";

type DivCode = (typeof factoryDivisions)[number]["code"];
/** getUTCDay order: 0 = Sunday … 6 = Saturday; shown from Saturday, the Egyptian week. */
const WEEK: [number, string][] = [[6, "السبت"], [0, "الحد"], [1, "الاتنين"], [2, "التلات"], [3, "الأربع"], [4, "الخميس"], [5, "الجمعة"]];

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
    leadDaysWoodStandard: String(initial.leadDaysWoodStandard),
    leadDaysWoodCustom: String(initial.leadDaysWoodCustom),
    leadDaysUph: String(initial.leadDaysUph),
    outsideMadeDays: String(initial.outsideMadeDays),
    displayRemakeDays: String(initial.displayRemakeDays),
    paymentReminderDays: String(initial.paymentReminderDays),
    supplierFollowUpDays: String(initial.supplierFollowUpDays),
    labelsEnabled: initial.labelsEnabled as boolean,
  });
  const [daily, setDaily] = useState<Record<DivCode, string>>(
    Object.fromEntries(factoryDivisions.map((d) => [d.code, String((initial.factoryDailySets as Record<string, number>)[d.code] ?? 0)])) as Record<DivCode, string>,
  );
  const [suppliers, setSuppliers] = useState((initial.suppliers ?? []).join("\n"));
  const [weekly, setWeekly] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries((initial.supplierWeeklySets ?? {}) as Record<string, number>).map(([k, v]) => [k, String(v)])),
  );
  const [bins, setBins] = useState((initial.warehouseBins ?? []).join("\n"));
  const [staff, setStaff] = useState((initial.deliveryStaff ?? []).join("\n"));
  const [shippers, setShippers] = useState((initial.shippers ?? []).join("\n"));
  const [techs, setTechs] = useState((initial.maintenanceStaff ?? []).join("\n"));
  const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);
  const [offDays, setOffDays] = useState<number[]>([...(initial.factoryOffDays ?? [])]);
  const a = useAction(saveSettingsAction, { success: "الإعدادات اتحفظت" });
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: "approvalHoldHours" | "reservationAgingDays" | "countApprovalThreshold" | "pdfMaxMb" | "productionBufferDays" | "coordinationGapDays" | "lowStockSets" | "farContractDays" | "farReserveDays" | "leadDaysWoodStandard" | "leadDaysWoodCustom" | "leadDaysUph" | "outsideMadeDays" | "displayRemakeDays" | "paymentReminderDays" | "supplierFollowUpDays", label: string, hint: string) => (
    <Field label={label} htmlFor={k} hint={hint} error={a.fieldErrors[k]}>
      <Input id={k} value={s[k]} disabled={readOnly} onChange={(e) => set(k, e.target.value)} dir="ltr" inputMode="numeric" className="w-28 text-center num" />
    </Field>
  );
  return (
    <form
      className="max-w-xl rounded-[10px] border border-sand bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void a.run({ ...s, approvalHoldHours: Number(s.approvalHoldHours), reservationAgingDays: Number(s.reservationAgingDays), countApprovalThreshold: Number(s.countApprovalThreshold), pdfMaxMb: Number(s.pdfMaxMb), productionBufferDays: Number(s.productionBufferDays), coordinationGapDays: Number(s.coordinationGapDays), lowStockSets: Number(s.lowStockSets), farContractDays: Number(s.farContractDays), farReserveDays: Number(s.farReserveDays), leadDaysWoodStandard: Number(s.leadDaysWoodStandard), leadDaysWoodCustom: Number(s.leadDaysWoodCustom), leadDaysUph: Number(s.leadDaysUph), outsideMadeDays: Number(s.outsideMadeDays), displayRemakeDays: Number(s.displayRemakeDays), paymentReminderDays: Number(s.paymentReminderDays), supplierFollowUpDays: Number(s.supplierFollowUpDays), factoryDailySets: Object.fromEntries(factoryDivisions.map((d) => [d.code, Number(daily[d.code])])) as Record<DivCode, number>, factoryOffDays: offDays, suppliers: lines(suppliers), supplierWeeklySets: Object.fromEntries(lines(suppliers).map((n) => [n, Number(normalizeDigits(weekly[n] ?? "") || 0)]).filter(([, v]) => v !== 0)), warehouseBins: lines(bins), deliveryStaff: lines(staff), shippers: lines(shippers), maintenanceStaff: lines(techs) });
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
      <h2 className="mb-1 mt-2 text-[17px] font-bold">الملصقات والسيريال</h2>
      <label className="mb-1 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.labelsEnabled} onChange={(e) => set("labelsEnabled", e.target.checked)} data-testid="labels-enabled" />
        القطع عليها ملصقات QR وسيريال
      </label>
      <p className="mb-4 text-[15px] text-ink-2">
        {s.labelsEnabled
          ? "الجرد والتسليم والمرتجعات بالمسح، والسيريال والـQR ظاهرين، وطباعة الملصقات شغالة."
          : "مقفول: الجرد بيتعمل بالعدد لكل قطعة، والتسليم والمرتجعات باختيار القطعة من قايمة، ومحدش بيشوف سيريال أو QR. لما تفتحه، كل القطع اللي اتسجلت هتلاقي ملصقاتها مستنية الطباعة."}
      </p>
      <h2 className="mb-3 mt-2 text-[17px] font-bold">المصنع والتسليم</h2>
      <label className="mb-4 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.promisedDateRequired} onChange={(e) => set("promisedDateRequired", e.target.checked)} />
        ميعاد التسليم المتفق عليه مع العميل إجباري في العقد الجديد
      </label>
      {num("productionBufferDays", "\"مطلوب قبل\" في طلب التصنيع = ميعاد العميل ناقص (يوم)", "مدة للمخزن بين ما القطع تيجي من المصنع وتسليم العميل")}
      {num("coordinationGapDays", "فرق المواعيد بين قسمين المصنع (يوم)", "لو الفرق بين الميعادين المتوقعين أكتر من كده بيظهر تنبيه للقسمين")}
      {num("lowStockSets", "المخزن الرئيسي لازم يبقى فيه من كل موديل (طقم)", "المصنع بيشوف كل موديل ناقصه كام لحد الرقم ده، ومدير القسم بيوصله إشعار لما موديل ينزل تحته. ممكن تغيّره لموديل لوحده من صفحة المصنع (0 = مفيش)")}
      {num("farContractDays", "العقد اللي ميعاد تسليمه بعد أكتر من (يوم) يروح للمصنع من غير ما يمسك من المخزن", "مدة التصنيع تقريباً. بعد موافقة مدير الفرع بيتعمل طلب تصنيع أوتوماتيك (0 = مقفول)")}
      {num("farReserveDays", "العقد ده يتحجزله أوتوماتيك قبل التسليم بـ (يوم)", "يتحجز اللي المصنع خلّصه، ولو المصنع اتأخر في قطعة تتاخد من المخزن لو موجودة")}
      <h2 className="mb-1 mt-2 text-[17px] font-bold">مدة التصنيع وميعاد التسليم</h2>
      <p className="mb-3 text-[15px] text-ink-2">
        لما قطعة مش موجودة في المخزن، أقرب ميعاد تسليم بيظهر للسيلز بعد المدة دي من يوم العقد، وما يقدرش يختار قبله.
      </p>
      {num("leadDaysWoodStandard", "نوم / سفرة / أطفال وشبابي استاندر (يوم)", "")}
      {num("leadDaysUph", "انتريهات وركنات (يوم)", "")}
      {num("outsideMadeDays", "عقد فيه «تصنيع» خاص (يوم)", "العقد كله بيتسلّم مرة واحدة، ومينفعش قبل المدة دي")}
      {num("displayRemakeDays", "معروض خارج السيستم بيتعمل جديد (يوم)", "لما العميل مش هياخد المعروض دلوقتي، بيتعمله واحد زيه في المدة دي")}
      {num("paymentReminderDays", "تنبيه السيلز يحصّل 100% من العقد قبل التسليم بـ (يوم)", "0 = مفيش تنبيه")}
      {num("supplierFollowUpDays", "مدير الانتريهات يتابع مع المورد قبل تسليم العميل بـ (يوم)", "الطلبات اللي لسه ما وصلتش المخزن بتظهرله فوق في صفحة المصنع + تنبيه مرة في اليوم. 0 = مفيش")}
      <h2 className="mb-1 mt-2 text-[17px] font-bold">طاقة المصنع في اليوم</h2>
      <p className="mb-3 text-[15px] text-ink-2">
        عدد الأطقم اللي القسم بيخلّصها في يوم الشغل. القطعة لوحدها بتتحسب جزء من الطقم، والبوف مش بيتحسب لأنه توريدات. لو اليوم اتملى الطلب بيترحّل لليوم اللي بعده (0 = من غير حد).
      </p>
      {factoryDivisions.map((d) => (
        <Field key={d.code} label={`${d.shortName} (طقم في اليوم)`} htmlFor={`cap-${d.code}`} error={a.fieldErrors[`factoryDailySets.${d.code}`]}>
          <Input id={`cap-${d.code}`} value={daily[d.code]} disabled={readOnly} onChange={(e) => setDaily((x) => ({ ...x, [d.code]: e.target.value }))} dir="ltr" inputMode="decimal" className="w-28 text-center num" />
        </Field>
      ))}
      <fieldset className="mb-4">
        <legend className="mb-2 font-medium">أيام إجازة المصنع</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {WEEK.map(([n, label]) => (
            <label key={n} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-5 accent-ink"
                disabled={readOnly}
                checked={offDays.includes(n)}
                onChange={(e) => setOffDays((x) => (e.target.checked ? [...x, n] : x.filter((y) => y !== n)))}
              />
              {label}
            </label>
          ))}
        </div>
        {a.fieldErrors.factoryOffDays ? <p className="mt-1 text-danger">{a.fieldErrors.factoryOffDays}</p> : null}
      </fieldset>
      <Field label="الموردين (اسم في كل سطر)" htmlFor="suppliers" hint="دي القايمة اللي بتظهر في عمود المورد في طلبات الفروع. لو شلت اسم، الطلبات القديمة بتفضل شايلاه." error={a.fieldErrors.suppliers}>
        <Textarea id="suppliers" rows={8} disabled={readOnly} value={suppliers} onChange={(e) => setSuppliers(e.target.value)} />
      </Field>
      <fieldset className="mb-4" data-testid="supplier-weekly">
        <legend className="mb-1 font-medium">طاقة كل مورد في الأسبوع (طقم)</legend>
        <p className="mb-2 text-[14px] text-ink-2">
          الطقم الكامل بواحد والقطعة لوحدها جزء منه. بيبان لمدير الانتريهات وهو بيختار المورد، والميعاد المتوقع بيتحسب على الشغل اللي عنده. فاضي = من غير حد.
        </p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          {lines(suppliers).map((n) => (
            <label key={n} className="flex items-center justify-between gap-2">
              <span className="truncate">{n}</span>
              <Input
                aria-label={`طاقة ${n} في الأسبوع`}
                value={weekly[n] ?? ""}
                disabled={readOnly}
                onChange={(e) => setWeekly((x) => ({ ...x, [n]: e.target.value }))}
                dir="ltr"
                inputMode="decimal"
                placeholder="—"
                className="h-10 w-20 text-center num"
              />
            </label>
          ))}
        </div>
        {Object.entries(a.fieldErrors).find(([k]) => k.startsWith("supplierWeeklySets"))?.[1] ? (
          <p className="mt-1 text-danger">{Object.entries(a.fieldErrors).find(([k]) => k.startsWith("supplierWeeklySets"))![1]}</p>
        ) : null}
      </fieldset>
      <h2 className="mb-1 mt-2 text-[17px] font-bold">المخزن والتسليم</h2>
      <p className="mb-3 text-[15px] text-ink-2">زي قوايم الشيت القديم. لو شلت اسم، القطع والتسليمات القديمة بتفضل شايلاه.</p>
      <Field label="أماكن التسكين في المخزن (مكان في كل سطر)" htmlFor="bins" hint="الباكيات اللي المخزنجي بيختار منها مكان القطعة." error={a.fieldErrors.warehouseBins}>
        <Textarea id="bins" rows={6} disabled={readOnly} value={bins} onChange={(e) => setBins(e.target.value)} />
      </Field>
      <Field label="مسئولين التسليم (اسم في كل سطر)" htmlFor="staff" error={a.fieldErrors.deliveryStaff}>
        <Textarea id="staff" rows={5} disabled={readOnly} value={staff} onChange={(e) => setStaff(e.target.value)} />
      </Field>
      <Field label="الشحن (سواق أو عربية، اسم في كل سطر)" htmlFor="shippers" error={a.fieldErrors.shippers}>
        <Textarea id="shippers" rows={5} disabled={readOnly} value={shippers} onChange={(e) => setShippers(e.target.value)} />
      </Field>
      <Field label="فنيين الصيانة (اسم في كل سطر)" htmlFor="techs" hint="اللي بيروحوا للعميل في طلبات الصيانة. لو القايمة فاضية بيتكتب الاسم بإيده." error={a.fieldErrors.maintenanceStaff}>
        <Textarea id="techs" rows={4} disabled={readOnly} value={techs} onChange={(e) => setTechs(e.target.value)} />
      </Field>
      <label className="mb-4 flex min-h-12 items-center gap-2">
        <input type="checkbox" className="size-5 accent-ink" disabled={readOnly} checked={s.partialDeliveryException} onChange={(e) => set("partialDeliveryException", e.target.checked)} />
        مدير الفرع يقدر يوافق على تسليم جزئي مرة واحدة بسبب مكتوب (استثناء)
      </label>
      {!readOnly ? <Button type="submit" variant="primary" disabled={a.pending}>{a.pending ? "بيتحفظ..." : "احفظ"}</Button> : <p className="text-ink-2">التعديل للأدمن بس.</p>}
    </form>
  );
}
