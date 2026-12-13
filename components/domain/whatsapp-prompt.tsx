"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { dismissWhatsappPromptAction, setWhatsappOptInAction } from "@/app/actions/notifications";

/** Follow-up 02, Section 8: asked once, on first login. Only the person can switch it on. */
export function WhatsappPrompt({ phone, enabled }: { phone: string; enabled: boolean }) {
  const router = useRouter();
  const [hidden, setHidden] = useState(false);
  const yes = useAction(setWhatsappOptInAction, {
    success: (r) => (r.testQueued ? "اتشغلت — هتوصلك رسالة تجربة على واتساب" : enabled ? "اتشغلت" : "اتسجل — الإشعارات هتوصلك أول ما واتساب يشتغل"),
    onSuccess: () => {
      setHidden(true);
      router.refresh();
    },
  });
  const no = useAction(dismissWhatsappPromptAction, {
    onSuccess: () => {
      setHidden(true);
      router.refresh();
    },
  });
  if (hidden) return null;
  return (
    <section aria-labelledby="wa-prompt" className="mb-4 rounded-[10px] border border-sand bg-surface p-4">
      <h2 id="wa-prompt" className="text-lg font-bold">تستلم إشعارات السيستم على واتساب؟</h2>
      <p className="mt-1 text-[15px] text-ink-2">
        هتوصلك نفس إشعارات السيستم على رقم <bdi dir="ltr" className="num">{phone}</bdi>، وتقدر توقفها في أي وقت من إعدادات الإشعارات أو بكلمة «وقف».
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" disabled={yes.pending || no.pending} onClick={() => yes.run({ optIn: true })}>{yes.pending ? "بيشغّل..." : "أيوه، شغّلها"}</Button>
        <Button variant="ghost" disabled={yes.pending || no.pending} onClick={() => no.run({})}>لا</Button>
      </div>
      {yes.error || no.error ? <p role="alert" className="mt-2 text-[15px] text-danger">{yes.error ?? no.error}</p> : null}
    </section>
  );
}
