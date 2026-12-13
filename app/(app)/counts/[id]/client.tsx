"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { ToneBadge, type Tone } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { approveCountAction, scanCountAction, undoCountAction } from "@/app/actions/ops";

export function CountScanner({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const onScan = useCallback(
    async (scan: string): Promise<ScanOutcome> => {
      const r = await scanCountAction({ requestId: crypto.randomUUID(), sessionId, scan });
      if (!r.ok) return { ok: false, message: r.error };
      router.refresh();
      return { ok: r.data.known, message: r.data.known ? `اتعدّت ${r.data.serial}` : `${r.data.serial}: كود مش متسجل (اتسجل للمراجعة)`, detail: `${r.data.label} — الإجمالي ${r.data.total}` };
    },
    [sessionId, router],
  );
  return <Scanner onScan={onScan} />;
}

export function UndoEntry({ entryId }: { entryId: string }) {
  const router = useRouter();
  const a = useAction(undoCountAction, { success: "اتلغت المسحة", onSuccess: () => router.refresh() });
  return (
    <Button variant="ghost" size="sm" disabled={a.pending} onClick={() => a.run({ entryId })}>
      <Undo2 className="size-4" aria-hidden /> تراجع
    </Button>
  );
}

type Row = { id: string; kind: string; kindLabel: string; tone: Tone; hint: string; serial: string; name: string; unitId: string | null; location: string | null };

export function ApproveVariances({ sessionId, rows, mayApprove }: { sessionId: string; rows: Row[]; mayApprove: boolean }) {
  const [ignore, setIgnore] = useState<Set<string>>(new Set());
  const a = useAction(approveCountAction, { success: (r) => `اتعتمد الجرد — اتعدّل ${r.adjusted} قطعة` });
  const adjust = rows.filter((r) => r.kind !== "UNKNOWN_LABEL" && !ignore.has(r.id)).length;
  return (
    <div>
      <ul className="mb-4 space-y-1">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
            <div className="min-w-0">
              <p>
                {r.unitId ? <Link href={`/units/${r.unitId}`} className="hover:underline"><bdi dir="ltr" className="font-mono">{r.serial}</bdi> {r.name}</Link> : <bdi dir="ltr" className="font-mono">{r.serial}</bdi>}
                {r.location ? <span className="text-ink-2"> — مسجلة في {r.location}</span> : null}
              </p>
              <p className="text-[14px] text-ink-3">{r.hint}</p>
            </div>
            <span className="flex items-center gap-3">
              <ToneBadge tone={r.tone}>{r.kindLabel}</ToneBadge>
              {mayApprove && r.kind !== "UNKNOWN_LABEL" ? (
                <label className="flex items-center gap-1 text-[15px]">
                  <input
                    type="checkbox"
                    className="size-5 accent-ink"
                    checked={ignore.has(r.id)}
                    onChange={(e) => setIgnore((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })}
                  />
                  تجاهل
                </label>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {mayApprove ? (
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ sessionId, ignore: [...ignore] })}>
          {a.pending ? "بيتعتمد..." : adjust ? `اعتمد وعدّل ${adjust} قطعة` : "اعتمد الجرد"}
        </Button>
      ) : null}
    </div>
  );
}
