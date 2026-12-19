import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { binsOverview, binUnits } from "@/domain/queries/places";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BinList } from "./bin-list";

export const metadata = { title: "أماكن التسكين" };

/** URL value for the pieces that have no bay yet. */
const NONE = "__none";

/**
 * DECISIONS 106: the old sheet's "توزيع وإشغال الباكيات". A chip per bay with its count; the
 * picked bay lists its pieces, and the warehouse manager can move several at once to another bay.
 */
export default async function BinsPage({ searchParams }: { searchParams: Promise<{ bin?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "units.view");
  const o = await binsOverview();
  const sp = await searchParams;
  const pick: string | null =
    sp.bin === NONE ? null : sp.bin && o.bins.some((b) => b.name === sp.bin) ? sp.bin : o.none > 0 ? null : (o.bins.find((b) => b.count > 0)?.name ?? null);
  const units = await binUnits(pick);
  const chips = [{ name: null as string | null, count: o.none }, ...o.bins.map((b) => ({ name: b.name as string | null, count: b.count }))];
  return (
    <>
      <PageHeader
        back={{ href: "/warehouse", label: "المخزن" }}
        title="أماكن التسكين"
        subtitle={`${formatNumber(o.total)} قطعة في المخزن. اختار مكان تشوف القطع اللي فيه.`}
      />
      {o.list.length === 0 ? (
        <EmptyState title="مفيش أماكن تسكين متسجلة" hint="الأدمن يضيفها من الإعدادات (ب1، ب2، ح1…)." />
      ) : (
        <nav aria-label="مكان التسكين" className="mb-4 flex flex-wrap gap-2" data-testid="bin-chips">
          {chips.map((c) => (
            <Link
              key={c.name ?? NONE}
              href={`/warehouse/bins?bin=${encodeURIComponent(c.name ?? NONE)}`}
              aria-current={pick === c.name ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[15px]",
                pick === c.name ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
              )}
            >
              {c.name ?? "من غير مكان"} <span className="num">{formatNumber(c.count)}</span>
            </Link>
          ))}
        </nav>
      )}
      {units.length ? (
        <BinList key={pick ?? NONE} bin={pick} units={units} bins={o.list} canMove={can(actor, "units.bin")} />
      ) : (
        <EmptyState title={pick ? `مفيش قطع في ${pick}` : "كل القطع ليها مكان"} hint={pick ? undefined : "أي قطعة جديدة من غير مكان هتظهر هنا."} />
      )}
    </>
  );
}
