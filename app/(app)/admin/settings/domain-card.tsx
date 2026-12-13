"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { runDomainCheckAction } from "@/app/actions/admin";
import type { DomainStatus } from "@/domain/site/status";
import { cn } from "@/lib/utils";

/** Phase A: the "الدومين" card on the admin settings page. */
export function DomainCard({ s, canRun, lastAt }: { s: DomainStatus; canRun: boolean; lastAt: string | null }) {
  const router = useRouter();
  const a = useAction(runDomainCheckAction, {
    success: (r) => (r.ok ? "الدومين شغال تمام" : "الفحص لقى مشكلة — شوف التفاصيل"),
    onSuccess: () => router.refresh(),
    onError: () => router.refresh(),
  });
  const ok = s.problems.length === 0 && (s.last?.ok ?? false);
  return (
    <section aria-labelledby="domain-title" className={cn("mb-6 rounded-[10px] border bg-surface p-4", s.problems.length ? "border-danger" : "border-sand")}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="domain-title" className="text-lg font-bold">الدومين</h2>
        <span className={cn("rounded-full px-3 py-0.5 text-[14px] font-bold", ok ? "bg-success-tint text-success" : "bg-held-tint text-held")}>{ok ? "شغال" : "لسه مش جاهز"}</span>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-[15px] sm:grid-cols-2">
        <div><dt className="text-ink-2">الدومين المتظبط</dt><dd className="font-medium"><bdi dir="ltr">{s.domain}</bdi></dd></div>
        <div><dt className="text-ink-2">APP_URL</dt><dd className="font-medium break-all"><bdi dir="ltr">{s.appUrl || "-"}</bdi></dd></div>
        <div><dt className="text-ink-2">آخر فحص</dt><dd className="font-medium">{s.last ? `${s.last.ok ? "نجح" : "فشل"} — ${lastAt}` : "ولا مرة"}</dd></div>
        <div><dt className="text-ink-2">تحويل عنوان Railway للدومين</dt><dd className="font-medium">{s.redirectEnabled ? "شغال" : "مقفول"}</dd></div>
      </dl>
      {s.last ? (
        <ul className="mt-3 space-y-1 text-[15px]" aria-label="نتيجة آخر فحص">
          {s.last.steps.map((st) => (
            <li key={st.step} className={st.ok ? "text-success" : "text-danger"}>{st.ok ? "✔" : "✘"} {st.ar}</li>
          ))}
        </ul>
      ) : null}
      {s.problems.length ? (
        <ul className="mt-3 list-disc space-y-1 ps-5 text-[15px] text-danger">{s.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      ) : null}
      {canRun ? (
        <div className="mt-3">
          <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => a.run({})}>{a.pending ? "بيفحص..." : "افحص دلوقتي"}</Button>
          {a.error ? <p role="alert" className="mt-2 text-[15px] text-danger">{a.error}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
