import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { actsAs, assertCan, can } from "@/lib/permissions";
import { openMissingParts } from "@/domain/queries/places";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { Serial } from "@/components/domain/serial";
import { resolveMissingPartAction } from "@/app/actions/ops";
import { formatDate, formatNumber } from "@/lib/format";

export const metadata = { title: "أجزاء ناقصة" };

/**
 * DECISIONS 106: the old sheet's "متابعة النواقص والاستكمال". Every part still missing from a piece
 * that is here, oldest first; "اتستكمل" closes it.
 */
export default async function MissingPartsPage() {
  const actor = await requireActor();
  assertCan(actor, "units.view");
  const parts = await openMissingParts(actor);
  const canResolve = can(actor, "units.parts");
  return (
    <>
      <PageHeader
        back={actsAs(actor, "units.parts", "BRANCH_MANAGER") ? undefined : { href: "/warehouse", label: "المخزن" }}
        title="أجزاء ناقصة"
        subtitle={parts.length ? `${formatNumber(parts.length)} جزء لسه ناقص. لما الجزء يوصل ويتركب، دوس «اتستكمل».` : undefined}
      />
      {parts.length === 0 ? (
        <EmptyState title="مفيش أجزاء ناقصة" hint="لو قطعة ناقصها جزء (برواز، رف، قرصة…) سجّله من صفحة القطعة أو وقت الرصيد الافتتاحي." />
      ) : (
        <ul className="space-y-2" data-testid="parts-list">
          {parts.map((p) => (
            <li key={p.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/units/${p.unitId}`} className="font-bold underline-offset-4 hover:underline">
                  <Serial>{p.serial}</Serial>{p.name}
                </Link>
                {canResolve ? (
                  <ConfirmAction
                    label="اتستكمل"
                    size="sm"
                    title={`الجزء "${p.note}" وصل واتركب؟`}
                    confirmLabel="اتستكمل"
                    reason="optional"
                    action={resolveMissingPartAction}
                    payload={{ partId: p.id }}
                    success="اتقفل"
                  />
                ) : null}
              </div>
              <p className="mt-1"><ToneBadge tone="damaged">ناقص: {p.note}</ToneBadge></p>
              <p className="mt-1 text-[15px] text-ink-2">
                {p.location}{p.bin ? ` — ${p.bin}` : ""} — من {formatDate(p.createdAt)}
                {p.contract ? <> — عقد <Code>{p.contract.contractNumber}</Code> ({p.contract.branchName})</> : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
