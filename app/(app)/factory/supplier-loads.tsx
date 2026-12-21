import { formatSets } from "@/domain/factory/capacity";
import { weekdayLabel } from "@/domain/contracts/dates";
import type { SupplierLoad } from "@/domain/factory/supplier-capacity";
import { cn } from "@/lib/utils";

/**
 * Owner 2026-12-21 (DECISIONS 117): what each upholstery supplier has now (ordered, not sent yet)
 * against his week. Suppliers with a weekly limit first; the others only when they hold orders.
 */
export function SupplierLoads({ loads }: { loads: SupplierLoad[] }) {
  const limited = loads.filter((l) => l.weekly > 0);
  const others = loads.filter((l) => l.weekly === 0 && l.requests > 0);
  if (!limited.length && !others.length) return null;
  return (
    <section className="mb-4 rounded-[10px] border border-sand bg-surface px-4 py-3" aria-labelledby="supplier-loads" data-testid="supplier-loads">
      <h2 id="supplier-loads" className="mb-2 text-lg">شغل الموردين</h2>
      <ul className="space-y-3">
        {limited.map((l) => {
          const weeks = l.atSupplier / l.weekly;
          const pct = Math.min(100, Math.round(weeks * 100));
          const over = weeks > 1 + 1e-6;
          return (
            <li key={l.supplier} data-testid={`supplier-load-${l.supplier}`}>
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[15px]">
                <span className="font-medium">{l.supplier}</span>
                <span className={cn("num", over ? "font-bold text-danger" : "text-ink-2")}>
                  عنده {formatSets(l.atSupplier)} طقم من {formatSets(l.weekly)} في الأسبوع{over ? " — أكتر من أسبوع شغل" : ""}
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-band" role="meter" aria-valuemin={0} aria-valuemax={l.weekly} aria-valuenow={l.atSupplier} aria-label={`شغل ${l.supplier}`}>
                <div className={cn("h-full rounded-full", over ? "bg-danger" : "bg-ink-2")} style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-[14px] text-ink-2">
                {l.clearDay ? <>يخلّص اللي عنده حوالي {weekdayLabel(l.clearDay)} (<span className="num">{l.requests}</span> طلب).</> : "مفيش عنده شغل دلوقتي."}
              </p>
            </li>
          );
        })}
      </ul>
      {others.length ? (
        <p className="mt-3 text-[14px] text-ink-2">
          من غير طاقة متسجلة:{" "}
          {others.map((l, i) => (
            <span key={l.supplier}>
              {i ? "، " : ""}
              {l.supplier} عنده <span className="num">{formatSets(l.atSupplier)}</span> طقم
            </span>
          ))}
          . الأدمن يقدر يكتب طاقتهم من الإعدادات.
        </p>
      ) : null}
    </section>
  );
}
