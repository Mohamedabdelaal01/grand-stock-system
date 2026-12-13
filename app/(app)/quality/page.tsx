import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { listRejections, qualitySummary } from "@/domain/queries/quality";
import { REJECTION_REASON_AR, REJECTION_REASONS } from "@/domain/production/labels";
import type { RejectionReason } from "@/lib/generated/prisma/enums";
import { PageHeader, Section, EmptyState } from "@/components/domain/page";
import { RejectionList } from "@/components/domain/rejection-list";
import { ReturnCard } from "@/components/domain/return-card";
import { listReturns } from "@/domain/queries/returns";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "جودة المصنع" };

/** B3 drill-down: this month's rejections at receipt, filterable by reason or model. No customer data. */
export default async function QualityPage({ searchParams }: { searchParams: Promise<{ reason?: string; model?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "quality.view");
  const sp = await searchParams;
  const reason = REJECTION_REASONS.includes(sp.reason as RejectionReason) ? (sp.reason as RejectionReason) : undefined;
  const [summary, rows, defects] = await Promise.all([
    qualitySummary(actor),
    listRejections(actor, { reason, modelId: sp.model }),
    listReturns(actor, { reason: "MANUFACTURING_DEFECT", modelId: sp.model, month: true }),
  ]);
  const modelName = sp.model ? summary.byModel.find((m) => m.modelId === sp.model)?.model : null;
  const chip = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      className={cn("rounded-full border px-3 py-1.5 text-[15px]", active ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        title="جودة المصنع"
        subtitle={`القطع اللي اترفضت في الاستلام الشهر ده: ${formatNumber(summary.total)} — ${formatNumber(summary.reworked)} طلب رجع للتصنيع`}
      />
      <Section title="السبب">
        <div className="flex flex-wrap gap-2">
          {chip("/quality", "الكل", !reason && !sp.model)}
          {REJECTION_REASONS.map((r) => {
            const n = summary.byReason.find((x) => x.reason === r)?.qty ?? 0;
            return <span key={r}>{chip(`/quality?reason=${r}`, `${REJECTION_REASON_AR[r]} (${formatNumber(n)})`, reason === r)}</span>;
          })}
        </div>
      </Section>
      {summary.byModel.length ? (
        <Section title="الموديل">
          <div className="flex flex-wrap gap-2">
            {summary.byModel.map((m) => (
              <span key={m.modelId}>{chip(`/quality?model=${m.modelId}`, `${m.model} (${formatNumber(m.qty)})`, sp.model === m.modelId)}</span>
            ))}
          </div>
        </Section>
      ) : null}
      <Section title={reason ? REJECTION_REASON_AR[reason] : modelName ?? "كل المرفوض الشهر ده"}>
        {rows.length ? <RejectionList rows={rows} showRequest /> : <EmptyState title="مفيش قطع اترفضت الشهر ده" />}
      </Section>
      <Section title={`مرتجعات عيب تصنيع من العملاء (${defects.reduce((n, r) => n + r.items.filter((i) => i.reason === "MANUFACTURING_DEFECT").length, 0)})`}>
        {defects.length ? (
          <ul className="space-y-2">
            {defects.map((r) => (
              <li key={r.id}>
                <ReturnCard r={r} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="مفيش مرتجعات عيب تصنيع الشهر ده" />
        )}
      </Section>
    </>
  );
}
