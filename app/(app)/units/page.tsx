import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { searchUnits, pieceName } from "@/domain/queries/units";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { UnitStatusBadge } from "@/components/domain/status-badge";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { STATUS_AR } from "@/domain/stock/state";
import { UnitFinder } from "./finder";

export const metadata = { title: "الوحدات" };

export default async function UnitsPage({ searchParams }: { searchParams: Promise<{ q?: string; loc?: string; status?: string; aged?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "units.view");
  const sp = await searchParams;
  const locations = await prisma.location.findMany({ where: { isActive: true, type: { in: ["WAREHOUSE", "BRANCH", "TRANSIT"] } }, orderBy: [{ type: "desc" }, { sort: "asc" }] });
  const aged = sp.aged === "1";
  const searching = !!(sp.q || sp.loc || sp.status || aged);
  const units = searching ? await searchUnits(sp.q ?? "", { locationId: sp.loc || undefined, status: sp.status || undefined, agedDays: aged ? 90 : undefined, take: 100 }) : [];
  return (
    <>
      <PageHeader title="الوحدات" subtitle={aged ? "قطع متاحة في المخزن من أكتر من 90 يوم" : "امسح ملصق قطعة أو دوّر بالسيريال أو الموديل"} />
      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div>
          <UnitFinder />
        </div>
        <div>
          <LiveSearchForm className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
            <label htmlFor="uq" className="sr-only">بحث</label>
            <Input id="uq" name="q" defaultValue={sp.q ?? ""} placeholder="سيريال أو موديل" />
            <label htmlFor="uloc" className="sr-only">المكان</label>
            <Select id="uloc" name="loc" defaultValue={sp.loc ?? ""}>
              <option value="">كل الأماكن</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
            </Select>
            <label htmlFor="ust" className="sr-only">الحالة</label>
            <Select id="ust" name="status" defaultValue={sp.status ?? ""}>
              <option value="">كل الحالات</option>
              {Object.entries(STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            {aged ? <input type="hidden" name="aged" value="1" /> : null}
            <Button type="submit">دوّر</Button>
          </LiveSearchForm>
          {!searching ? (
            <EmptyState title="دوّر على قطعة" hint="اكتب السيريال (مثلاً 1234) أو اسم الموديل، أو اختار مكان وحالة." />
          ) : units.length === 0 ? (
            <EmptyState title="مفيش قطع بالبحث ده" />
          ) : (
            <ul className="space-y-1">
              {units.map((u) => (
                <li key={u.id}>
                  <Link href={`/units/${u.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2 hover:border-ink-2">
                    <span><Code>{u.serial}</Code> {pieceName(u)}</span>
                    <span className="flex items-center gap-2 text-[15px] text-ink-2">{u.location.nameAr} <UnitStatusBadge status={u.status} commitment={u.commitment} /></span>
                  </Link>
                </li>
              ))}
              {units.length === 100 ? <li className="pt-2 text-[15px] text-ink-2">بيظهر أول 100 بس — ضيّق البحث.</li> : null}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
