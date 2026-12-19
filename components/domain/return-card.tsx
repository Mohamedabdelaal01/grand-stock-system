import Link from "next/link";
import type { ReturnView } from "@/domain/queries/returns";
import { formatDateTime } from "@/lib/format";
import { Code } from "./page";
import { ToneBadge } from "./status-badge";
import { Serial } from "@/components/domain/serial";

/** One customer return with its pieces (C6). Customer data is absent for the factory. */
export function ReturnCard({ r, link = true }: { r: ReturnView; link?: boolean }) {
  return (
    <div className="rounded-[10px] border border-sand bg-surface px-3 py-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">
          {link ? (
            <Link href={`/returns/${r.id}`} className="underline-offset-4 hover:underline">
              <Code>{r.code}</Code>
            </Link>
          ) : (
            <Code>{r.code}</Code>
          )}
          {r.contract ? (
            <>
              {" "}— عقد <Code>{r.contract.contractNumber}</Code>
            </>
          ) : null}
        </p>
        <ToneBadge tone={r.status === "PENDING_DECISION" ? "held" : "done"}>{r.decisionAr ?? r.statusAr}</ToneBadge>
      </div>
      <p className="text-[14px] text-ink-2">
        {r.recordedByName} — اتستلم في {r.receivedAt} — {formatDateTime(r.createdAt)}
      </p>
      <ul className="mt-2 space-y-2">
        {r.items.map((i) => (
          <li key={i.id} className="border-t border-sand pt-2">
            <p>
              {i.serial ? (
                <Link href={`/units/${i.unitId}`} className="underline-offset-4 hover:underline">
                  {i.piece} {i.model} {i.finish}
                </Link>
              ) : (
                <>
                  {i.piece} {i.model} {i.finish}
                </>
              )}{" "}
              {i.serial ? <Serial className="text-ink-2" after={false}>{i.serial}</Serial> : null}
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <ToneBadge tone={i.condition === "GOOD" ? "free" : "damaged"}>{i.conditionAr}</ToneBadge>
              <ToneBadge tone="neutral">{i.reasonAr}</ToneBadge>
            </div>
            {i.note ? <p className="mt-1">{i.note}</p> : null}
            {i.photoIds.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {i.photoIds.map((pid, n) => (
                  <a key={pid} href={`/api/attachments/${pid}`} target="_blank" rel="noopener" aria-label={`صورة ${n + 1} — ${i.piece}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/attachments/${pid}`} alt={`صورة ${n + 1} — ${i.piece}`} className="size-20 rounded-[10px] border border-sand object-cover" />
                  </a>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {r.decision ? (
        <p className="mt-2 text-[15px]">
          <span className="font-medium">{r.decisionAr}</span> — {r.decisionNote}
          <span className="text-ink-2">
            {" "}({r.decidedByName}{r.decidedAt ? ` — ${formatDateTime(r.decidedAt)}` : ""})
          </span>
        </p>
      ) : null}
    </div>
  );
}
