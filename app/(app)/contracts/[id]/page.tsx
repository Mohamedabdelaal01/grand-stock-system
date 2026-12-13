import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { getContract } from "@/domain/queries/contracts";
import { expireOverdueFor } from "@/domain/contracts/service";
import { isDomainError } from "@/domain/core/errors";
import { PageHeader, Section, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge, ProductionBadge, ReservationBadge, UnitStatusBadge, ReworkBadge } from "@/components/domain/status-badge";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { cancelContractAction, cancelReservationAction, decideReservationAction } from "@/app/actions/contracts";
import { countdown, formatDateTime } from "@/lib/format";

export const metadata = { title: "العقد" };

const SOURCE_AR = { SALES_REQUEST: "طلب سيلز", MANAGER_DIRECT: "مدير الفرع", PRODUCTION_RECEIPT: "استلام من المصنع", FREED_STOCK: "من المخزون بدل التصنيع" } as const;

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "contract.view");
  const { id } = await params;
  const sp = await searchParams;
  await expireOverdueFor(actor);
  let c;
  try {
    c = await getContract(actor, id);
  } catch (e) {
    if (isDomainError(e)) notFound();
    throw e;
  }
  const isBM = actor.role === "BRANCH_MANAGER" && actor.locationId === c.branchId;
  const open = c.status === "OPEN";
  const shortVariants = [...new Map(c.pieces.filter((p) => p.qtyShort > 0).map((p) => [p.variantId, p])).values()];
  const readyHere = c.pieces.some((p) =>
    p.units.some((u) => u.reservationStatus === "APPROVED" && (u.status === "IN_STOCK" || u.status === "ON_DISPLAY")),
  );
  const canDeliver = open && readyHere && (actor.role === "WAREHOUSE_MANAGER" || isBM);

  return (
    <>
      <PageHeader
        back={{ href: "/contracts", label: "العقود" }}
        title={
          <>
            عقد <Code>{c.contractNumber}</Code>
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <ContractBadge status={c.status} /> {c.branch.nameAr} — السيلز: {c.salesName}
          </span>
        }
        action={canDeliver ? <Button asChild variant="primary"><Link href={`/deliver/${c.id}`}>سلّم للعميل</Link></Button> : undefined}
      />
      {sp.new ? (
        <p role="status" className="mb-4 rounded-[10px] border border-success bg-success-tint px-3 py-2 text-success">
          العقد اتسجل. {actor.role === "SALES" ? "مدير الفرع جاله إشعار." : ""}
        </p>
      ) : null}

      <Card className="mb-5">
        <CardBody className="grid gap-1 sm:grid-cols-3">
          <p>
            <span className="text-ink-2">العميل: </span>
            {c.customerName}
          </p>
          {c.customerPhone ? (
            <p>
              <span className="text-ink-2">الموبايل: </span>
              <bdi dir="ltr">{c.customerPhone}</bdi>
            </p>
          ) : null}
          <p>
            <span className="text-ink-2">اتسجل: </span>
            {formatDateTime(c.createdAt)}
          </p>
          {c.cancelReason ? <p className="sm:col-span-3 text-danger">سبب الإلغاء: {c.cancelReason}</p> : null}
        </CardBody>
      </Card>

      <Section title="القطع">
        <ContractProgress pieces={c.pieces} />
      </Section>

      {open && isBM && shortVariants.length ? (
        <Section title="النواقص">
          <ul className="space-y-2">
            {shortVariants.map((p) => (
              <li key={p.variantId} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
                <span>
                  {p.modelName} {p.finishName}: {c.pieces.filter((x) => x.variantId === p.variantId && x.qtyShort).map((x) => `${x.pieceName} ${x.qtyShort}`).join("، ")}
                </span>
                <Button asChild size="sm">
                  <Link href={`/production/new?contract=${c.id}&variant=${p.variantId}`}>اعمل طلب تصنيع</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="الحجوزات">
        {c.reservations.length === 0 ? (
          <p className="text-ink-2">مفيش حجوزات — كل القطع كانت ناقصة.</p>
        ) : (
          <ul className="space-y-2">
            {c.reservations.map((r) => (
              <li key={r.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    <Code>{r.code}</Code> — {SOURCE_AR[r.source]} — {c.userName(r.requestedBy)}
                  </p>
                  <ReservationBadge status={r.status} />
                </div>
                <p className="text-[15px] text-ink-2">
                  {r.allocations.length} قطعة شغالة — {formatDateTime(r.createdAt)}
                  {r.status === "PENDING" && r.holdExpiresAt ? ` — ${countdown(r.holdExpiresAt)}` : ""}
                  {r.reason ? ` — ${r.reason}` : ""}
                </p>
                {open ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.status === "PENDING" && isBM ? (
                      <>
                        <ConfirmAction
                          label="وافق"
                          variant="primary"
                          size="sm"
                          title="توافق على الحجز؟"
                          description={`${r.allocations.length} قطعة هتتسكّن على العقد ${c.contractNumber}`}
                          confirmLabel="وافق"
                          action={decideReservationAction}
                          payload={{ reservationId: r.id, approve: true }}
                          success="اتسكّنت على العقد"
                        />
                        <ConfirmAction
                          label="ارفض"
                          variant="danger"
                          size="sm"
                          title="ترفض الحجز؟"
                          description="القطع هترجع متاحة"
                          confirmLabel="ارفض"
                          confirmVariant="dangerSolid"
                          reason="required"
                          action={decideReservationAction}
                          payload={{ reservationId: r.id, approve: false }}
                          success="اترفض والقطع رجعت متاحة"
                        />
                      </>
                    ) : null}
                    {r.status === "PENDING" && actor.role === "SALES" && r.requestedBy === actor.id ? (
                      <ConfirmAction
                        label="الغي الطلب"
                        variant="danger"
                        size="sm"
                        title="تلغي الطلب؟"
                        description="القطع الممسوكة هترجع متاحة"
                        confirmLabel="الغي"
                        confirmVariant="dangerSolid"
                        reason="optional"
                        action={cancelReservationAction}
                        payload={{ reservationId: r.id }}
                        success="الطلب اتلغى"
                      />
                    ) : null}
                    {r.status === "APPROVED" && isBM && r.allocations.length ? (
                      <ConfirmAction
                        label="الغي الحجز"
                        variant="danger"
                        size="sm"
                        title="تلغي الحجز ده؟"
                        description="القطع هترجع متاحة والعقد هيرجع فيه نقص"
                        confirmLabel="الغي الحجز"
                        confirmVariant="dangerSolid"
                        reason="required"
                        action={cancelReservationAction}
                        payload={{ reservationId: r.id }}
                        success="الحجز اتلغى"
                      />
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {c.pieces.some((p) => p.units.length) ? (
        <Section title="القطع المتسكّنة والممسوكة">
          <ul className="grid gap-2 sm:grid-cols-2">
            {c.pieces.flatMap((p) =>
              p.units.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
                  <span>
                    <Link href={`/units/${u.id}`} className="underline-offset-4 hover:underline">
                      <Code>{u.serial}</Code>
                    </Link>{" "}
                    {p.pieceName} — {u.location}
                  </span>
                  <UnitStatusBadge status={u.status as never} commitment={u.commitment as never} />
                </li>
              )),
            )}
          </ul>
        </Section>
      ) : null}

      {c.prodRequests.length ? (
        <Section title="طلبات التصنيع">
          <ul className="space-y-2">
            {c.prodRequests.map((p) => (
              <li key={p.id}>
                <Link href={`/production/${p.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2 hover:border-ink-2">
                  <span>
                    <Code>{p.code}</Code> — {p.variant.model.nameAr} {p.variant.finish.nameAr}:{" "}
                    {p.lines.map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty}`).join("، ")}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {p.reworkCount > 0 ? <ReworkBadge count={p.reworkCount} /> : null}
                    <ProductionBadge status={p.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {open && isBM ? (
        <div className="mt-8 border-t border-sand pt-4">
          <ConfirmAction
            label="الغي العقد كله"
            variant="danger"
            title="تلغي العقد كله؟"
            description="كل القطع هترجع متاحة، وطلبات التصنيع الجديدة هتتلغي، واللي المصنع شغال فيها هتتحول للمخزون."
            confirmLabel="الغي العقد"
            confirmVariant="dangerSolid"
            reason="required"
            action={cancelContractAction}
            payload={{ contractId: c.id }}
            success="العقد اتلغى"
          />
        </div>
      ) : null}
    </>
  );
}
