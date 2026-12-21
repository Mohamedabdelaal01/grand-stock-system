import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { listMaintenance, MAINTENANCE_VIEWS, type MaintenanceView } from "@/domain/maintenance/queries";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { MaintenanceCard } from "@/components/domain/maintenance-card";
import { cn } from "@/lib/utils";

export const metadata = { title: "الصيانة" };

const TABS: { view: MaintenanceView; label: string }[] = [
  { view: "open", label: "مستني ميعاد" },
  { view: "scheduled", label: "اتحدد ميعاد" },
  { view: "done", label: "خلصت" },
  { view: "all", label: "الكل" },
];

/** Owner 2026-12-21 (DECISIONS 114): maintenance requests at customers' homes, by state. */
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "maintenance.view");
  const sp = await searchParams;
  const view = (MAINTENANCE_VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as MaintenanceView) : "open";
  const { rows, counts } = await listMaintenance(actor, view);
  return (
    <>
      <PageHeader title="الصيانة" subtitle="مشاكل عند العملاء بعد التسليم. طلب جديد بيتعمل من صفحة العقد." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="حالة الصيانة">
        {TABS.map((t) => (
          <Link
            key={t.view}
            href={`/maintenance?view=${t.view}`}
            aria-current={view === t.view ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1.5 text-[15px]", view === t.view ? "border-ink bg-ink text-cream" : "border-sand bg-surface")}
          >
            {t.label} <span className="num">{counts[t.view]}</span>
          </Link>
        ))}
      </nav>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((m) => (
            <li key={m.id}>
              <MaintenanceCard m={m} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={view === "open" ? "مفيش طلبات صيانة مستنية" : "مفيش طلبات هنا"} />
      )}
    </>
  );
}
