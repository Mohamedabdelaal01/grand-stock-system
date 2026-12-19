"use client";

import { ConfirmAction } from "@/components/domain/confirm-action";
import { conditionAction, voidUnitAction } from "@/app/actions/ops";

/** Owner 2026-12-19: a showroom piece is always on display, a warehouse piece never; no display buttons. */
export function UnitConditionActions({ unitId, status, commitment, atBranch }: { unitId: string; status: string; commitment: string; atBranch: boolean }) {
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
      <ConfirmAction key="fix" label="اتصلحت" variant="primary" title="القطعة اتصلحت ورجعت سليمة؟" confirmLabel={atBranch ? "رجّعها للعرض" : "رجّعها للمخزون"} reason="optional"
        action={(i: { requestId: string; reason?: string }) => conditionAction({ requestId: i.requestId, unitId, action: "REPAIRED", note: i.reason })}
        payload={{}} success={atBranch ? "رجعت للعرض" : "رجعت للمخزون"} />,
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
