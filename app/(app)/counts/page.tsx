import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { listCounts } from "@/domain/queries/ops";
import { ForbiddenError } from "@/domain/core/errors";
import { EmptyState, PageHeader, Section, Code } from "@/components/domain/page";
import { CountBadge } from "@/components/domain/status-badge";
import { formatDate, formatNumber } from "@/lib/format";
import { NewCountForm } from "./new-count";

export const metadata = { title: "الجرد" };

export default async function CountsPage() {
  const actor = await requireActor();
  if (!can(actor, "count.scan") && !can(actor, "count.approve")) throw new ForbiddenError();
  const rows = await listCounts(actor);
  const manage = can(actor, "count.manage");
  const [locations, categories, counters] = manage
    ? await Promise.all([
        // Owner 2026-12-19: the warehouse only; showrooms are all display and aren't counted here.
        prisma.location.findMany({ where: { isActive: true, type: "WAREHOUSE" }, orderBy: { sort: "asc" }, select: { id: true, nameAr: true } }),
        prisma.category.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true, nameAr: true } }),
        prisma.user.findMany({ where: { isActive: true, role: { in: ["COUNTER", "WAREHOUSE_MANAGER"] } }, orderBy: { nameAr: "asc" }, select: { id: true, nameAr: true, role: true } }),
      ])
    : [[], [], []];
  const title = actor.role === "COUNTER" ? "جلساتي" : actor.role === "CEO" ? "اعتماد الجرد" : "الجرد";
  return (
    <>
      <PageHeader title={title} />
      {manage ? (
        <Section title="جلسة جرد جديدة">
          <NewCountForm locations={locations} categories={categories} counters={counters} />
        </Section>
      ) : null}
      <Section title="الجلسات">
        {rows.length === 0 ? (
          <EmptyState title={actor.role === "COUNTER" ? "مفيش جلسات متعيّنة ليك دلوقتي" : "مفيش جلسات"} />
        ) : (
          <ul className="space-y-2">
            {rows.map((s) => (
              <li key={s.id}>
                <Link href={`/counts/${s.id}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold"><Code>{s.code}</Code> — {s.location.nameAr}</span>
                    <CountBadge status={s.status} />
                  </div>
                  <p className="text-[15px] text-ink-2">
                    {s.scope === "FULL" ? "جرد كامل" : "جرد قسم"} — {s.mode === "QUANTITY" ? `${formatNumber(s.quantities.reduce((n, q) => n + q.quantity, 0))} قطعة اتعدّت` : `${formatNumber(s._count.entries)} مسحة`}
                    {s.status === "SUBMITTED" ? ` — ${formatNumber(s._count.variances)} فرق` : ""} — {formatDate(s.createdAt)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
