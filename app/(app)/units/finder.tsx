"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { lookupUnitAction } from "@/app/actions/ops";

export function UnitFinder() {
  const router = useRouter();
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await lookupUnitAction({ requestId: crypto.randomUUID(), scan });
      if (!r.ok) return { ok: false, message: r.error };
      router.push(`/units/${r.data.id}`);
      return { ok: true, message: "لقيتها — بتفتح..." };
    },
    [router],
  );
  return <Scanner onScan={onScan} history={1} />;
}
