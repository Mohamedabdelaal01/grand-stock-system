"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { resendDeliveryAction, syncTemplatesAction } from "@/app/actions/notifications";

export function ResendButton({ id }: { id: string }) {
  const router = useRouter();
  const a = useAction(resendDeliveryAction, { success: "اترجعت للطابور", onSuccess: () => router.refresh() });
  return (
    <>
      <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => a.run({ deliveryId: id })}>{a.pending ? "..." : "إعادة إرسال"}</Button>
      {a.error ? <span role="alert" className="block text-[13px] text-danger">{a.error}</span> : null}
    </>
  );
}

export function SyncTemplatesButton() {
  const router = useRouter();
  const [reasons, setReasons] = useState<string[]>([]);
  const a = useAction(syncTemplatesAction, {
    success: (r) => (r.ok ? `اتزامن — ${r.report.created.length} قالب جديد${r.report.errors.length ? `، ${r.report.errors.length} فيهم مشكلة` : ""}` : "المزامنة اترفضت — شوف السبب"),
    onSuccess: (r) => {
      setReasons(r.ok ? [] : r.reasons);
      router.refresh();
    },
  });
  return (
    <div className="text-end">
      <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => a.run({})}>{a.pending ? "بيزامن..." : "زامن القوالب"}</Button>
      {reasons.length ? <ul role="alert" className="mt-2 space-y-1 text-start text-[14px] text-danger">{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
      {a.error ? <p role="alert" className="mt-2 text-[14px] text-danger">{a.error}</p> : null}
    </div>
  );
}
