import Link from "next/link";
import type { RejectionRow } from "@/domain/queries/quality";
import { formatDateTime } from "@/lib/format";
import { Code } from "./page";
import { ToneBadge } from "./status-badge";

/** Read-only history of rejected pieces (B3). Photos open through the permission-checked route. */
export function RejectionList({ rows, showRequest }: { rows: RejectionRow[]; showRequest: boolean }) {
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.id} className="rounded-[10px] border border-sand bg-surface px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">
              {r.pieceName} <span className="num">× {r.qty}</span>
              {showRequest ? (
                <span className="text-ink-2">
                  {" "}
                  — {r.model} {r.finish}
                </span>
              ) : null}
            </p>
            <ToneBadge tone="damaged">{r.reasonAr}</ToneBadge>
          </div>
          {r.note ? <p className="mt-1">{r.note}</p> : null}
          <p className="mt-1 text-[14px] text-ink-2">
            {r.createdByName} — {formatDateTime(r.createdAt)}
            {showRequest ? (
              <>
                {" "}
                —{" "}
                <Link href={`/production/${r.requestId}`} className="underline underline-offset-4">
                  <Code>{r.requestCode}</Code>
                </Link>
              </>
            ) : null}
          </p>
          {r.photoIds.length ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {r.photoIds.map((pid, i) => (
                <a key={pid} href={`/api/attachments/${pid}`} target="_blank" rel="noopener" aria-label={`صورة ${i + 1}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/attachments/${pid}`} alt={`صورة ${i + 1} — ${r.pieceName}`} className="size-20 rounded-[10px] border border-sand object-cover" />
                </a>
              ))}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
