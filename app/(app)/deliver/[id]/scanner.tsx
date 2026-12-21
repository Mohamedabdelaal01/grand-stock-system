"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { checkDeliveryScanAction, deliverContractAction } from "@/app/actions/contracts";
import { cn } from "@/lib/utils";
import { Serial, useLabels } from "@/components/domain/serial";
import type { OutsideHandOver } from "@/domain/contracts/outside";

interface PlanUnit {
  unitId: string;
  serial: string;
  piece: string;
  /** DECISIONS 106: the warehouse bay to fetch it from, and parts still missing from it. */
  bin: string | null;
  parts: string[];
}

/**
 * Follow-up 03 D3: scan every remaining unit (each scan is only checked), then one "سلّم"
 * delivers them all. The server refuses an incomplete list too. Owner 2026-12-18 (DECISIONS 94):
 * each piece also has an "اتمسح" button that ticks it without the camera or the serial; those
 * pieces are recorded as ticked by hand in the delivery's audit. Without labels (DECISIONS 105)
 * there is no scanner: every piece is ticked "اتسلّمت" from the list.
 */
export function DeliverScanner({
  contractId,
  units,
  partial,
  outside,
  staff,
  shippers,
}: {
  contractId: string;
  units: PlanUnit[];
  partial: boolean;
  /** DECISIONS 119: outside lines handed over by the old system, ticked «اتسلّم» here too. */
  outside: OutsideHandOver[];
  staff: string[];
  shippers: string[];
}) {
  const router = useRouter();
  const labels = useLabels();
  const [scanned, setScanned] = useState<string[]>([]);
  const [byHand, setByHand] = useState<string[]>([]);
  const [handedBy, setHandedBy] = useState("");
  const [shippedBy, setShippedBy] = useState("");
  const [outsideTicked, setOutsideTicked] = useState<string[]>([]);
  const missing = units.filter((u) => u.parts.length);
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
  const done = scanned.length === units.length && outsideTicked.length === outside.length;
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
              <span className="min-w-0">
                <Serial>{u.serial}</Serial>{u.piece}
                {u.bin ? <span className="ms-2 rounded-full bg-band px-2 text-[14px] text-ink" data-testid="unit-bin-chip">{u.bin}</span> : null}
                {u.parts.length ? <span className="block text-[14px] text-danger">ناقص: {u.parts.join("، ")}</span> : null}
              </span>
              {ok ? null : (
                <Button variant="secondary" size="sm" className="ms-auto" onClick={() => tick(u.unitId)} data-testid="tick-unit">
                  {labels ? "اتمسح" : "اتسلّمت"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {outside.length ? (
        <div>
          <p className="mb-1 font-medium">خارج السيستم — بيتسلّم من الشيت القديم مع العقد</p>
          <ul className="space-y-1" data-testid="deliver-outside">
            {outside.map((o) => {
              const ok = outsideTicked.includes(o.id);
              return (
                <li key={o.id} className={cn("flex items-center gap-2 rounded-[10px] px-3 py-2", ok ? "bg-success-tint text-success" : "bg-surface")}>
                  {ok ? <Check className="size-5" aria-label="اتعلّمت" /> : <span className="inline-block size-5" aria-hidden />}
                  <span className="min-w-0">
                    {o.label}
                    <span className="block text-[14px] text-ink-2">{o.note}{o.making ? " — المصنع لسه ما علّمش إنه خلص" : ""}</span>
                  </span>
                  {ok ? null : (
                    <Button variant="secondary" size="sm" className="ms-auto" onClick={() => setOutsideTicked((x) => [...x, o.id])} data-testid="tick-outside">
                      اتسلّم
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {missing.length ? (
        <p role="alert" className="rounded-[10px] border border-danger bg-danger-tint px-3 py-2 text-[15px] text-danger" data-testid="deliver-missing-parts">
          خلي بالك: {missing.length === 1 ? "قطعة ناقصها جزء" : `${missing.length} قطع ناقصها أجزاء`} ({missing.map((u) => `${u.piece}: ${u.parts.join("، ")}`).join(" — ")}). اتفق مع العميل قبل ما تسلّم، أو كمّلها الأول.
        </p>
      ) : null}
      {staff.length || shippers.length ? (
        <div className="grid gap-x-3 sm:grid-cols-2">
          {staff.length ? (
            <Field label="مين بيسلّم" htmlFor="d-handed">
              <Select id="d-handed" value={handedBy} onChange={(e) => setHandedBy(e.target.value)}>
                <option value="">اختار</option>
                {staff.map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
            </Field>
          ) : null}
          {shippers.length ? (
            <Field label="الشحن" htmlFor="d-shipped">
              <Select id="d-shipped" value={shippedBy} onChange={(e) => setShippedBy(e.target.value)}>
                <option value="">اختار</option>
                {shippers.map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
            </Field>
          ) : null}
        </div>
      ) : null}
      {deliver.error ? <p role="alert" className="text-danger">{deliver.error}</p> : null}
      <Button variant="primary" size="lg" className="w-full" disabled={!done || deliver.pending} onClick={() => deliver.run({ contractId, unitIds: scanned, byHand, handedBy: handedBy || null, shippedBy: shippedBy || null, outsideIds: outsideTicked })}>
        {deliver.pending ? "بيتسلّم..." : partial ? `سلّم ${units.length} قطعة (تسليم جزئي بموافقة)` : "سلّم العقد كله"}
      </Button>
      {!done ? (
        <p className="text-[15px] text-ink-2">
          {labels ? "زرار التسليم بيشتغل لما تمسح كل القطع، بالكاميرا أو بزرار «اتمسح» جنب القطعة." : "علّم «اتسلّمت» قدام كل قطعة وهي خارجة، وزرار التسليم هيشتغل لما تعلّم الكل."}
          {outside.length ? " واللي خارج السيستم تعلّم عليه «اتسلّم» كمان." : ""}
        </p>
      ) : null}
    </div>
  );
}
