"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { editTransferAction, receiveTransferScanAction } from "@/app/actions/ops";

export function DraftScanner({ transferId }: { transferId: string }) {
  const router = useRouter();
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await editTransferAction({ requestId: crypto.randomUUID(), transferId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      router.refresh();
      return { ok: true, message: `اتضافت ${r.data.serial}` };
    },
    [transferId, router],
  );
  return <Scanner onScan={onScan} />;
}

export function ReceiveScanner({ transferId }: { transferId: string }) {
  const router = useRouter();
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await receiveTransferScanAction({ requestId: crypto.randomUUID(), transferId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      router.refresh();
      if (r.data.already) return { ok: true, message: `${r.data.serial} اتستلمت قبل كده`, detail: `${r.data.received} من ${r.data.total}` };
      return { ok: true, message: r.data.finished ? `اتستلمت ${r.data.serial} — التحويل كله وصل` : `اتستلمت ${r.data.serial}`, detail: `${r.data.received} من ${r.data.total}` };
    },
    [transferId, router],
  );
  return <Scanner onScan={onScan} />;
}

/** DECISIONS 105 (no labels): the receiver ticks a piece that arrived instead of scanning it. */
export function ReceiveOne({ transferId, serial }: { transferId: string; serial: string }) {
  const router = useRouter();
  const a = useAction(receiveTransferScanAction, { success: (r) => (r.finished ? "التحويل كله وصل" : `اتستلمت — ${r.received} من ${r.total}`), onSuccess: () => router.refresh() });
  return (
    <Button variant="secondary" size="sm" disabled={a.pending} onClick={() => a.run({ transferId, scan: serial })} data-testid="receive-one">
      وصلت
    </Button>
  );
}

export function RemoveItem({ transferId, unitId }: { transferId: string; unitId: string }) {
  const a = useAction(editTransferAction, { success: "اتشالت من التحويل" });
  return (
    <Button variant="ghost" size="sm" aria-label="شيل القطعة من التحويل" disabled={a.pending} onClick={() => a.run({ transferId, removeUnitId: unitId })}>
      <X className="size-4" aria-hidden /> شيل
    </Button>
  );
}
