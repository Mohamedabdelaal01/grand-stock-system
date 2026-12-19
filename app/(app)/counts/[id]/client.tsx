"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { Scanner, type ScanOutcome } from "@/components/domain/scanner";
import { ToneBadge, type Tone } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { approveCountAction, scanCountAction, setCountQuantityAction, undoCountAction } from "@/app/actions/ops";
import { Field, Input, Select } from "@/components/ui/input";
import { normalizeDigits } from "@/domain/core/validation";
import { Serial } from "@/components/domain/serial";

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
                {r.unitId ? <Link href={`/units/${r.unitId}`} className="hover:underline">{r.serial ? <Serial>{r.serial}</Serial> : null}{r.name}</Link> : <>{r.serial ? <Serial>{r.serial}</Serial> : null}{r.name}</>}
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

type SheetRow = { pieceSkuId: string; name: string; model: string; piece: string; quantity: number | null };

/**
 * DECISIONS 105: a count without labels. The counter types how many of each piece they see; each
 * number is saved as soon as they leave the box (and can be changed until the session is sent).
 * A piece the list doesn't have is added from "قطعة مش في القايمة".
 */
export function QuantityCounter({ sessionId, rows, others }: { sessionId: string; rows: SheetRow[]; others: SheetRow[] }) {
  const [list, setList] = useState(rows);
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(rows.map((r) => [r.pieceSkuId, r.quantity === null ? "" : String(r.quantity)])));
  const [saved, setSaved] = useState<Record<string, number | null>>(Object.fromEntries(rows.map((r) => [r.pieceSkuId, r.quantity])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [add, setAdd] = useState("");
  const [busy, setBusy] = useState(0);

  // Each number is its own request (a fresh key per save), so two boxes saved back to back never
  // share one idempotency key.
  async function save(id: string) {
    const raw = normalizeDigits(values[id] ?? "").trim();
    if (raw === "" || Number(raw) === saved[id]) return;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) {
      setErrors((e) => ({ ...e, [id]: "اكتب رقم صحيح" }));
      return;
    }
    setBusy((b) => b + 1);
    let r: Awaited<ReturnType<typeof setCountQuantityAction>>;
    try {
      r = await setCountQuantityAction({ requestId: crypto.randomUUID(), sessionId, pieceSkuId: id, quantity: n });
    } catch {
      r = { ok: false, error: "ما اتحفظش — النت فيه مشكلة، جرّب تاني" };
    }
    setBusy((b) => b - 1);
    if (r.ok) {
      setSaved((x) => ({ ...x, [id]: n }));
      setErrors((e) => ({ ...e, [id]: "" }));
    } else setErrors((e) => ({ ...e, [id]: r.error }));
  }

  const shown = useMemo(() => {
    const f = normalizeDigits(filter).trim();
    return f ? list.filter((r) => r.name.includes(f)) : list;
  }, [list, filter]);
  const groups = useMemo(() => {
    const m = new Map<string, SheetRow[]>();
    for (const r of shown) m.set(r.model, [...(m.get(r.model) ?? []), r]);
    return [...m.entries()];
  }, [shown]);
  const remaining = others.filter((o) => !list.some((r) => r.pieceSkuId === o.pieceSkuId));
  const total = Object.values(saved).reduce<number>((n, q) => n + (q ?? 0), 0);

  return (
    <div className="space-y-4" data-testid="quantity-count">
      <p className="text-[15px] text-ink-2">اكتب عدد كل قطعة شايفها قدامك. الرقم بيتحفظ أول ما تخرج من الخانة، وتقدر تغيّره لحد ما تبعت الجرد.</p>
      <p className="text-lg font-bold" role="status" data-testid="count-total">
        اتعدّ {total} قطعة{busy ? " — بيتحفظ..." : ""}
      </p>
      <Field label="دوّر في القايمة" htmlFor="qf">
        <Input id="qf" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="اسم الموديل أو القطعة" />
      </Field>
      {groups.length === 0 ? <p className="text-ink-2">مفيش قطع بالاسم ده.</p> : null}
      {groups.map(([model, items]) => (
        <section key={model} className="rounded-[10px] border border-sand bg-surface">
          <h3 className="border-b border-sand px-3 py-2 font-bold">{model}</h3>
          <ul className="divide-y divide-sand">
            {items.map((r) => (
              <li key={r.pieceSkuId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <label htmlFor={`q-${r.pieceSkuId}`} className="min-w-0 flex-1">{r.piece}</label>
                <span className="flex items-center gap-2">
                  {saved[r.pieceSkuId] !== null && saved[r.pieceSkuId] !== undefined && String(saved[r.pieceSkuId]) === normalizeDigits(values[r.pieceSkuId] ?? "").trim() ? (
                    <span className="text-[14px] text-success">اتحفظ</span>
                  ) : null}
                  <Input
                    id={`q-${r.pieceSkuId}`}
                    data-piece={r.name}
                    value={values[r.pieceSkuId] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [r.pieceSkuId]: e.target.value }))}
                    onBlur={() => void save(r.pieceSkuId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void save(r.pieceSkuId);
                      }
                    }}
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="العدد"
                    className="w-24 text-center num"
                  />
                </span>
                {errors[r.pieceSkuId] ? <p role="alert" className="w-full text-[14px] text-danger">{errors[r.pieceSkuId]}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {remaining.length ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="قطعة مش في القايمة" htmlFor="qadd" className="mb-0 min-w-0 flex-1">
            <Select id="qadd" value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">اختار القطعة</option>
              {remaining.map((o) => (
                <option key={o.pieceSkuId} value={o.pieceSkuId}>{o.name}</option>
              ))}
            </Select>
          </Field>
          <Button
            type="button"
            disabled={!add}
            onClick={() => {
              const o = others.find((x) => x.pieceSkuId === add);
              if (!o) return;
              setList((l) => [...l, o]);
              setValues((v) => ({ ...v, [o.pieceSkuId]: "" }));
              setSaved((x) => ({ ...x, [o.pieceSkuId]: null }));
              setFilter("");
              setAdd("");
            }}
          >
            ضيفها
          </Button>
        </div>
      ) : null}
    </div>
  );
}
