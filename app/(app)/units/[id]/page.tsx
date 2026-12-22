import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan, can, roleFor } from "@/lib/permissions";
import { getUnit, movementLabel, pieceName } from "@/domain/queries/units";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { UnitStatusBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { UnitConditionActions, UnitVoidAction } from "./condition";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { contractState } from "@/domain/contracts/readiness";
import { TRAIL_LABEL, unitContract } from "@/domain/queries/unit-trail";
import { photosOf, PHOTO_MAX_PER_ITEM } from "@/domain/production/attachments";
import { UnitPhotos } from "./photos";
import { UnitBin, UnitParts } from "./places";
import { unitParts } from "@/domain/queries/places";
import { getSettings } from "@/domain/core/settings";

export const metadata = { title: "قطعة" };

export default async function UnitPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const labels = await labelsEnabled(prisma);
  assertCan(actor, "units.view");
  const { id } = await params;
  let u;
  try {
    u = await getUnit(id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  // The contract the unit is on now, or the last one (delivered, returned or let go).
  const link = await unitContract(u.id);
  const contractAs = roleFor(actor, "contract.view");
  const showContract = !!link && !!contractAs && (contractAs !== "BRANCH_MANAGER" || link.branchId === actor.locationId);
  // D2: a reserved unit of an incomplete contract waits for the rest of the contract.
  const waiting =
    showContract && link.state === "ACTIVE" && link.reservationStatus === "APPROVED" && link.contractStatus === "OPEN"
      ? await contractState(prisma, link.contractId)
      : null;
  const photoIds = (await photosOf(prisma, "stock_unit", [u.id])).get(u.id) ?? [];
  // A branch manager cancels only his showroom's opening balance (the server checks again).
  const firstMove = u.movements.at(-1);
  const canVoid =
    can(actor, "units.void") &&
    ["IN_STOCK", "ON_DISPLAY", "DAMAGED"].includes(u.status) &&
    (!actsAs(actor, "units.void", "BRANCH_MANAGER") || (u.locationId === actor.locationId && firstMove?.type === "OPENING_BALANCE" && firstMove.toLocationId === actor.locationId));
  const canAddPhotos = can(actor, "units.photos") && (!actsAs(actor, "units.photos", "BRANCH_MANAGER") || actor.locationId === u.locationId);
  // DECISIONS 106: the warehouse bay, and parts missing from the piece.
  const inWarehouse = u.location.type === "WAREHOUSE" && ["IN_STOCK", "DAMAGED"].includes(u.status);
  const alive = !["DELIVERED", "LOST", "VOID"].includes(u.status);
  const [parts, { warehouseBins }] = await Promise.all([unitParts(u.id), getSettings(prisma)]);
  const canParts = alive && can(actor, "units.parts") && (!actsAs(actor, "units.parts", "BRANCH_MANAGER") || actor.locationId === u.locationId);
  return (
    <>
      <PageHeader
        back={{ href: "/units", label: "دوّر على قطعة" }}
        title={labels ? <Code>{u.serial}</Code> : pieceName(u)}
        subtitle={labels ? pieceName(u) : undefined}
        action={labels && can(actor, "labels.print") ? <Button asChild><a href={`/labels?units=${u.id}`} target="_blank" rel="noopener">اطبع الملصق</a></Button> : undefined}
      />
      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-[10px] border border-sand bg-surface p-4">
            <dt className="text-ink-2">الحالة</dt>
            <dd><UnitStatusBadge status={u.status} commitment={u.commitment} /></dd>
            <dt className="text-ink-2">المكان</dt>
            <dd data-testid="unit-place">{u.location.nameAr}{inWarehouse && u.bin ? <> — <b>{u.bin}</b></> : null}</dd>
            <dt className="text-ink-2">الكود</dt>
            <dd><Code>{u.pieceSku.sku}</Code></dd>
            {showContract ? (
              <>
                <dt className="text-ink-2">العقد</dt>
                <dd data-testid="unit-contract">
                  <Link href={`/contracts/${link.contractId}`} className="underline underline-offset-4">
                    <Code>{link.contractNumber}</Code> — {link.customerName}
                  </Link>
                  {link.state !== "ACTIVE" ? (
                    <p className="mt-1 text-[15px] text-ink-2">
                      {TRAIL_LABEL[link.state]}
                      {link.at ? ` ${formatDateTime(link.at)}` : ""}
                      {link.note ? ` — ${link.note}` : ""}
                    </p>
                  ) : null}
                  {waiting && !waiting.ready ? (
                    <div className="mt-1 text-[15px] text-held" data-testid="unit-waiting">
                      <p className="font-medium">متسكّن — مستني باقي العقد</p>
                      <ul>{waiting.waits.map((w) => <li key={w}>{w}</li>)}</ul>
                    </div>
                  ) : waiting?.ready ? (
                    <p className="mt-1 text-[15px] text-success">العقد كله جاهز للتسليم</p>
                  ) : null}
                </dd>
              </>
            ) : null}
            {u.productionRequest ? (
              <>
                <dt className="text-ink-2">من طلب</dt>
                <dd><Link href={`/production/${u.productionRequest.id}`} className="underline underline-offset-4"><Code>{u.productionRequest.code}</Code></Link></dd>
              </>
            ) : null}
            {labels ? (
              <>
                <dt className="text-ink-2">الملصق</dt>
                <dd>{u.labelPrintedAt ? `اتطبع ${formatDateTime(u.labelPrintedAt)}` : "لسه ما اتطبعش"}</dd>
              </>
            ) : null}
          </dl>
          {inWarehouse ? <UnitBin unitId={u.id} bin={u.bin} bins={warehouseBins} canEdit={can(actor, "units.bin")} /> : null}
          <UnitParts unitId={u.id} parts={parts} canEdit={canParts} />
          <UnitPhotos unitId={u.id} photoIds={photoIds} canAdd={canAddPhotos} max={PHOTO_MAX_PER_ITEM} />
          {can(actor, "units.condition") ? <UnitConditionActions unitId={u.id} status={u.status} commitment={u.commitment} atBranch={u.location.type === "BRANCH"} /> : null}
          {canVoid ? <UnitVoidAction unitId={u.id} serial={labels ? u.serial : pieceName(u)} committed={u.commitment !== "FREE"} /> : null}
        </div>
        <Section title="تاريخ القطعة">
          <ol className="relative space-y-3 border-s-2 border-sand ps-4">
            {u.movements.map((m) => (
              <li key={String(m.id)}>
                <p className="font-medium">{movementLabel(m.type)}</p>
                <p className="text-[15px] text-ink-2">
                  {formatDateTime(m.createdAt)} — {u.userName(m.userId)}
                  {m.fromLocation && m.toLocation && m.fromLocationId !== m.toLocationId ? ` — من ${m.fromLocation.nameAr} إلى ${m.toLocation.nameAr}` : m.toLocation && !m.fromLocation ? ` — ${m.toLocation.nameAr}` : ""}
                </p>
                {m.note ? <p className="text-[15px] text-ink-3">{m.note}</p> : null}
              </li>
            ))}
          </ol>
        </Section>
      </div>
    </>
  );
}
