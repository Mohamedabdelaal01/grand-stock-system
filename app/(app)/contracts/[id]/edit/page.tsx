import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan } from "@/lib/permissions";
import { getContract } from "@/domain/queries/contracts";
import { isDomainError } from "@/domain/core/errors";
import { catalogTree } from "@/domain/queries/catalog";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { PageHeader, Code } from "@/components/domain/page";
import { SEGMENT_AR } from "@/domain/queries/contracts";
import { isoOf } from "@/domain/contracts/dates";
import { editLockedMessage, manufacturingStarted } from "@/domain/contracts/edit-lock";
import { EditContractForm } from "./form";

export const metadata = { title: "تعديل العقد" };

/** Owner 2026-12-21 (DECISIONS 113): «عدّل العقد» — the contract branch's manager, while it is open. */
export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "contract.edit", "تعديل العقد لمدير الفرع بس");
  const { id } = await params;
  let c;
  try {
    c = await getContract(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  if (!actsAs(actor, "contract.edit", "BRANCH_MANAGER") || actor.locationId !== c.branchId) notFound();
  const [tree, settings, making] = await Promise.all([catalogTree({ standardOnly: true }), getSettings(prisma), manufacturingStarted(prisma, c.id)]);
  const pieces = c.pieces
    .filter((p) => p.qtyRequired - p.qtyDelivered > 0)
    .map((p) => ({
      requirementId: p.requirementId,
      pieceName: p.pieceName,
      modelName: p.modelName,
      finishName: p.finishName,
      variantId: p.variantId,
      owed: p.qtyRequired - p.qtyDelivered,
      delivered: p.qtyDelivered,
      status: p.segments.filter((s) => s.kind !== "delivered").map((s) => `${SEGMENT_AR[s.kind]} ${s.qty}`).join("، "),
    }));
  return (
    <>
      <PageHeader
        back={{ href: `/contracts/${c.id}`, label: "العقد" }}
        title={
          <>
            تعديل عقد <Code>{c.contractNumber}</Code>
          </>
        }
        subtitle={making ? "العقد دخل تصنيع: تقدر تصلّح بيانات العميل بس." : "صلّح بيانات العميل، شيل قطع، أو زوّد قطع. تغيير اللون: شيل القطعة باللون القديم وضيفها باللون الجديد."}
      />
      {c.status !== "OPEN" ? (
        <p className="rounded-[10px] border border-sand bg-surface px-3 py-3 text-ink-2">العقد ده مقفول — مينفعش يتعدّل.</p>
      ) : (
        <EditContractForm
          contractId={c.id}
          contractNumber={c.contractNumber}
          customerName={c.customerName}
          customerPhone={c.customerPhone ?? ""}
          promised={c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null}
          pieces={pieces}
          tree={tree}
          displayAllowed={settings.displayUnitsReservable}
          locked={making ? editLockedMessage(making) : null}
        />
      )}
    </>
  );
}
