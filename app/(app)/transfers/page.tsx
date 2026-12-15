import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { listTransfers } from "@/domain/queries/ops";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { TransferBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { REASON_AR } from "./reasons";

export const metadata = { title: "التحويلات" };

const TABS = [
  { v: "", label: "الكل" },
  { v: "DRAFT", label: "مستني موافقة أو لسه ما اتبعتش" },
  { v: "DISPATCHED", label: "في الطريق" },
  { v: "RECEIVED", label: "اتستلم" },
];

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "transfer.view");
  const { status } = await searchParams;
  const rows = await listTransfers(actor, { status: status || undefined });
  return (
    <>
      <PageHeader title="التحويلات" action={can(actor, "transfer.manage") ? <Button asChild variant="primary"><Link href="/transfers/new">نقل جديد</Link></Button> : undefined} />
      <nav aria-label="فلترة" className="mb-4 flex gap-2 overflow-x-auto">
        {TABS.map((t) => (
          <Link key={t.v} href={t.v ? `/transfers?status=${t.v}` : "/transfers"} aria-current={(status ?? "") === t.v ? "page" : undefined}
            className={cn("shrink-0 rounded-full border px-4 py-2 text-[15px]", (status ?? "") === t.v ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}>
            {t.label}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState title="مفيش تحويلات هنا" />
      ) : (
        <ul className="space-y-2">
          {rows.map((t) => (
            <li key={t.id}>
              <Link href={`/transfers/${t.id}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold"><Code>{t.code}</Code> {t.fromLocation.nameAr} ← {t.toLocation.nameAr}</span>
                  <TransferBadge status={t.status} t={t} />
                </div>
                <p className="text-[15px] text-ink-2">
                  {REASON_AR[t.reason]} — {formatNumber(t._count.items)} قطعة — {formatDate(t.createdAt)}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
