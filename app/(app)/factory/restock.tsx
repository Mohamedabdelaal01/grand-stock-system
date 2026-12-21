import { ConfirmAction } from "@/components/domain/confirm-action";
import { createRestockAction } from "@/app/actions/production";
import type { RestockRow } from "@/domain/production/restock";
import { cn } from "@/lib/utils";
import { SidePanel, TargetEdit } from "./stock-panel-client";

/** "ناقص: 1 طقم + كومودينو × 1" — whole sets first, then the loose pieces. */
function missingText(r: RestockRow) {
  const parts = [
    ...(r.wholeSets ? [`${r.wholeSets} طقم كامل`] : []),
    ...r.pieces.filter((p) => p.extra > 0).map((p) => `${p.name} × ${p.extra}`),
  ];
  return parts.join(" + ");
}

/**
 * Owner 2026-12-17 "نواقص مخزون" + 2026-12-21 "يظهرله الاستوك في الجنب": every model of the
 * division with its free full sets in the warehouse, its target and what is missing to reach it.
 * Beside the requests on a computer, folded on top on a phone.
 */
export function StockPanel({
  rows,
  canMake,
  canTarget,
  sharedTarget,
  warehouse,
}: {
  rows: RestockRow[];
  canMake: boolean;
  canTarget: boolean;
  sharedTarget: number;
  warehouse: string;
}) {
  const short = rows.filter((r) => r.missing > 0).length;
  return (
    <SidePanel title="المخزون" summary={short ? "موديل ناقص" : "كله كامل"} short={short}>
      <p className="mb-2 text-[14px] text-ink-2">
        الأطقم الكاملة الفاضية في {warehouse}، والمفروض يبقى فيه كام. «صنّع» بيطلب الناقص بس، واللي اتطلب قبل كده مش بيتحسب تاني.
      </p>
      {rows.length === 0 ? (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2" data-testid="restock-empty">
          مفيش موديلات للقسم ده.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="restock">
          {rows.map((r) => {
            const missing = r.pieces.filter((p) => p.missing > 0);
            const loose = r.pieces.filter((p) => p.free > 0 && p.free > r.fullNow * Math.max(1, p.qtyPerSet));
            const ordered = r.pieces.filter((p) => p.open > 0);
            return (
              <li
                key={r.variantId}
                className={cn("rounded-[10px] border bg-surface px-3 py-2.5", r.missing ? "border-sand-2" : "border-sand")}
                data-stock={r.variantId}
                {...(r.missing ? { "data-restock": r.variantId } : {})}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold leading-snug">
                      {r.modelName} {r.finishName} <span className="text-[14px] font-normal text-ink-2">— {r.category}</span>
                    </p>
                    <p className="text-[15px]">
                      في المخزن <span className="num font-bold">{r.fullNow}</span> من <span className="num">{r.target}</span> طقم
                    </p>
                  </div>
                  {canMake && r.missing ? (
                    <ConfirmAction
                      size="sm"
                      label="صنّع"
                      variant="primary"
                      title={`تصنّع نواقص ${r.modelName}؟`}
                      description={`هيتعمل طلب تصنيع للمخزن: ${missing.map((p) => `${p.name} × ${p.missing}`).join("، ")} — عشان يبقى فيه ${r.sets} طقم كامل`}
                      confirmLabel="صنّع"
                      action={createRestockAction}
                      payload={{ variantId: r.variantId }}
                      success="اتعمل طلب التصنيع"
                    />
                  ) : null}
                </div>
                {r.missing ? (
                  <p className="text-[15px] font-medium text-danger" data-testid="stock-missing">
                    ناقص: <span className="num">{missingText(r)}</span>
                  </p>
                ) : (
                  <p className="text-[15px] text-success">كامل</p>
                )}
                {loose.length ? (
                  <p className="text-[14px] text-ink-2">
                    قطع لوحدها: {loose.map((p) => `${p.name} ${p.free - r.fullNow * Math.max(1, p.qtyPerSet)}`).join("، ")}
                  </p>
                ) : null}
                {ordered.length ? (
                  <p className="text-[14px] text-ink-2">متطلب قبل كده: {ordered.map((p) => `${p.name} ${p.open}`).join("، ")}</p>
                ) : null}
                {canTarget ? <TargetEdit variantId={r.variantId} target={r.target} own={r.ownTarget} shared={sharedTarget} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-[14px] text-ink-2">الطلب بيروح {warehouse} ويتعمل زي أي طلب: ابدأ، جاهز، والمخزن يستلم.</p>
    </SidePanel>
  );
}
