"use client";

import { ConfirmAction } from "@/components/domain/confirm-action";
import { conditionAction, voidUnitAction } from "@/app/actions/ops";

export function UnitConditionActions({ unitId, status, commitment }: { unitId: string; status: string; commitment: string }) {
  const actions: React.ReactNode[] = [];
  if (status === "IN_STOCK" || status === "ON_DISPLAY") {
    actions.push(
      <ConfirmAction
        key="dmg"
        label="سجّلها تالفة"
        variant="danger"
        title="تسجّل القطعة تالفة؟"
        description={commitment !== "FREE" ? "القطعة متسكّنة على عقد — هتتشال من العقد ومدير الفرع هيتبلّغ." : "القطعة مش هتبان متاحة للبيع."}
        confirmLabel="سجّل تالفة"
        confirmVariant="dangerSolid"
        reason="required"
        action={(i: { requestId: string; reason?: string }) => conditionAction({ requestId: i.requestId, unitId, action: "MARK_DAMAGED", note: i.reason })}
        payload={{}}
        success="اتسجلت تالفة"
      />,
    );
  }
  if (status === "DAMAGED") {
    actions.push(
      <ConfirmAction key="fix" label="اتصلحت" variant="primary" title="القطعة اتصلحت ورجعت سليمة؟" confirmLabel="رجّعها للمخزون" reason="optional"
        action={(i: { requestId: string; reason?: string }) => conditionAction({ requestId: i.requestId, unitId, action: "REPAIRED", note: i.reason })}
        payload={{}} success="رجعت للمخزون" />,
    );
  }
  if (status === "IN_STOCK") {
    actions.push(
      <ConfirmAction key="on" label="حطها في العرض" title="القطعة هتتحط في العرض؟" confirmLabel="حطها في العرض"
        action={(i: { requestId: string }) => conditionAction({ requestId: i.requestId, unitId, action: "DISPLAY_ON" })}
        payload={{}} success="بقت معروضة" />,
    );
  }
  if (status === "ON_DISPLAY") {
    actions.push(
      <ConfirmAction key="off" label="شيلها من العرض" title="القطعة هتتشال من العرض؟" confirmLabel="شيلها"
        action={(i: { requestId: string }) => conditionAction({ requestId: i.requestId, unitId, action: "DISPLAY_OFF" })}
        payload={{}} success="اتشالت من العرض" />,
    );
  }
  if (!actions.length) return null;
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4">
      <p className="mb-2 font-medium">حالة القطعة</p>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

/** Cancel a unit that was registered by mistake (wrong piece, entered twice). */
export function UnitVoidAction({ unitId, serial, committed }: { unitId: string; serial: string; committed: boolean }) {
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4" data-testid="unit-void">
      <p className="font-medium">اتسجلت غلط؟</p>
      {committed ? (
        <p className="mt-1 text-[15px] text-ink-2">القطعة ممسوكة أو متسكّنة على عقد. فكّها من العقد الأول، وبعدين تقدر تلغيها من هنا.</p>
      ) : (
        <>
          <p className="mb-2 mt-1 text-[15px] text-ink-2">لو القطعة دي اتسجلت بالغلط (قطعة غلط أو اتسجلت مرتين) الغيها. هتفضل في السجل بتاريخها، بس مش هتتحسب في المخزون تاني، والإدارة هتتبلّغ.</p>
          <ConfirmAction
            label="الغي القطعة (اتسجلت غلط)"
            variant="danger"
            title={`تلغي القطعة ${serial}؟`}
            description="الإلغاء مش بيترجع. لو القطعة موجودة فعلاً متلغيهاش: استخدم الجرد أو التحويل."
            confirmLabel="الغيها"
            confirmVariant="dangerSolid"
            reason="required"
            action={(i: { requestId: string; reason?: string }) => voidUnitAction({ requestId: i.requestId, unitId, reason: i.reason ?? "" })}
            payload={{}}
            success="القطعة اتلغت"
          />
        </>
      )}
    </div>
  );
}
