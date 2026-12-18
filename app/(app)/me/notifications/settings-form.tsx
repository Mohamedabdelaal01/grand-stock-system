"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { sendTestMessageAction, setCeoModeAction, setEventPrefAction, setWhatsappOptInAction } from "@/app/actions/notifications";
import type { myNotificationSettings } from "@/domain/queries/whatsapp";
import { cn } from "@/lib/utils";

type S = Awaited<ReturnType<typeof myNotificationSettings>>;

function Toggle({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50", checked ? "border-success bg-success" : "border-ink-3 bg-band")}
    >
      <span className={cn("absolute top-0.5 size-5 rounded-full bg-surface shadow transition-all", checked ? "start-6" : "start-0.5")} />
    </button>
  );
}

/**
 * DECISIONS 94: the per-event switches apply to the phone notifications and to WhatsApp. The
 * WhatsApp card only shows once WhatsApp is turned on in the system.
 */
export function NotificationSettings({ s, isCeo, hasPush = false }: { s: S; isCeo: boolean; hasPush?: boolean }) {
  const router = useRouter();
  const [phone, setPhone] = useState(s.whatsappPhone ?? "");
  const [prefs, setPrefs] = useState(() => Object.fromEntries(s.events.map((e) => [e.key, e.on])) as Record<string, boolean>);
  const refresh = () => router.refresh();
  const opt = useAction(setWhatsappOptInAction, { success: (r) => (r.optIn ? (r.testQueued ? "اتشغلت — هتوصلك رسالة تجربة" : "اتحفظ") : "اتوقفت إشعارات واتساب"), onSuccess: refresh });
  const pref = useAction(setEventPrefAction, { onSuccess: refresh, onError: refresh });
  const mode = useAction(setCeoModeAction, { success: "اتحفظ", onSuccess: refresh });
  const test = useAction(sendTestMessageAction, { success: "رسالة التجربة في الطريق" });

  const groups = [...new Set(s.events.map((e) => e.group))];
  return (
    <div className="space-y-6">
      {s.enabled ? (
      <section aria-labelledby="wa-main" className="rounded-[10px] border border-sand bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="wa-main" className="text-lg font-bold">إشعارات واتساب</h2>
            <p className="text-[15px] text-ink-2">
              {!s.allowed ? "الإدارة لسه مشغّلتهاش لحسابك" : s.optIn ? "شغالة — تقدر توقفها في أي وقت" : "انت موقّفها — تقدر ترجّعها"}
              {s.enabled ? "" : " — واتساب لسه مش شغال في السيستم"}
            </p>
          </div>
          <Toggle label="إشعارات واتساب" checked={s.optIn} disabled={opt.pending || !s.allowed} onChange={(v) => opt.run({ optIn: v })} />
        </div>
        <form
          className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            opt.run({ optIn: s.optIn, whatsappPhone: phone.trim() });
          }}
        >
          <label className="grid gap-1 text-[15px]">
            <span className="text-ink-2">رقم الواتساب (لو مختلف عن رقمك <bdi dir="ltr" className="num">{s.phone}</bdi>)</span>
            <Input dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={!!opt.fieldErrors.whatsappPhone} />
          </label>
          <Button type="submit" size="sm" disabled={opt.pending}>احفظ الرقم</Button>
        </form>
        {!s.phoneValid ? <p className="mt-2 text-[15px] text-danger">الرقم ده مش رقم موبايل مصري صحيح، والرسايل مش هتتبعت عليه.</p> : null}
        {opt.error ? <p role="alert" className="mt-2 text-[15px] text-danger">{opt.fieldErrors.whatsappPhone ?? opt.error}</p> : null}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={!s.optIn || !s.enabled || test.pending} onClick={() => test.run({})}>{test.pending ? "بيبعت..." : "ابعت رسالة تجربة"}</Button>
          <p className="text-[14px] text-ink-2">الرسايل العادية بتستنى لحد آخر ساعات الهدوء ({s.quietHours} بتوقيت القاهرة)، والعاجلة بتوصل على طول.</p>
        </div>
        {test.error ? <p role="alert" className="mt-2 text-[15px] text-danger">{test.error}</p> : null}
      </section>
      ) : null}

      {isCeo && s.enabled ? (
        <section aria-labelledby="wa-ceo" className="rounded-[10px] border border-sand bg-surface p-4">
          <h2 id="wa-ceo" className="text-lg font-bold">اللي يوصلك كمدير تنفيذي</h2>
          <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="وضع إشعارات المدير التنفيذي">
            {(["SUMMARY", "EVERYTHING"] as const).map((m) => (
              <Button key={m} size="sm" role="radio" aria-checked={s.ceoMode === m} variant={s.ceoMode === m ? "primary" : "secondary"} disabled={mode.pending} onClick={() => mode.run({ mode: m })}>
                {m === "SUMMARY" ? `الملخص اليومي بس (${s.summaryTime})` : "كل حاجة"}
              </Button>
            ))}
          </div>
          {mode.error ? <p role="alert" className="mt-2 text-[15px] text-danger">{mode.error}</p> : null}
        </section>
      ) : null}

      <p className="text-[15px] text-ink-2">
        {s.optIn || hasPush ? "اختار إيه اللي يوصلك على الموبايل:" : "المفاتيح دي بتشتغل بعد ما تشغّل الإشعارات على الموبايل."}
      </p>
      {groups.map((g) => (
        <section key={g} aria-label={g} className="rounded-[10px] border border-sand bg-surface">
          <h2 className="border-b border-sand px-4 py-3 font-bold">{g}</h2>
          <ul>
            {s.events
              .filter((e) => e.group === g)
              .map((e) => (
                <li key={e.key} className="flex min-h-14 items-center justify-between gap-3 border-b border-sand px-4 py-2 last:border-b-0">
                  <span>
                    {e.labelAr}
                    {e.ceoCopyOnly ? <span className="block text-[14px] text-ink-2">نسخة لما تختار «كل حاجة»</span> : null}
                  </span>
                  <Toggle
                    label={e.labelAr}
                    checked={prefs[e.key] ?? false}
                    disabled={!(s.optIn || hasPush) || pref.pending}
                    onChange={(v) => {
                      setPrefs((p) => ({ ...p, [e.key]: v }));
                      pref.run({ event: e.key, on: v });
                    }}
                  />
                </li>
              ))}
          </ul>
        </section>
      ))}
      {pref.error ? <p role="alert" className="text-[15px] text-danger">{pref.error}</p> : null}
    </div>
  );
}
