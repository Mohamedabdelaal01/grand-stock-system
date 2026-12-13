"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { deliverScanAction } from "@/app/actions/contracts";

export function DeliverScanner({ contractId }: { contractId: string }) {
  const router = useRouter();
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await deliverScanAction({ requestId: crypto.randomUUID(), contractId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      router.refresh();
      return {
        ok: true,
        message: r.data.contractDelivered ? `اتسلّم ${r.data.serial} — العقد اتسلّم بالكامل` : `اتسلّم ${r.data.serial}`,
        detail: `${r.data.piece} — ${r.data.delivered} من ${r.data.required}`,
      };
    },
    [contractId, router],
  );
  return <Scanner onScan={onScan} autoStart={false} />;
}
