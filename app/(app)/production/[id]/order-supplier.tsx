"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { orderFromSupplierAction } from "@/app/actions/production";

/** DECISIONS 103: upholstery — pick the supplier and order in one step; the status moves by itself after. */
export function OrderFromSupplier({ id, supplier, suppliers }: { id: string; supplier: string | null; suppliers: string[] }) {
  const [picked, setPicked] = useState(supplier ?? "");
  const a = useAction(orderFromSupplierAction, { success: "اتسجل — الحالة بقت تحت التصنيع" });
  const options = supplier && !suppliers.includes(supplier) ? [...suppliers, supplier] : suppliers;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="المورد" className="h-12 w-40" value={picked} onChange={(e) => setPicked(e.target.value)} disabled={a.pending}>
        <option value="">اختار المورد</option>
        {options.map((s) => <option key={s} value={s}>{s}</option>)}
      </Select>
      <Button variant="primary" disabled={a.pending || !picked} onClick={() => a.run({ productionRequestId: id, supplier: picked })}>
        {a.pending ? "لحظة..." : "اتطلب من المورد"}
      </Button>
    </div>
  );
}
