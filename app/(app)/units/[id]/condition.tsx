"use client";

import { ConfirmAction } from "@/components/domain/confirm-action";
import { conditionAction } from "@/app/actions/ops";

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
