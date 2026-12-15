import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { formatNumber } from "@/lib/format";
import { LocationDialog } from "./dialog";
import { GONE_STATUSES } from "@/domain/stock/state";

export const metadata = { title: "الفروع والمخازن" };

const TYPE_AR = { WAREHOUSE: "مخازن", BRANCH: "فروع", FACTORY: "مصنع" } as const;

export default async function LocationsPage() {
  const actor = await requireActor();
  assertCan(actor, "admin.view");
  const edit = can(actor, "admin.locations");
  const [locations, counts, users] = await Promise.all([
    prisma.location.findMany({ where: { type: { not: "TRANSIT" } }, orderBy: [{ sort: "asc" }, { nameAr: "asc" }] }),
    prisma.stockUnit.groupBy({ by: ["locationId"], where: { status: { notIn: [...GONE_STATUSES] } }, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["locationId"], where: { isActive: true }, _count: { _all: true } }),
  ]);
  return (
    <>
      <PageHeader title="الفروع والمخازن" action={edit ? <LocationDialog /> : undefined} />
      {(["BRANCH", "WAREHOUSE", "FACTORY"] as const).map((t) => {
        const list = locations.filter((l) => l.type === t);
        if (!list.length) return null;
        return (
          <Section key={t} title={TYPE_AR[t]}>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-4 py-3">
                  <div>
                    <p className="font-bold">{l.nameAr} <Code className="text-ink-2">{l.code}</Code> {!l.isActive ? <ToneBadge tone="done">موقوف</ToneBadge> : null}</p>
                    <p className="text-[15px] text-ink-2">
                      {formatNumber(counts.find((c) => c.locationId === l.id)?._count._all ?? 0)} قطعة — {formatNumber(users.find((u) => u.locationId === l.id)?._count._all ?? 0)} مستخدم
                    </p>
                  </div>
                  {edit ? <LocationDialog location={{ id: l.id, code: l.code, nameAr: l.nameAr, type: l.type as "BRANCH", isActive: l.isActive, sort: l.sort }} /> : null}
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
    </>
  );
}
