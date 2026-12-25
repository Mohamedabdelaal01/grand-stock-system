import Link from "next/link";
import { decideOutsideDisplayAction } from "@/app/actions/contracts";
import type { FloorRequest } from "@/domain/contracts/outside";
import { dayLabel } from "@/domain/contracts/dates";
import { ConfirmAction } from "./confirm-action";
import { Code, Section } from "./page";

/** DECISIONS 126: «وافق» / «ارفض» on a displayed set (not on the system) of another showroom's floor. */
export function FloorDecision({ itemId, label }: { itemId: string; label: string }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <ConfirmAction label="وافق" variant="primary" title="توافق إنه يتاخد من أرضية الفرع؟" description={`${label} — هيتحسب على العقد، والفرعين هيوصلهم إشعار`} confirmLabel="وافق" action={decideOutsideDisplayAction} payload={{ itemId, approve: true }} success="وافقت — الفرعين وصلهم إشعار" />
      <ConfirmAction label="ارفض" variant="danger" title="الطقم يفضل معروض؟" description="السطر هيتشال من العقد، والفرع هيشوف السبب" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideOutsideDisplayAction} payload={{ itemId, approve: false }} success="اترفض" />
    </div>
  );
}

/** The company manager's list: which branch takes what from whose floor. */
export function FloorRequests({ rows }: { rows: FloorRequest[] }) {
  if (!rows.length) return null;
  return (
    <Section id="outside-approvals" title={`فرع هياخد من أرضية فرع تاني (${rows.length})`}>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3" data-testid="floor-request">
            <p className="font-bold">
              {r.branch} هياخد من أرضية {r.place}
            </p>
            <p>
              {r.what}: {r.note} <span className="text-ink-2">(مش على السيستم)</span>
            </p>
            <p className="text-[15px] text-ink-2">
              عقد{" "}
              <Link href={`/contracts/${r.contractId}`} className="underline underline-offset-4">
                <Code>{r.contractNumber}</Code>
              </Link>{" "}
              — {r.customerName} — {r.salesName}
              {r.promised ? ` — التسليم ${dayLabel(r.promised)}` : ""}
            </p>
            <FloorDecision itemId={r.id} label={`${r.what} من ${r.place}`} />
          </li>
        ))}
      </ul>
    </Section>
  );
}
