"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ToneBadge } from "@/components/domain/status-badge";
import { useAction } from "@/hooks/use-action";
import { saveUserPermissionsAction } from "@/app/actions/admin";
import type { PermissionRow } from "@/domain/admin/permissions";

/** Owner 2026-12-16: every task of the system with an on/off switch; another role's task asks first. */
export function PermissionsForm({ userId, rows, editable }: { userId: string; rows: PermissionRow[]; editable: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(() => new Set(rows.filter((r) => r.on).map((r) => r.action)));
  const [ask, setAsk] = useState<PermissionRow | null>(null);
  const a = useAction(saveUserPermissionsAction, {
    success: (r) => (r.changed ? "الصلاحيات اتحفظت — هتشتغل معاه من أول صفحة يفتحها" : "مفيش تغيير"),
    onSuccess: () => router.refresh(),
  });
  const groups = useMemo(() => [...new Set(rows.map((r) => r.group))], [rows]);
  const initial = useMemo(() => new Set(rows.filter((r) => r.on).map((r) => r.action)), [rows]);
  const changed = rows.filter((r) => initial.has(r.action) !== on.has(r.action)).length;

  function toggle(r: PermissionRow) {
    if (on.has(r.action)) {
      setOn((s) => new Set([...s].filter((x) => x !== r.action)));
    } else if (!r.inRole && r.warning) {
      setAsk(r);
    } else {
      setOn((s) => new Set([...s, r.action]));
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-[15px] text-ink-2">
        المهام اللي عليها <ToneBadge tone="neutral">من دوره</ToneBadge> جاية مع الدور — تقدر تقفلها له هو بس. المهام التانية تقدر تفتحها له، وهيسألك قبلها.
      </p>
      {groups.map((g) => (
        <section key={g} className="rounded-[10px] border border-sand bg-surface p-4">
          <h2 className="mb-2 font-bold">{g}</h2>
          <ul className="divide-y divide-sand">
            {rows
              .filter((r) => r.group === g)
              .map((r) => {
                const isOn = on.has(r.action);
                const id = `perm-${r.action}`;
                return (
                  <li key={r.action} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={id}>
                    <label htmlFor={id} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <span className={isOn ? "font-medium" : "text-ink-2"}>{r.label}</span>
                      {r.inRole ? <ToneBadge tone="neutral">من دوره</ToneBadge> : isOn ? <ToneBadge tone="held">زيادة عن دوره</ToneBadge> : null}
                      {r.inRole && !isOn ? <ToneBadge tone="cancelled">مقفولة له</ToneBadge> : null}
                      {r.blockedReason ? <span className="w-full text-[14px] text-ink-3">{r.blockedReason}</span> : null}
                    </label>
                    <input
                      id={id}
                      type="checkbox"
                      role="switch"
                      aria-checked={isOn}
                      className="size-6 accent-brand"
                      checked={isOn}
                      disabled={!editable || !!r.blockedReason}
                      onChange={() => toggle(r)}
                    />
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      {editable ? (
        <div className="sticky bottom-20 z-10 flex flex-wrap items-center gap-3 rounded-[10px] border border-sand bg-cream p-3 lg:bottom-4">
          <Button variant="primary" disabled={a.pending || !changed} onClick={() => a.run({ userId, on: [...on] })}>
            {a.pending ? "بيتحفظ..." : changed ? `احفظ (${changed} تغيير)` : "مفيش تغيير"}
          </Button>
          {changed ? (
            <Button variant="ghost" onClick={() => setOn(new Set(initial))}>
              رجّع زي ما كان
            </Button>
          ) : null}
          {a.error ? <p role="alert" className="text-danger">{a.error}</p> : null}
        </div>
      ) : null}
      <Dialog open={!!ask} onOpenChange={(o) => (!o ? setAsk(null) : undefined)}>
        {ask ? (
          <DialogContent title={`تفتح "${ask.label}"؟`} description={ask.warning ?? undefined}>
            <div className="flex gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  setOn((s) => new Set([...s, ask.action]));
                  setAsk(null);
                }}
              >
                أيوه افتحها
              </Button>
              <Button variant="ghost" onClick={() => setAsk(null)}>
                لأ
              </Button>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
