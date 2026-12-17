"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { fillFromStockAction } from "@/app/actions/returns";

/** C5: reserve free stock for a short piece (MANAGER_DIRECT, auto-approved). */
export function FillFromStock({ contractId, requirementId, inStock, onDisplay, displayAllowed }: { contractId: string; requirementId: string; inStock: number; onDisplay: number; displayAllowed: boolean }) {
  const router = useRouter();
  const [fromDisplay, setFromDisplay] = useState(false);
  const a = useAction(fillFromStockAction, {
    success: (r) => (r.stillShort ? `اتسكّن ${r.reserved} — لسه ناقص ${r.stillShort}` : `اتسكّن ${r.reserved} على العقد`),
    onSuccess: () => router.refresh(),
    onError: () => router.refresh(),
  });
  const available = fromDisplay ? onDisplay : inStock;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {displayAllowed && onDisplay > 0 ? (
        <label className="flex min-h-10 items-center gap-2 text-[15px]">
          <input type="checkbox" checked={fromDisplay} onChange={(e) => setFromDisplay(e.target.checked)} className="size-5 accent-[#1C1917]" />
          من معروض فرعك ({onDisplay})
        </label>
      ) : null}
      <Button size="sm" variant="primary" disabled={!available || a.pending} onClick={() => a.run({ contractId, requirementId, fromDisplay })}>
        {a.pending ? "لحظة..." : "سكّن من المخزون"}
      </Button>
      {a.error ? (
        <p role="alert" className="w-full text-[15px] text-danger">
          {a.error}
        </p>
      ) : null}
    </div>
  );
}
