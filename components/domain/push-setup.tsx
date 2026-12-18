"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BellRing, Share, SquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { disablePushSubscriptionAction, savePushSubscriptionAction, sendTestPushAction } from "@/app/actions/push";
import { cn } from "@/lib/utils";

/**
 * DECISIONS 94: turn phone notifications on for the device in hand. Android / desktop: one button.
 * iPhone: Apple only allows it from the icon on the home screen, so until then it shows how.
 * "on" means this device's subscription is one of the current account's active ones.
 */
const NUDGE_KEY = "grand.push-nudge-dismissed-at";
const NUDGE_AGAIN_MS = 7 * 24 * 3600_000;

type State = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = isIOS() ? "آيفون" : /Android/.test(ua) ? "أندرويد" : /Mac/.test(ua) ? "ماك" : /Windows/.test(ua) ? "ويندوز" : "جهاز";
  const br = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  return br ? `${os} — ${br}` : os;
}

async function registration() {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  return reg;
}

export function PushSetup({ publicKey, myEndpoints, compact = false }: { publicKey: string | null; myEndpoints: string[]; compact?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const save = useAction(savePushSubscriptionAction, { success: "اتشغلت — هيوصلك إشعار تجربة دلوقتي", onSuccess: () => router.refresh() });
  const off = useAction(disablePushSubscriptionAction, { success: "اتوقفت على الجهاز ده", onSuccess: () => router.refresh() });
  const test = useAction(sendTestPushAction, { success: "إشعار التجربة في الطريق" });

  const check = useCallback(async () => {
    if (!supported()) return setState(isIOS() && !isStandalone() ? "ios-install" : "unsupported");
    if (Notification.permission === "denied") return setState("denied");
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    setState(sub && myEndpoints.includes(sub.endpoint) ? "on" : "off");
  }, [myEndpoints]);

  useEffect(() => {
    // Browser-only facts (push support, permission, this device's subscription), read after mount.
    const t = setTimeout(() => {
      void check();
      if (compact) setDismissed(Date.now() - Number(localStorage.getItem(NUDGE_KEY) ?? 0) < NUDGE_AGAIN_MS);
    }, 0);
    return () => clearTimeout(t);
  }, [check, compact]);

  async function enable() {
    if (!publicKey) return;
    setBusy(true);
    setProblem(null);
    try {
      const reg = await registration();
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return;
      }
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
      const j = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
      if (!j.keys?.p256dh || !j.keys.auth) throw new Error("no keys");
      const r = await save.run({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, deviceLabel: deviceLabel() });
      if (r) setState("on");
    } catch {
      setProblem("ما عرفناش نشغّلها على الجهاز ده — جرّب تاني، أو افتح السيستم من كروم.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await off.run({ endpoint: sub.endpoint });
        await sub.unsubscribe().catch(() => undefined);
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  if (!publicKey || state === "loading") return null;
  if (compact && (state !== "off" || dismissed || pathname === "/me/notifications")) return null;

  return (
    <section aria-labelledby="push-title" data-testid="push-setup" data-state={state} className={cn("rounded-[10px] border border-sand bg-surface p-4")}>
      <div className="flex items-start gap-3">
        <BellRing className="mt-1 size-6 shrink-0 text-ink-2" aria-hidden />
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id="push-title" className="text-lg font-bold">إشعارات على الموبايل</h2>
          {state === "on" ? (
            <>
              <p className="text-[15px] text-success">شغالة على الجهاز ده. أي إشعار في السيستم هيوصلك هنا حتى لو السيستم مقفول.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" disabled={test.pending} onClick={() => test.run({})}>{test.pending ? "بيبعت..." : "ابعت إشعار تجربة"}</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={disable}>وقّفها على الجهاز ده</Button>
              </div>
            </>
          ) : state === "off" ? (
            <>
              <p className="text-[15px] text-ink-2">خلّي إشعارات السيستم توصلك على الموبايل زي رسايل الواتساب، ببلاش. دوس الزرار ووافق لما الموبايل يسألك.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={busy || save.pending} onClick={enable}>{busy || save.pending ? "لحظة..." : "شغّل الإشعارات على الموبايل"}</Button>
                {compact ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      localStorage.setItem(NUDGE_KEY, String(Date.now()));
                      setDismissed(true);
                    }}
                  >
                    مش دلوقتي
                  </Button>
                ) : null}
              </div>
            </>
          ) : state === "ios-install" ? (
            <>
              <p className="text-[15px] text-ink-2">على الآيفون الإشعارات بتشتغل بس لما تفتح السيستم من أيقونته على الشاشة الرئيسية:</p>
              <ol className="list-decimal space-y-1 ps-5 text-[15px]">
                <li>
                  من Safari دوس زرار المشاركة <Share className="inline size-4 align-text-bottom" aria-label="مشاركة" />
                </li>
                <li>
                  اختار <b>Add to Home Screen</b> <SquarePlus className="inline size-4 align-text-bottom" aria-hidden /> (إضافة إلى الشاشة الرئيسية)
                </li>
                <li>افتح «جراند» من الأيقونة الجديدة، وادخل الصفحة دي تاني ودوس «شغّل الإشعارات».</li>
              </ol>
            </>
          ) : state === "denied" ? (
            <p className="text-[15px] text-danger">الإشعارات مقفولة للسيستم في إعدادات الموبايل أو المتصفح. افتح إعدادات الموقع وخلّي الإشعارات «مسموح»، وبعدين ارجع هنا.</p>
          ) : (
            <p className="text-[15px] text-ink-2">المتصفح ده مش بيدعم الإشعارات. افتح السيستم من كروم على أندرويد، أو من أيقونة الشاشة الرئيسية على الآيفون.</p>
          )}
          {problem || save.error || off.error || test.error ? <p role="alert" className="text-[15px] text-danger">{problem ?? save.error ?? off.error ?? test.error}</p> : null}
        </div>
      </div>
    </section>
  );
}
