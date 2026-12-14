import Link from "next/link";
import { Code } from "./page";
import { ProductionBadge, PurposeBadge, ReworkBadge, UrgentBadge } from "./status-badge";
import { formatDate, formatDay } from "@/lib/format";
import type { listProduction } from "@/domain/queries/production";

type Row = Awaited<ReturnType<typeof listProduction>>[number];

export function ProductionRow({ r, chip }: { r: Row; chip?: React.ReactNode }) {
  return (
    <Link href={`/production/${r.id}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">
          {r.variant.model.nameAr} — {r.variant.finish.nameAr}
        </p>
        <span className="flex flex-wrap gap-1.5">
          {chip}
          {r.priority === "URGENT" ? <UrgentBadge /> : null}
          {r.reworkCount > 0 ? <ReworkBadge count={r.reworkCount} /> : null}
          <ProductionBadge status={r.status} />
        </span>
      </div>
      <p className="text-[15px]">{r.lines.filter((l) => l.qty > 0).map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty}`).join("، ")}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink-2">
        <Code>{r.code}</Code>
        <span>{r.branch.nameAr}</span>
        <span>{r.division.nameAr}</span>
        <PurposeBadge purpose={r.purpose} contractNumber={r.contract?.contractNumber} />
        <span>{formatDate(r.createdAt)}</span>
        {r.neededBy ? <span>محتاجه {formatDay(r.neededBy)}</span> : null}
        {r.expectedReadyDate ? <span>المصنع متوقع {formatDay(r.expectedReadyDate)}</span> : null}
      </div>
    </Link>
  );
}
