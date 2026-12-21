"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { orderFromSupplierAction } from "@/app/actions/production";
import { weekdayLabel } from "@/domain/contracts/dates";

const sets = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

export interface SupplierChoice {
  supplier: string;
  /** Sets a week; 0 = no limit set. */
  weekly: number;
  atSupplier: number;
  /** The day this request would be done there (null = no limit set). */
  finish: string | null;
}

/**
 * DECISIONS 103: upholstery — pick the supplier and order in one step; the status moves by itself after.
 * DECISIONS 117: each supplier with a weekly limit shows what he has, and the day this request would
 * be done there; a warning (never a block) when that is after the customer's day.
 */
export function OrderFromSupplier({
  id,
  supplier,
  suppliers,
  choices = [],
  due = null,
}: {
  id: string;
  supplier: string | null;
  suppliers: string[];
  choices?: SupplierChoice[];
  /** The customer's day (contract promised date, else "needed by"), YYYY-MM-DD. */
  due?: string | null;
}) {
  const [picked, setPicked] = useState(supplier ?? "");
  const a = useAction(orderFromSupplierAction, { success: "اتسجل — الحالة بقت تحت التصنيع" });
  const options = supplier && !suppliers.includes(supplier) ? [...suppliers, supplier] : suppliers;
  const info = new Map(choices.map((c) => [c.supplier, c]));
  const chosen = picked ? info.get(picked) : undefined;
  const late = !!(chosen?.finish && due && chosen.finish > due);
  return (
    <div className="flex max-w-[min(28rem,calc(100vw-2rem))] flex-col gap-2">
      <div className="flex items-center gap-2">
        <Select aria-label="المورد" className="h-12 min-w-0 flex-1 sm:w-64 sm:flex-none" value={picked} onChange={(e) => setPicked(e.target.value)} disabled={a.pending}>
          <option value="">اختار المورد</option>
          {options.map((s) => {
            const c = info.get(s);
            return (
              <option key={s} value={s}>
                {c && c.weekly > 0 ? `${s} (عنده ${sets(c.atSupplier)} من ${sets(c.weekly)})` : s}
              </option>
            );
          })}
        </Select>
        <Button variant="primary" disabled={a.pending || !picked} onClick={() => a.run({ productionRequestId: id, supplier: picked })}>
          {a.pending ? "لحظة..." : "اتطلب من المورد"}
        </Button>
      </div>
      {chosen?.finish ? (
        <p className={late ? "rounded-[10px] bg-danger-tint px-3 py-2 text-[15px] text-danger" : "text-[15px] text-ink-2"} data-testid="supplier-finish" role={late ? "alert" : undefined}>
          {late
            ? `${picked} عنده شغل كتير: الطلب ده هيخلص عنده حوالي ${weekdayLabel(chosen.finish)}، بعد ميعاد العميل (${weekdayLabel(due!)}). ممكن تختار مورد تاني، أو تطلبه برضه وتغيّر الميعاد.`
            : `على حسب الشغل اللي عند ${picked}، هيخلص حوالي ${weekdayLabel(chosen.finish)}.`}
        </p>
      ) : null}
    </div>
  );
}
