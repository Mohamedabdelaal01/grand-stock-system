import Link from "next/link";
import { notFound } from "next/navigation";
import { requireActor } from "@/lib/auth/session";
import { type Action, actsAs, assertCan, can, roleFor } from "@/lib/permissions";
import { getContract } from "@/domain/queries/contracts";
import { expireOverdueFor } from "@/domain/contracts/service";
import { isDomainError } from "@/domain/core/errors";
import { Fold, PageHeader, Section, Code } from "@/components/domain/page";
import { StepBox } from "@/components/domain/contract-step";
import { contractStep } from "@/domain/contracts/step";
import { contractOutsideItems } from "@/domain/contracts/outside";
import { FloorDecision } from "@/components/domain/floor-requests";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge, ProductionBadge, ReservationBadge, UnitStatusBadge, ReworkBadge, ToneBadge } from "@/components/domain/status-badge";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { outsideArrivedAction } from "@/app/actions/production";
import { borrowShortageAction, cancelContractAction, cancelReservationAction, decideFarContractAction, decideReservationAction, handOverOutsideAction, sendShortagesAction } from "@/app/actions/contracts";
import { displayPiecesElsewhere, type PieceBorrowOption } from "@/domain/reservations/borrow";
import { isDeferred } from "@/domain/contracts/far";
import { canRecordReturnOn, listReturns } from "@/domain/queries/returns";
import { ReturnCard } from "@/components/domain/return-card";
import { freeCounts } from "@/domain/reservations/allocate";
import { getSettings } from "@/domain/core/settings";
import { prisma } from "@/lib/db";
import { FillFromStock } from "./fill-from-stock";
import { PromisedDateEdit } from "./promised-date";
import { cn } from "@/lib/utils";
import { promisedDateChanges } from "@/domain/queries/promised-date";
import { PartialApproval } from "./partial-approval";
import { ContractTimeline } from "@/components/domain/contract-timeline";
import { ContractDates } from "@/components/domain/contract-dates";
import { contractDeliveries } from "@/domain/queries/places";
import { contractMilestones } from "@/domain/contracts/milestones";
import { contractState } from "@/domain/contracts/readiness";
import { cairoToday, dayLabel } from "@/domain/contracts/dates";
import { countdown, formatDateTime, formatDay, formatNumber } from "@/lib/format";
import { TRAIL_LABEL, contractUnits } from "@/domain/queries/unit-trail";
import { contractChanges } from "@/domain/queries/contract-changes";
import { canRecordMaintenanceOn, listMaintenance } from "@/domain/maintenance/queries";
import { MaintenanceCard } from "@/components/domain/maintenance-card";

export const metadata = { title: "العقد" };

const SOURCE_AR = { SALES_REQUEST: "طلب سيلز", MANAGER_DIRECT: "مدير الفرع", PRODUCTION_RECEIPT: "استلام من المصنع", FREED_STOCK: "من المخزون بدل التصنيع", FAR_AUTO: "حجز تلقائي قبل التسليم", DISPLAY_BORROW: "معروض في فرع تاني" } as const;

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
  // Branch-manager tasks on this contract: the branch's manager, or an account given that task (own branch).
  const bm = (a: Action) => actsAs(actor, a, "BRANCH_MANAGER") && actor.locationId === c.branchId;
  const open = c.status === "OPEN";
  const shortVariants = [...new Map(c.pieces.filter((p) => p.qtyShort > 0).map((p) => [p.variantId, p])).values()];
  const shortPieces = c.pieces.filter((p) => p.qtyShort > 0);
  // Custom colour pieces are made for the contract, never filled from stock (DECISIONS 101).
  const fillable = shortPieces.filter((p) => !p.custom);
  // DECISIONS 93: other showrooms that display the short pieces (the CEO approves taking them).
  const canBorrow = open && bm("shortage.fillFromStock") && !isDeferred(c);
  const deliveredPieces = c.pieces.reduce((a, p) => a + p.qtyDelivered, 0);
  const [returns, canReturn, free, settings, state, trail, elsewhere, dates, handovers, dateChanges, edits, maintenance, outside] = await Promise.all([
    can(actor, "return.view") ? listReturns(actor, { contractId: c.id }) : Promise.resolve([]),
    canRecordReturnOn(actor, c),
    open && bm("shortage.fillFromStock") ? freeCounts(prisma, fillable.map((p) => p.pieceSkuId), c.branchId) : Promise.resolve(new Map<string, { inStock: number; onDisplay: number }>()),
    getSettings(prisma),
    contractState(prisma, c.id),
    contractUnits(c.id),
    canBorrow ? displayPiecesElsewhere(prisma, fillable.map((p) => p.pieceSkuId), c.branchId) : Promise.resolve(new Map<string, PieceBorrowOption[]>()),
    contractMilestones(prisma, [c.id]),
    contractDeliveries(c.id),
    promisedDateChanges(c.id),
    contractChanges(c.id),
    can(actor, "maintenance.view") ? listMaintenance(actor, "all", { contractId: c.id }).then((r) => r.rows) : Promise.resolve([]),
    contractOutsideItems(c.id),
  ]);
  const milestones = dates.get(c.id);
  // DECISIONS 119: only «تصنيع» / «من المعرض» lines — nothing to hold, reserve or hand over here.
  const outsideOnly = c.pieces.length === 0 && outside.length > 0;
  // Owner 2026-12-21: a «تصنيع» line is handed over only after it arrived in the warehouse.
  const outsideMaking = outside.some((o) => o.kind === "MADE" && o.status !== "CANCELLED" && !o.arrived && !o.handedOver);
  const canMarkArrived = open && can(actor, "production.receive");
  // Owner 2026-12-15: part delivered → "الغي الباقي" closes the contract on what the customer has.
  const partlyDelivered = trail.some((u) => u.state === "DELIVERED" || u.state === "RETURNED");
  const cancelledAfterDelivery = c.status === "CANCELLED" && returns.length > 0;
  const approvals = await prisma.partialDeliveryApproval.findMany({
    where: { contractId: c.id },
    orderBy: { createdAt: "desc" },
    include: { approver: { select: { nameAr: true } }, user: { select: { nameAr: true } } },
  });
  const now = new Date();
  const activeApproval = settings.partialDeliveryException ? approvals.find((a) => !a.usedAt && a.expiresAt > now) : undefined;
  // D3 + DECISIONS 93: delivery opens once the whole contract is ready (or under an active partial
  // approval); each place hands over the pieces it holds (warehouse, or a showroom's manager).
  const placed = state?.units.filter((u) => u.status !== "IN_TRANSIT") ?? [];
  const deliverAs = roleFor(actor, "delivery.deliver");
  // The old system handed it over: the warehouse or the branch's manager closes it here.
  const canHandOverOutside = open && outsideOnly && outside.some((o) => o.status !== "CANCELLED") && !outside.some((o) => o.floor === "PENDING") && (deliverAs === "WAREHOUSE_MANAGER" || (deliverAs === "BRANCH_MANAGER" && actor.locationId === c.branchId));
  const holdsPlace = placed.some((u) =>
    deliverAs === "WAREHOUSE_MANAGER" ? u.locationType === "WAREHOUSE" : deliverAs === "BRANCH_MANAGER" && u.locationId === actor.locationId,
  );
  const places = [...placed.reduce((m, u) => m.set(u.locationName, (m.get(u.locationName) ?? 0) + 1), new Map<string, number>())];
  const canDeliver = open && holdsPlace && (!!state?.ready || !!activeApproval);
  // Owner 2026-12-21 (DECISIONS 113): the contract branch's manager edits it while it is open.
  const canEdit = open && bm("contract.edit");
  // DECISIONS 114: after-sales maintenance on delivered pieces.
  const canMaintain = canRecordMaintenanceOn(actor, c, deliveredPieces);
  const canApprovePartial =
    settings.partialDeliveryException && open && bm("delivery.partialApprove") && !!state && !state.ready && !activeApproval && state.units.some((u) => u.status !== "IN_TRANSIT");

  const step = contractStep({ ...c, state });
  // DECISIONS 123: the box on top says what happens next, and to this person: press this, or nothing.
  const farToDecide = open && !!c.reserveFrom && !c.farReservedAt && !c.farApprovedAt && !c.farRejectedAt && bm("reservation.decide");
  const toDecide = open && bm("reservation.decide") ? c.reservations.filter((r) => r.status === "PENDING" && !r.approverLocationId) : [];
  const toReceive = open && actsAs(actor, "production.receive", "WAREHOUSE_MANAGER") ? (state?.divisions.flatMap((d) => d.requests.filter((r) => r.status === "READY")) ?? []) : [];
  const NOTHING = "مش مطلوب منك حاجة دلوقتي.";
  const HINTS: Partial<Record<typeof step.key, string>> = {
    ready: canDeliver ? "العميل جه؟ دوس «سلّم للعميل» وعلّم على كل قطعة وهي خارجة." : actor.role === "SALES" ? "كلّم العميل واتفق معاه يستلم." : "يتسلّم أول ما العميل ييجي.",
    manager: toDecide.length || farToDecide ? "راجع القطع، ودوس «وافق» أو «ارفض»." : `المدير جاله إشعار. ${NOTHING}`,
    ceo: can(actor, "borrow.decide") ? "القطع من المعروض في فرع تاني: وافق أو ارفض." : `جاله إشعار. ${NOTHING}`,
    receive: toReceive.length ? "لما البضاعة توصل، دوس «استلم»." : `لما المخزن يستلمه العقد يكمل. ${NOTHING}`,
    making: NOTHING,
    ask: bm("production.create") && !c.reserveFrom ? "دوس «ابعت النواقص للمصنع»." : `مدير الفرع هو اللي بيبعتها للمصنع. ${NOTHING}`,
    transit: "لما توصل ويتسجّل استلامها العقد يكمل.",
    special: canMarkArrived ? "لما يوصل، دوس «وصل المخزن» تحت." : NOTHING,
  };
  const hint = (
    <>
      {open && c.reserveFrom && !c.farReservedAt ? (
        <div className="text-[15px]" data-testid="far-banner">
          <p className="font-medium">{outsideOnly ? "عقد تسليمه بعيد، وكله خارج السيستم." : "عقد تسليمه بعيد: مش ماسك حاجة من المخزن."}</p>
          <p>
            {c.farRejectedAt
              ? `مدير الفرع رفض بعته للمصنع: ${c.farRejectReason ?? ""}`
              : c.farApprovedAt
                ? `اتبعت للمصنع ${formatDateTime(c.farApprovedAt)}. `
                : outsideOnly
                  ? "مستني موافقة مدير الفرع عشان التصنيع يتحسب في طاقة المصنع. "
                  : "مستني موافقة مدير الفرع عشان يتبعت للمصنع. "}
            {!c.farRejectedAt && !outsideOnly ? `هيتحجزله أوتوماتيك يوم ${dayLabel(c.reserveFrom)} (اللي المصنع خلّصه، ولو ناقص حاجة من المخزن).` : null}
            {!c.farRejectedAt && outsideOnly
              ? `بيتسلّم من السيستم القديم. بعد ما المصنع يخلّص، المخزن أو مدير الفرع يدوس «اتسلّم للعميل»، وإلا بيتقفل لوحده يوم ${dayLabel(c.promisedDeliveryDate ?? c.reserveFrom)}.`
              : null}
          </p>
        </div>
      ) : null}
      {HINTS[step.key] ? <p>{HINTS[step.key]}</p> : null}
      {c.cancelReason ? <p>{c.status === "DELIVERED" ? "الباقي اتلغى" : "سبب الإلغاء"}: {c.cancelReason}</p> : null}
    </>
  );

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
            {cancelledAfterDelivery ? <ToneBadge tone="cancelled">اتلغى بعد التسليم</ToneBadge> : <ContractBadge status={c.status} />} {c.branch.nameAr} — السيلز: {c.salesName}
          </span>
        }
      />
      {sp.new ? (
        <p role="status" className="mb-4 rounded-[10px] border border-success bg-success-tint px-3 py-2 text-success">
          العقد اتسجل. {actor.role === "SALES" ? "مدير الفرع جاله إشعار." : ""}
        </p>
      ) : null}

      <StepBox step={step} hint={hint}>
        {canDeliver ? <Button asChild variant="primary"><Link href={`/deliver/${c.id}`}>سلّم للعميل</Link></Button> : null}
        {farToDecide ? (
          <>
            <ConfirmAction label="وافق وابعت للمصنع" variant="primary" title="تبعت العقد للمصنع؟" description="هيتعمل طلب تصنيع أوتوماتيك لكل القطع" confirmLabel="ابعت للمصنع" action={decideFarContractAction} payload={{ contractId: c.id, approve: true }} success="اتبعت للمصنع" />
            <ConfirmAction label="ارفض" variant="danger" title="مش هتبعته للمصنع؟" description="السيلز هيشوف السبب" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideFarContractAction} payload={{ contractId: c.id, approve: false }} success="اترفض" />
          </>
        ) : null}
        {toDecide.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2">
            <ConfirmAction
              label="وافق"
              variant="primary"
              title="توافق على الحجز؟"
              description={`${r.allocations.length} قطعة هتتسكّن على العقد ${c.contractNumber}، واللي ناقص هيروح المصنع أوتوماتيك`}
              confirmLabel="وافق"
              action={decideReservationAction}
              payload={{ reservationId: r.id, approve: true }}
              success="اتسكّنت على العقد"
            />
            <ConfirmAction
              label="ارفض"
              variant="danger"
              title="ترفض الحجز؟"
              description="القطع هترجع متاحة"
              confirmLabel="ارفض"
              confirmVariant="dangerSolid"
              reason="required"
              action={decideReservationAction}
              payload={{ reservationId: r.id, approve: false }}
              success="اترفض والقطع رجعت متاحة"
            />
            <span className="text-[15px]">
              {r.allocations.length} قطعة ممسوكة{r.holdExpiresAt ? ` — ${countdown(r.holdExpiresAt)}` : ""}
            </span>
          </div>
        ))}
        {step.key === "ceo" && can(actor, "borrow.decide") ? <Button asChild variant="primary"><Link href="/dashboard#borrows">راجع الطلب</Link></Button> : null}
        {step.key === "ask" && bm("production.create") && !c.reserveFrom ? (
          <ConfirmAction label="ابعت النواقص للمصنع" variant="primary" title="تبعت النواقص للمصنع؟" description="هيتعمل طلب تصنيع أوتوماتيك لكل القطع الناقصة" confirmLabel="ابعت" action={sendShortagesAction} payload={{ contractId: c.id }} success="اتبعتت للمصنع" />
        ) : null}
        {toReceive.map((r, i) => (
          <Button key={r.id} asChild variant={i === 0 && !canDeliver ? "primary" : "secondary"}><Link href={`/production/${r.id}`}>استلم {r.model}</Link></Button>
        ))}
      </StepBox>

      {open && places.length > 1 && (state?.ready || activeApproval) ? (
        <p className="mb-5 rounded-[10px] border border-sand bg-surface px-3 py-2 text-[15px]" data-testid="delivery-places">
          العميل بيستلم من {places.length} أماكن: {places.map(([name, n]) => `${name} (${n} قطعة)`).join("، ")}. كل مكان بيسلّم القطع اللي عنده.
        </p>
      ) : null}

      {open && state ? (
        <div className="mb-5">
          <ContractTimeline
            s={state}
            action={bm("contract.promisedDate") ? <PromisedDateEdit contractId={c.id} current={state.promised} today={cairoToday()} /> : undefined}
          />
        </div>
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
        </CardBody>
      </Card>

      {canEdit || canReturn || canMaintain ? (
        <nav aria-label="حاجات تانية على العقد" className="mb-5 flex flex-wrap gap-2">
          {canEdit ? <Button asChild><Link href={`/contracts/${c.id}/edit`}>عدّل العقد</Link></Button> : null}
          {canReturn ? <Button asChild><Link href={`/returns/new?contract=${c.id}`}>مرتجع من العميل</Link></Button> : null}
          {canMaintain ? <Button asChild><Link href={`/maintenance/new?contract=${c.id}`}>طلب صيانة</Link></Button> : null}
        </nav>
      ) : null}

      {c.pieces.length || !outside.length ? (
        <Section title="القطع">
          <ContractProgress pieces={c.pieces} />
        </Section>
      ) : null}

      {outside.length ? (
        <Section title={`خارج السيستم (${outside.length})`}>
          <p className="mb-2 text-[15px] text-ink-2">«تصنيع» بياخد مكانه في طاقة المصنع لحد ما يخلص، وبعدها المخزن يسجّل إنه وصل. العقد كله بيتسلّم مرة واحدة بعد ما كل حاجة توصل.</p>
          <ul className="space-y-2" data-testid="contract-outside">
            {outside.map((o) => (
              <li key={o.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{o.label}</p>
                  <ToneBadge tone={o.floor === "PENDING" ? "held" : o.status === "DONE" ? "done" : o.status === "CANCELLED" ? "cancelled" : o.kind === "MADE" ? "prod" : "display"}>
                    {o.floor === "PENDING"
                      ? "مستني موافقة مدير الشركة"
                      : o.floor === "REJECTED"
                      ? "مدير الشركة رفض"
                      : o.handedOver
                      ? "اتسلّم"
                      : o.arrived
                      ? "وصل المخزن"
                      : o.status === "DONE"
                      ? o.kind === "MADE" ? (o.ordered ? `${o.supplier ?? "المورد"} بعته` : "المصنع خلّصه") : "اتسلّم"
                      : o.status === "CANCELLED"
                        ? "اتلغى"
                        : o.kind === "MADE"
                          ? o.ordered ? `عند ${o.supplier}` : "في المصنع"
                          : "في المعرض"}
                  </ToneBadge>
                </div>
                <p className="text-[15px]">{o.note}</p>
                {o.floor === "REJECTED" ? <p className="text-[15px] text-danger">السبب: {o.rejectReason}</p> : null}
                {o.floor === "PENDING" && can(actor, "borrow.decide") ? <FloorDecision itemId={o.id} label={o.label} /> : null}
                {canMarkArrived && o.kind === "MADE" && o.status !== "CANCELLED" && !o.arrived && !o.handedOver ? (
                  <div className="mt-2" data-testid="outside-arrived">
                    <ConfirmAction
                      label="وصل المخزن"
                      size="sm"
                      title="وصل المخزن؟"
                      description={o.status === "OPEN" ? `${o.label} — المصنع لسه ما سجّلش إنه خلص، وهيتسجّل خلص كمان.` : o.label}
                      confirmLabel="وصل"
                      action={outsideArrivedAction}
                      payload={{ itemId: o.id }}
                      success="اتسجّل إنه وصل المخزن"
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {canHandOverOutside ? (
            outsideMaking ? (
              <p className="mt-3 text-[15px] text-ink-2">لما التصنيع يوصل المخزن ويتسلّم للعميل، سجّل هنا إنه اتسلّم والعقد يتقفل.</p>
            ) : (
              <div className="mt-3" data-testid="outside-hand-over">
                <ConfirmAction
                  label="اتسلّم للعميل"
                  variant="primary"
                  title="العميل استلم العقد؟"
                  description="اتسلّم من السيستم القديم. العقد هيتقفل هنا ويتحسب «اتسلّم»."
                  confirmLabel="اتسلّم"
                  action={handOverOutsideAction}
                  payload={{ contractId: c.id }}
                  success="العقد اتقفل — اتسلّم للعميل"
                />
              </div>
            )
          ) : null}
        </Section>
      ) : null}

      {open && (bm("shortage.fillFromStock") || bm("production.create")) && shortVariants.length ? (
        <Section
          title="النواقص"
          action={
            bm("production.create") && !c.reserveFrom && step.key !== "ask" ? (
              <ConfirmAction size="sm" label="ابعت النواقص للمصنع" variant="primary" title="تبعت النواقص للمصنع؟" description="هيتعمل طلب تصنيع أوتوماتيك لكل القطع الناقصة" confirmLabel="ابعت" action={sendShortagesAction} payload={{ contractId: c.id }} success="اتبعتت للمصنع" />
            ) : undefined
          }
        >
          <ul className="space-y-2">
            {shortVariants.map((v) => (
              <li key={v.variantId} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {v.modelName} {v.finishName}
                  </span>
                  {bm("production.create") ? (
                    <Button asChild size="sm">
                      <Link href={`/production/new?contract=${c.id}&variant=${v.variantId}`}>طلب بملف PDF</Link>
                    </Button>
                  ) : null}
                </div>
                {(() => {
                  // A showroom that displays every short piece of this model: take them all at once.
                  const mine = fillable.filter((x) => x.variantId === v.variantId);
                  if (mine.length < 2) return null;
                  const all = (elsewhere.get(mine[0]!.pieceSkuId) ?? []).filter((o) =>
                    mine.every((x) => (elsewhere.get(x.pieceSkuId) ?? []).some((e) => e.locationId === o.locationId && e.n >= x.qtyShort)),
                  );
                  return all.length ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[15px]" data-testid="borrow-all">
                      <span className="text-ink-2">كل الناقص من معرض:</span>
                      {all.map((o) => (
                        <ConfirmAction
                          key={o.locationId}
                          size="sm"
                          label={o.name}
                          title={`تاخد كل الناقص من معروض ${o.name}؟`}
                          description={`${mine.map((x) => `${x.pieceName} × ${x.qtyShort}`).join("، ")} — هتتمسك لحد ما مدير الشركة يوافق، والعميل هيستلمها من ${o.name}`}
                          confirmLabel="امسكها"
                          action={borrowShortageAction}
                          payload={{ contractId: c.id, fromLocationId: o.locationId, requirementIds: mine.map((x) => x.requirementId) }}
                          success="اتمسكت — مستنية موافقة مدير الشركة"
                        />
                      ))}
                    </div>
                  ) : null;
                })()}
                <ul className="mt-2 space-y-2">
                  {shortPieces
                    .filter((x) => x.variantId === v.variantId)
                    .map((x) => {
                      const f = free.get(x.pieceSkuId) ?? { inStock: 0, onDisplay: 0 };
                      return (
                        <li key={x.requirementId} className="flex flex-wrap items-center justify-between gap-2 border-t border-sand pt-2" data-short={x.requirementId}>
                          <span>
                            {x.pieceName} — ناقص <span className="num">{x.qtyShort}</span>
                            {x.custom ? (
                              <span className="text-ink-2"> · لون خاص — بيتصنع في المصنع</span>
                            ) : (
                              <span className="text-ink-2"> · متاح في المخزن: <span className="num">{f.inStock}</span></span>
                            )}
                          </span>
                          {bm("shortage.fillFromStock") && !x.custom ? (
                            <FillFromStock
                              contractId={c.id}
                              requirementId={x.requirementId}
                              inStock={f.inStock}
                              onDisplay={f.onDisplay}
                              displayAllowed={settings.displayUnitsReservable}
                            />
                          ) : null}
                          {(elsewhere.get(x.pieceSkuId) ?? []).length ? (
                            <div className="flex w-full flex-wrap items-center gap-2 text-[15px]" data-testid="borrow-piece">
                              <span className="text-ink-2">من معرض تاني:</span>
                              {elsewhere.get(x.pieceSkuId)!.map((o) => (
                                <ConfirmAction
                                  key={o.locationId}
                                  size="sm"
                                  label={`${o.name} (${o.n})`}
                                  title={`تاخد ${x.pieceName} من معروض ${o.name}؟`}
                                  description={`${Math.min(o.n, x.qtyShort)} قطعة هتتمسك لحد ما مدير الشركة يوافق، والعميل هيستلمها من ${o.name}`}
                                  confirmLabel="امسكها"
                                  action={borrowShortageAction}
                                  payload={{ contractId: c.id, fromLocationId: o.locationId, requirementIds: [x.requirementId] }}
                                  success="اتمسكت — مستنية موافقة مدير الشركة"
                                />
                              ))}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                </ul>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {approvals.length || canApprovePartial ? (
        <Section title="تسليم جزئي" action={canApprovePartial && state ? <PartialApproval contractId={c.id} units={state.units.filter((u) => u.status !== "IN_TRANSIT").map((u) => ({ unitId: u.unitId, serial: u.serial, piece: u.piece, location: u.locationName }))} /> : undefined}>
          {approvals.length ? (
            <ul className="space-y-2" data-testid="partial-approvals">
              {approvals.map((a) => (
                <li key={a.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                  <p className="font-medium">
                    موافقة {a.approver.nameAr} على {a.unitIds.length} قطعة — {a.reason}
                  </p>
                  <p className="text-[15px] text-ink-2">
                    {a.usedAt
                      ? `اتسلّمت ${formatDateTime(a.usedAt)}${a.user ? ` — ${a.user.nameAr}` : ""}`
                      : a.expiresAt > now
                        ? `شغالة لمرة واحدة — باقي ${countdown(a.expiresAt)}`
                        : "انتهت من غير ما تتستخدم"}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-2">العميل بيستلم العقد كامل. لو طلب كتابة يستلم جزء، تقدر توافق على تسليم جزئي لمرة واحدة.</p>
          )}
        </Section>
      ) : null}

      {maintenance.length ? (
        <Section title={`الصيانة (${maintenance.length})`}>
          <ul className="space-y-2" data-testid="contract-maintenance">
            {maintenance.map((m) => (
              <li key={m.id}>
                <MaintenanceCard m={m} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {returns.length ? (
        <Section title={`المرتجعات (${returns.length})`}>
          <ul className="space-y-2">
            {returns.map((r) => (
              <li key={r.id}>
                <ReturnCard r={r} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {milestones ? <ContractDates m={milestones} cancelled={c.status === "CANCELLED"} /> : null}

      <div className="mt-6" data-testid="contract-more">
        <h2 className="mb-2 text-lg">تفاصيل أكتر</h2>
      {handovers.length ? (
        <Fold title="التسليم للعميل" count={handovers.length} open={!open}>
          <ul className="space-y-2" data-testid="contract-handovers">
            {handovers.map((h) => (
              <li key={h.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2 text-[15px]">
                <p>
                  <span className="num">{formatNumber(h.units)}</span> قطعة من {h.place} — {formatDateTime(h.at)}
                </p>
                <p className="text-ink-2">
                  سجّله {h.by}
                  {h.handedBy ? <> — سلّمها <b className="text-ink">{h.handedBy}</b></> : null}
                  {h.shippedBy ? <> — الشحن: <b className="text-ink">{h.shippedBy}</b></> : null}
                </p>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}

      {dateChanges.length ? (
        <Fold title="ميعاد التسليم اتغيّر" count={dateChanges.length} open={open && dateChanges[0]!.fromSupplier}>
          <ul className="space-y-2" data-testid="date-changes">
            {dateChanges.map((d, i) => (
              <li key={i} className={cn("rounded-[10px] border bg-surface px-3 py-2", i === 0 && d.fromSupplier && open ? "border-held" : "border-sand")}>
                <p className="font-medium">
                  {d.before ? <>من <span className="num">{formatDay(d.before)}</span> لـ </> : "بقى "}
                  <span className="num">{formatDay(d.after)}</span>
                  {d.fromSupplier ? <span className="text-ink-2"> — مدير الانتريهات بعد ما تابع مع {d.supplier ?? "المورد"}</span> : null}
                </p>
                <p className="text-[15px]">السبب: {d.reason}</p>
                <p className="text-[14px] text-ink-2">
                  {d.by} — {formatDateTime(d.at)}
                </p>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}

      {edits.length ? (
        <Fold title="التعديلات على العقد" count={edits.length}>
          <ul className="space-y-2" data-testid="contract-edits">
            {edits.map((e) => (
              <li key={e.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                {e.lines.map((l, i) => (
                  <p key={i} className={i === 0 ? "font-medium" : "text-[15px]"}>
                    {l}
                  </p>
                ))}
                {e.reason ? <p className="text-[15px]">السبب: {e.reason}</p> : null}
                <p className="text-[14px] text-ink-2">
                  {e.by} — {formatDateTime(e.at)}
                </p>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}

      {outsideOnly && c.reservations.length === 0 ? null : (
      <Fold title="الحجوزات" count={c.reservations.length}>
        {c.reservations.length === 0 ? (
          <p className="text-ink-2">مفيش حجوزات — كل القطع كانت ناقصة.</p>
        ) : (
          <ul className="space-y-2">
            {c.reservations.map((r) => (
              <li key={r.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    <Code>{r.code}</Code> — {r.approverLocation ? `معروض في ${r.approverLocation.nameAr}` : SOURCE_AR[r.source]} — {c.userName(r.requestedBy)}
                  </p>
                  <ReservationBadge status={r.status} />
                </div>
                <p className="text-[15px] text-ink-2">
                  {r.allocations.length} قطعة شغالة — {formatDateTime(r.createdAt)}
                  {r.status === "PENDING" && r.holdExpiresAt ? ` — ${countdown(r.holdExpiresAt)}` : ""}
                  {r.reason ? ` — ${r.reason}` : ""}
                  {r.status === "PENDING" && r.approverLocation ? ` — مستني موافقة مدير الشركة` : ""}
                </p>
                {open ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.status === "PENDING" && !bm("reservation.decide") && can(actor, "reservation.cancelPending") && r.requestedBy === actor.id ? (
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
                    {r.status === "APPROVED" && bm("reservation.cancelApproved") && r.allocations.length ? (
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
      </Fold>
      )}

      {trail.length ? (
        <Fold title={settings.labelsEnabled ? "قطع العقد بالرقم" : "كل قطعة على العقد"} count={trail.length}>
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="contract-units">
            {trail.map((u) => (
              <li key={u.unitId} data-unit-state={u.state} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
                <span className="min-w-0">
                  {settings.labelsEnabled ? (
                    <>
                      <Link href={`/units/${u.unitId}`} className="underline-offset-4 hover:underline">
                        <Code>{u.serial}</Code>
                      </Link>{" "}
                      {u.pieceName}
                    </>
                  ) : (
                    <Link href={`/units/${u.unitId}`} className="underline-offset-4 hover:underline">{u.pieceName}</Link>
                  )}
                  <span className="block text-[14px] text-ink-2">
                    {u.state === "ACTIVE" ? u.location : `${u.at ? formatDateTime(u.at) : ""}${u.note ? ` — ${u.note}` : ""}${u.state === "RETURNED" ? ` — دلوقتي في ${u.location}` : ""}`}
                  </span>
                </span>
                {u.state === "ACTIVE" ? (
                  <UnitStatusBadge status={u.status as never} commitment={u.commitment as never} />
                ) : (
                  <ToneBadge tone={u.state === "DELIVERED" ? "done" : u.state === "RETURNED" ? "damaged" : "cancelled"}>{TRAIL_LABEL[u.state]}</ToneBadge>
                )}
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}

      {c.prodRequests.length ? (
        <Fold title="طلبات التصنيع" count={c.prodRequests.length}>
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
        </Fold>
      ) : null}

      </div>

      {open && bm("contract.cancel") ? (
        <div className="mt-8 border-t border-sand pt-4">
          <ConfirmAction
            label={partlyDelivered ? "الغي الباقي من العقد" : "الغي العقد كله"}
            variant="danger"
            title={partlyDelivered ? "تلغي الباقي من العقد؟" : "تلغي العقد كله؟"}
            description={
              partlyDelivered
                ? "اللي اتسلّم يفضل مع العميل والعقد يتقفل عليه. القطع المحجوزة الباقية هترجع متاحة، وطلبات التصنيع الجديدة هتتلغي، واللي المصنع شغال فيها هتتحول للمخزون. لو العميل هيرجّع اللي استلمه، اعمل مرتجع بعدها."
                : "كل القطع هترجع متاحة، وطلبات التصنيع الجديدة هتتلغي، واللي المصنع شغال فيها هتتحول للمخزون."
            }
            confirmLabel="الغي العقد"
            confirmVariant="dangerSolid"
            reason="required"
            action={cancelContractAction}
            payload={{ contractId: c.id }}
            success={partlyDelivered ? "الباقي اتلغى والعقد اتقفل" : "العقد اتلغى"}
          />
        </div>
      ) : null}
    </>
  );
}
