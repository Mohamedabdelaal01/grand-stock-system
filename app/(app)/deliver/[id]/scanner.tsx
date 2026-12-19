"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { checkDeliveryScanAction, deliverContractAction } from "@/app/actions/contracts";
import { cn } from "@/lib/utils";
import { Serial, useLabels } from "@/components/domain/serial";

interface PlanUnit {
  unitId: string;
  serial: string;
  piece: string;
}

/**
 * Follow-up 03 D3: scan every remaining unit (each scan is only checked), then one "سلّم"
 * delivers them all. The server refuses an incomplete list too. Owner 2026-12-18 (DECISIONS 94):
 * each piece also has an "اتمسح" button that ticks it without the camera or the serial; those
 * pieces are recorded as ticked by hand in the delivery's audit. Without labels (DECISIONS 105)
 * there is no scanner: every piece is ticked "اتسلّمت" from the list.
 */
export function DeliverScanner({ contractId, units, partial }: { contractId: string; units: PlanUnit[]; partial: boolean }) {
  const router = useRouter();
  const labels = useLabels();
  const [scanned, setScanned] = useState<string[]>([]);
  const [byHand, setByHand] = useState<string[]>([]);
  const seen = useRef(new Set<string>());
  const deliver = useAction(deliverContractAction, {
    success: (r) => (r.contractDelivered ? "العقد اتسلّم بالكامل" : `اتسلّم ${r.units} قطعة`),
    onSuccess: () => router.refresh(),
  });
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await checkDeliveryScanAction({ requestId: crypto.randomUUID(), contractId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      if (seen.current.has(r.data.unitId)) return { ok: true, message: `${r.data.serial} اتمسحت قبل كده`, detail: r.data.piece };
      seen.current.add(r.data.unitId);
      setScanned((s) => [...s, r.data.unitId]);
      return { ok: true, message: `تمام ${r.data.serial}`, detail: `${r.data.piece} — اتمسح ${seen.current.size} من ${r.data.total}` };
    },
    [contractId],
  );
  const tick = (unitId: string) => {
    if (seen.current.has(unitId)) return;
    seen.current.add(unitId);
    setScanned((s) => [...s, unitId]);
    setByHand((s) => [...s, unitId]);
  };
  const done = scanned.length === units.length;
  return (
    <div className="space-y-4">
      {labels ? <Scanner onScan={onScan} /> : null}
      <p className="text-lg font-bold" role="status" data-testid="scan-count">
        {labels ? "اتمسح" : "اتعلّم"} {scanned.length} من {units.length}
      </p>
      <ul className="space-y-1" data-testid="deliver-units">
        {units.map((u) => {
          const ok = scanned.includes(u.unitId);
          return (
            <li key={u.unitId} className={cn("flex items-center gap-2 rounded-[10px] px-3 py-2", ok ? "bg-success-tint text-success" : "bg-surface")}>
              {ok ? <Check className="size-5" aria-label={labels ? "اتمسحت" : "اتعلّمت"} /> : <span className="inline-block size-5" aria-hidden />}
              <Serial>{u.serial}</Serial>{u.piece}
              {ok ? null : (
                <Button variant="secondary" size="sm" className="ms-auto" onClick={() => tick(u.unitId)} data-testid="tick-unit">
                  {labels ? "اتمسح" : "اتسلّمت"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {deliver.error ? <p role="alert" className="text-danger">{deliver.error}</p> : null}
      <Button variant="primary" size="lg" className="w-full" disabled={!done || deliver.pending} onClick={() => deliver.run({ contractId, unitIds: scanned, byHand })}>
        {deliver.pending ? "بيتسلّم..." : partial ? `سلّم ${units.length} قطعة (تسليم جزئي بموافقة)` : "سلّم العقد كله"}
      </Button>
      {!done ? (
        <p className="text-[15px] text-ink-2">
          {labels ? "زرار التسليم بيشتغل لما تمسح كل القطع، بالكاميرا أو بزرار «اتمسح» جنب القطعة." : "علّم «اتسلّمت» قدام كل قطعة وهي خارجة، وزرار التسليم هيشتغل لما تعلّم الكل."}
        </p>
      ) : null}
    </div>
  );
}
