import Link from "next/link";
import type { MaintenanceReason, MaintenanceStatus } from "@/lib/generated/prisma/enums";
import { MAINTENANCE_REASON_AR, MAINTENANCE_STATUS_AR } from "@/domain/maintenance/labels";
import { ToneBadge, type Tone } from "./status-badge";
import { Code } from "./page";
import { formatDateTime, formatDay } from "@/lib/format";

export const MAINTENANCE_TONE: Record<MaintenanceStatus, Tone> = { OPEN: "held", SCHEDULED: "prod", DONE: "done", CANCELLED: "cancelled" };

export function MaintenanceBadge({ status }: { status: MaintenanceStatus }) {
  return <ToneBadge tone={MAINTENANCE_TONE[status]}>{MAINTENANCE_STATUS_AR[status]}</ToneBadge>;
}

/** One maintenance request in a list (DECISIONS 114). */
export function MaintenanceCard({
  m,
}: {
  m: {
    id: string;
    code: string;
    status: MaintenanceStatus;
    reason: MaintenanceReason;
    problem: string;
    technician: string | null;
    visitDate: Date | null;
    createdAt: Date;
    contract: { contractNumber: string; customerName: string };
    branch: { nameAr: string };
    pieces: { label: string; qty: number }[];
  };
}) {
  return (
    <Link href={`/maintenance/${m.id}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-2 hover:border-ink-2" data-testid="maintenance-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          <Code>{m.code}</Code> — عقد <Code>{m.contract.contractNumber}</Code> — {m.contract.customerName}
        </span>
        <MaintenanceBadge status={m.status} />
      </div>
      <p className="text-[15px]">
        {m.pieces.map((p) => `${p.label}${p.qty > 1 ? ` × ${p.qty}` : ""}`).join("، ")}
      </p>
      <p className="text-[15px] text-ink-2">
        {MAINTENANCE_REASON_AR[m.reason]}: {m.problem}
      </p>
      <p className="text-[14px] text-ink-2">
        {m.branch.nameAr} — {formatDateTime(m.createdAt)}
        {m.status === "SCHEDULED" && m.visitDate ? (
          <>
            {" "}— <b className="text-ink">{m.technician}</b> يوم <span className="num">{formatDay(m.visitDate)}</span>
          </>
        ) : null}
      </p>
    </Link>
  );
}
