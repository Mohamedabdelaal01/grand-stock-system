import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { catalogTree } from "@/domain/queries/catalog";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/domain/page";
import { ContractWizard } from "./wizard";

export const metadata = { title: "عقد جديد" };

export default async function NewContractPage() {
  const actor = await requireActor();
  assertCan(actor, "contract.create", "تسجيل العقود للسيلز ومدير الفرع");
  const isManager = actsAs(actor, "reservation.decide", "BRANCH_MANAGER");
  const [tree, settings, showrooms] = await Promise.all([
    catalogTree({ standardOnly: true }),
    getSettings(prisma),
    prisma.location.findMany({ where: { type: "BRANCH", isActive: true }, orderBy: { sort: "asc" }, select: { id: true, nameAr: true } }),
  ]);
  return (
    <>
      <PageHeader
        title="عقد جديد"
        subtitle={isManager ? "اللي موجود هيتسكّن على العقد على طول" : "اللي موجود هيتمسك لحد موافقة مدير الفرع"}
      />
      <ContractWizard tree={tree} displayAllowed={settings.displayUnitsReservable} isManager={isManager} holdHours={settings.approvalHoldHours} promisedRequired={settings.promisedDateRequired}
        showrooms={showrooms.map((s) => ({ id: s.id, name: s.nameAr }))}
        ownBranchId={actor.locationId ?? null}
        remakeDays={Number(settings.displayRemakeDays) || 0}
      />
    </>
  );
}
