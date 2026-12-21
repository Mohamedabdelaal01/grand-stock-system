import Link from "next/link";
import type { PieceProgress, Segment } from "@/domain/queries/contracts";
import { SEGMENT_AR } from "@/domain/queries/contracts";
import { ToneBadge, type Tone } from "./status-badge";
import { ModelImage } from "./model-image";
import { countdown, formatDay } from "@/lib/format";

const TONE: Record<Segment["kind"], Tone> = {
  held: "held",
  reserved: "reserved",
  ready: "free",
  production: "prod",
  delivered: "done",
  returned: "held",
  short: "damaged",
};

const PROD_AR: Record<string, string> = { NEW: "مستني المصنع يبدأ", IN_PROGRESS: "المصنع شغال فيه", READY: "جاهز في المصنع" };

export function SegmentBadge({ s }: { s: Segment }) {
  let extra = "";
  if (s.kind === "held" && s.holdExpiresAt) extra = ` — ${countdown(s.holdExpiresAt)}`;
  if (s.kind === "production") {
    extra = ` — ${PROD_AR[s.productionStatus ?? ""] ?? ""}${s.expectedReadyDate ? `، متوقع ${formatDay(s.expectedReadyDate)}` : ""}`;
  }
  return (
    <ToneBadge tone={TONE[s.kind]} className="whitespace-normal">
      {SEGMENT_AR[s.kind]} {s.qty}
      {extra}
    </ToneBadge>
  );
}

export function ContractProgress({ pieces, compact = false }: { pieces: PieceProgress[]; compact?: boolean }) {
  return (
    <ul className="space-y-2">
      {/* A piece taken off the contract (DECISIONS 113) with nothing left on it is not listed. */}
      {pieces.filter((p) => p.qtyRequired > 0 || p.segments.length > 0).map((p) => (
        <li key={p.requirementId} className={compact ? "" : "flex gap-3 rounded-[10px] border border-sand bg-surface px-3 py-2"}>
          {!compact ? <ModelImage url={p.modelImage} name={p.modelName} /> : null}
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {p.pieceName} <span className="text-ink-2">— {p.modelName} {p.finishName}</span> <span className="num">× {p.qtyRequired}</span>
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {p.segments.map((s, i) =>
                s.kind === "production" && s.productionId && !compact ? (
                  <Link key={i} href={`/production/${s.productionId}`} className="rounded-full">
                    <SegmentBadge s={s} />
                  </Link>
                ) : (
                  <SegmentBadge key={i} s={s} />
                ),
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
