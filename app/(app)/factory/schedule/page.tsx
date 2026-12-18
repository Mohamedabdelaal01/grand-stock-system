import { requireActor } from "@/lib/auth/session";
import { ForbiddenError } from "@/domain/core/errors";
import { prisma } from "@/lib/db";
import { EmptyState, PageHeader } from "@/components/domain/page";
import { DivisionFilter } from "@/components/domain/division-filter";
import { factoryView } from "@/domain/factory/scope";
import { divisionSchedule, type DivisionSchedule } from "@/domain/factory/capacity";
import { can, canSeeFactory } from "@/lib/permissions";
import { ScheduleView } from "./schedule-view";

export const metadata = { title: "جدول المصنع" };

/** Owner 2026-12-18: the division's daily capacity, the coming days and the queue in order. */
export default async function FactorySchedulePage({ searchParams }: { searchParams: Promise<{ div?: string }> }) {
  const actor = await requireActor();
  if (!canSeeFactory(actor)) throw new ForbiddenError();
  const v = await factoryView(actor, (await searchParams).div);
  const ids = v.divisionId
    ? [v.divisionId]
    : (await prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true } })).map((d) => d.id);
  const schedules = (await Promise.all(ids.map((id) => divisionSchedule(prisma, id)))).filter((s): s is DivisionSchedule => !!s);
  const canReorder = can(actor, "production.reorder");
  return (
    <>
      <PageHeader
        back={{ href: "/factory", label: "المطلوب" }}
        title={v.locked && v.divisionName ? `الجدول — ${v.divisionName}` : "جدول المصنع"}
        subtitle={canReorder ? "الطلبات بالدور: اللي بدأ، وبعده العاجل، وبعده بالترتيب. تقدر تقدّم طلب على طلب." : "الطلبات بالدور: اللي بدأ، وبعده العاجل، وبعده بالترتيب."}
      />
      {!v.locked ? <DivisionFilter base="/factory/schedule" current={v.code} divisions={v.options} /> : null}
      {schedules.length === 0 ? (
        <EmptyState
          title="القسم ده مالوش حد يومي"
          hint="الأدمن يقدر يكتب عدد الأطقم اللي القسم بيخلّصها في اليوم من الإدارة ← الإعدادات، وساعتها الجدول يظهر هنا."
        />
      ) : (
        schedules.map((s) => <ScheduleView key={s.division.id} s={s} canReorder={canReorder} />)
      )}
    </>
  );
}
