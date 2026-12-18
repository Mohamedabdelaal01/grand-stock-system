import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { catalogTree } from "@/domain/queries/catalog";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/domain/page";
import { ContractWizard } from "./wizard";
import { cairoToday } from "@/domain/contracts/dates";
import { factoryEarliest } from "@/domain/factory/capacity";
import { divisionShortName } from "@/domain/factory/divisions";

export const metadata = { title: "عقد جديد" };

export default async function NewContractPage() {
  const actor = await requireActor();
  assertCan(actor, "contract.create", "تسجيل العقود للسيلز ومدير الفرع");
  const isManager = actsAs(actor, "reservation.decide", "BRANCH_MANAGER");
  const [tree, settings, divisions] = await Promise.all([
    catalogTree(),
    getSettings(prisma),
    prisma.factoryDivision.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true } }),
  ]);
  // Owner 2026-12-18: the earliest delivery of one new set from each division with a daily limit.
  const hints = (await factoryEarliest(prisma, divisions.map((d) => ({ divisionId: d.id, sets: 1 })))).map((f) => ({ division: divisionShortName(f.code), deliveryDay: f.deliveryDay }));
  return (
    <>
      <PageHeader
        title="عقد جديد"
        subtitle={isManager ? "اللي موجود هيتسكّن على العقد على طول" : "اللي موجود هيتمسك لحد موافقة مدير الفرع"}
      />
      <ContractWizard tree={tree} displayAllowed={settings.displayUnitsReservable} isManager={isManager} holdHours={settings.approvalHoldHours} promisedRequired={settings.promisedDateRequired} today={cairoToday()} factoryHints={hints} />
    </>
  );
}
