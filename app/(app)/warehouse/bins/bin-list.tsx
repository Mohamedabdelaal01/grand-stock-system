"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Code } from "@/components/domain/page";
import { ToneBadge } from "@/components/domain/status-badge";
import { Serial } from "@/components/domain/serial";
import { useAction } from "@/hooks/use-action";
import { setUnitsBinAction } from "@/app/actions/ops";

interface BinUnit {
  id: string;
  serial: string;
  name: string;
  status: string;
  commitment: string;
  contract: { id: string; contractNumber: string; branchName: string } | null;
  parts: { id: string; note: string }[];
}

const NONE = "__none";

/** Pieces of one bay; tick some and move them to another bay in one step. */
export function BinList({ bin, units, bins, canMove }: { bin: string | null; units: BinUnit[]; bins: string[]; canMove: boolean }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [to, setTo] = useState("");
  const a = useAction(setUnitsBinAction, {
    success: (r) => (r.bin ? `اتنقلت لـ ${r.bin}` : "اتشال مكانها"),
    onSuccess: () => {
      setPicked([]);
      router.refresh();
    },
  });
  const all = picked.length === units.length;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const targets = bins.filter((b) => b !== bin);
  return (
    <div className="space-y-3">
      {canMove ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-sand bg-surface p-3" data-testid="bin-move">
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-5 accent-ink" checked={all} onChange={() => setPicked(all ? [] : units.map((u) => u.id))} />
            الكل
          </label>
          <span className="text-ink-2">اختارت {picked.length}</span>
          <Select aria-label="انقلها لـ" value={to} onChange={(e) => setTo(e.target.value)} className="w-40">
            <option value="">انقلها لـ…</option>
            {targets.map((b) => <option key={b} value={b}>{b}</option>)}
            {bin ? <option value={NONE}>من غير مكان</option> : null}
          </Select>
          <Button variant="primary" disabled={!picked.length || !to || a.pending} onClick={() => a.run({ unitIds: picked, bin: to === NONE ? null : to })}>
            {a.pending ? "بيتنقل..." : "انقل"}
          </Button>
        </div>
      ) : null}
      <ul className="space-y-1" data-testid="bin-units">
        {units.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-sand bg-surface px-3 py-2">
            {canMove ? (
              <input type="checkbox" aria-label={`اختار ${u.name}`} className="size-5 accent-ink" checked={picked.includes(u.id)} onChange={() => toggle(u.id)} />
            ) : null}
            <Link href={`/units/${u.id}`} className="font-medium underline-offset-4 hover:underline">
              <Serial>{u.serial}</Serial>{u.name}
            </Link>
            {u.status === "DAMAGED" ? <ToneBadge tone="damaged">تالفة</ToneBadge> : null}
            {u.contract ? (
              <ToneBadge tone={u.commitment === "RESERVED" ? "reserved" : "held"}>
                عقد <Code>{u.contract.contractNumber}</Code> — {u.contract.branchName}
              </ToneBadge>
            ) : null}
            {u.parts.length ? <ToneBadge tone="damaged">ناقص: {u.parts.map((p) => p.note).join("، ")}</ToneBadge> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
