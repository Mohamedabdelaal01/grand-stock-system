import { Section } from "@/components/domain/page";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { createRestockAction } from "@/app/actions/production";
import type { RestockRow } from "@/domain/production/restock";

/** Owner 2026-12-17: "نواقص مخزون" — broken sets in the warehouse, with what completes them. */
export function RestockSection({ rows, canMake, warehouse }: { rows: RestockRow[]; canMake: boolean; warehouse: string }) {
  return (
    <Section title={`نواقص مخزون (${rows.length})`}>
      <p className="mb-2 text-[15px] text-ink-2">أطقم في {warehouse} اتاخد منها قطع ومبقتش كاملة. صنّع القطع الناقصة عشان الطقم يكمل.</p>
      {rows.length === 0 ? (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2" data-testid="restock-empty">
          كل الأطقم في المخزن كاملة.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="restock">
          {rows.map((r) => {
            const missing = r.pieces.filter((p) => p.missing > 0);
            const extra = r.pieces.filter((p) => p.free > 0);
            return (
              <li key={r.variantId} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-restock={r.variantId}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">
                      {r.modelName} {r.finishName} <span className="text-[15px] font-normal text-ink-2">— {r.category}</span>
                    </p>
                    <p className="text-[15px]">
                      ناقص: {missing.map((p, i) => (
                        <span key={p.pieceSkuId}>
                          {i ? "، " : ""}
                          {p.name} <span className="num">× {p.missing}</span>
                        </span>
                      ))}
                    </p>
                    <p className="text-[15px] text-ink-2">
                      في المخزن دلوقتي: <span className="num">{r.fullNow}</span> طقم كامل
                      {extra.length ? (
                        <>
                          {" "}— القطع: {extra.map((p, i) => (
                            <span key={p.pieceSkuId}>
                              {i ? "، " : ""}
                              {p.name} <span className="num">{p.free}</span>
                            </span>
                          ))}
                        </>
                      ) : null}
                    </p>
                    {r.pieces.some((p) => p.open > 0) ? (
                      <p className="text-[14px] text-ink-2">
                        متطلب قبل كده: {r.pieces.filter((p) => p.open > 0).map((p) => `${p.name} ${p.open}`).join("، ")}
                      </p>
                    ) : null}
                  </div>
                  {canMake ? (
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
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-[14px] text-ink-2">
        الطلب بيروح {warehouse} ويتعمل زي أي طلب: ابدأ، جاهز، والمخزن يستلم.
      </p>
    </Section>
  );
}
