"use client";

import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { moveInQueueAction } from "@/app/actions/production";

/** "قدّم" one place / "للأول" — only rendered for waiting requests that have someone before them. */
export function QueueMove({ id, code, canTop }: { id: string; code: string; canTop: boolean }) {
  const a = useAction(moveInQueueAction, { success: (o) => `${code} بقى رقم ${o.place} في الدور` });
  return (
    <div className="flex gap-1.5">
      <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => void a.run({ productionRequestId: id, to: "UP" })} aria-label={`قدّم ${code} خطوة`}>
        قدّم
      </Button>
      {canTop ? (
        <Button size="sm" variant="ghost" disabled={a.pending} onClick={() => void a.run({ productionRequestId: id, to: "TOP" })} aria-label={`خلّي ${code} الأول`}>
          للأول
        </Button>
      ) : null}
    </div>
  );
}
