"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { useAction } from "@/hooks/use-action";
import { resolveIntegrityAction, runBackupNowAction } from "@/app/actions/admin";

export function BackupNow() {
  const [started, setStarted] = useState(false);
  const a = useAction(runBackupNowAction, { success: "النسخة بدأت — هتظهر في القايمة لما تخلص", onSuccess: () => setStarted(true) });
  return (
    <Button variant="primary" disabled={a.pending || started} onClick={() => a.run({})}>
      {a.pending ? "لحظة..." : started ? "شغالة..." : "خد نسخة احتياطية دلوقتي"}
    </Button>
  );
}

export function ResolveAlert({ alertId }: { alertId: string }) {
  return (
    <ConfirmAction
      label="اتعالج — اقفله"
      size="sm"
      className="mt-2"
      title="تقفل التنبيه ده؟"
      description="اكتب اللي لقيته واللي عملته."
      confirmLabel="اقفل التنبيه"
      reason="required"
      action={(i: { requestId: string; reason?: string }) => resolveIntegrityAction({ requestId: i.requestId, alertId, note: i.reason ?? "" })}
      payload={{}}
      success="اتقفل التنبيه"
    />
  );
}
