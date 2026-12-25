import { ToneBadge } from "./status-badge";
import { dayLabel } from "@/domain/contracts/dates";
import type { ContractState } from "@/domain/contracts/readiness";

/** Follow-up 03: "متأخر عن ميعاد العميل" — expected complete date after the promised date. */
export function LateBadge() {
  return <ToneBadge tone="damaged">متأخر عن ميعاد العميل</ToneBadge>;
}

/** The expected complete date as shown in lists and on the contract. */
export function expectedLabel(s: Pick<ContractState, "expectedComplete" | "expectedUnknown" | "owed">): string {
  if (!s.owed) return "—";
  if (s.expectedUnknown) return "لسه مستني تاريخ من المصنع";
  return s.expectedComplete ? dayLabel(s.expectedComplete) : "—";
}

/** B + D1: promised date, expected complete date, late badge, and what the contract waits for. */
export function ContractTimeline({ s, action }: { s: ContractState; action?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-sand bg-surface px-4 py-3" data-testid="contract-timeline">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-1 sm:grid-cols-2 sm:gap-x-6">
          <p>
            <span className="text-ink-2">ميعاد التسليم للعميل: </span>
            <span className="font-medium">{s.promised ? dayLabel(s.promised) : "مش متسجل"}</span>
          </p>
          <p>
            <span className="text-ink-2">متوقع يكتمل: </span>
            <span className="font-medium">{expectedLabel(s)}</span>
          </p>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {s.late ? <LateBadge /> : null}
          {s.ready ? <ToneBadge tone="free">جاهز للتسليم</ToneBadge> : null}
          {action}
        </span>
      </div>
      {!s.ready && s.waits.length && (s.owed || s.floorWaiting) ? (
        <ul className="mt-2 space-y-1 border-t border-sand pt-2 text-[15px]">
          {s.waits.map((w) => (
            <li key={w}>• {w}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
