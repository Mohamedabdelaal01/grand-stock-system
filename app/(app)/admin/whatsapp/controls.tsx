"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { resendDeliveryAction, setWhatsappAllowedAction, syncTemplatesAction } from "@/app/actions/notifications";
import { Input } from "@/components/ui/input";
import { ROLE_AR } from "@/lib/permissions";
import type { Role } from "@/lib/generated/prisma/enums";
import { cn } from "@/lib/utils";

export function ResendButton({ id }: { id: string }) {
  const router = useRouter();
  const a = useAction(resendDeliveryAction, { success: "اترجعت للطابور", onSuccess: () => router.refresh() });
  return (
    <>
      <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => a.run({ deliveryId: id })}>{a.pending ? "..." : "إعادة إرسال"}</Button>
      {a.error ? <span role="alert" className="block text-[13px] text-danger">{a.error}</span> : null}
    </>
  );
}

export function SyncTemplatesButton() {
  const router = useRouter();
  const [reasons, setReasons] = useState<string[]>([]);
  const a = useAction(syncTemplatesAction, {
    success: (r) => (r.ok ? `اتزامن — ${r.report.created.length} قالب جديد${r.report.errors.length ? `، ${r.report.errors.length} فيهم مشكلة` : ""}` : "المزامنة اترفضت — شوف السبب"),
    onSuccess: (r) => {
      setReasons(r.ok ? [] : r.reasons);
      router.refresh();
    },
  });
  return (
    <div className="text-end">
      <Button size="sm" variant="secondary" disabled={a.pending} onClick={() => a.run({})}>{a.pending ? "بيزامن..." : "زامن القوالب"}</Button>
      {reasons.length ? <ul role="alert" className="mt-2 space-y-1 text-start text-[14px] text-danger">{reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
      {a.error ? <p role="alert" className="mt-2 text-[14px] text-danger">{a.error}</p> : null}
    </div>
  );
}

type Recipient = { id: string; nameAr: string; role: Role; place: string | null; phone: string; whatsappPhone: string | null; allowed: boolean; stoppedByThem: boolean; phoneValid: boolean };

/** Owner 2026-12-17: ADMIN's switch per account — who gets WhatsApp, and on which number. */
export function RecipientList({ users }: { users: Recipient[] }) {
  const [q, setQ] = useState("");
  const shown = users.filter((u) => !q.trim() || u.nameAr.includes(q.trim()) || (u.place ?? "").includes(q.trim()) || ROLE_AR[u.role].includes(q.trim()));
  return (
    <div>
      <label htmlFor="wa-who" className="sr-only">دوّر على حساب</label>
      <Input id="wa-who" value={q} onChange={(e) => setQ(e.target.value)} placeholder="دوّر بالاسم أو الفرع أو الدور" className="mb-2" />
      <ul className="rounded-[10px] border border-sand bg-surface text-[15px]" data-testid="wa-recipients">
        {shown.map((u) => <RecipientRow key={u.id} u={u} />)}
        {shown.length ? null : <li className="px-4 py-3 text-ink-2">مفيش حساب بالاسم ده</li>}
      </ul>
    </div>
  );
}

function RecipientRow({ u }: { u: Recipient }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(u.whatsappPhone ?? "");
  const a = useAction(setWhatsappAllowedAction, {
    success: (r) => (r.allowed ? (r.stoppedByThem ? "اتشغّل — بس هو موقّفها بنفسه" : "اتشغّل") : "اتقفل"),
    onSuccess: () => {
      setEditing(false);
      router.refresh();
    },
  });
  return (
    <li className="border-b border-sand px-4 py-2 last:border-b-0" data-wa-user={u.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{u.nameAr}</p>
          <p className="text-[14px] text-ink-2">
            {ROLE_AR[u.role]}{u.place && !u.nameAr.includes(u.place) ? ` — ${u.place}` : ""} — <bdi dir="ltr" className="num">{u.whatsappPhone ?? u.phone}</bdi>
            {u.allowed && u.stoppedByThem ? <span className="text-danger"> — وقّفها بنفسه</span> : null}
            {u.allowed && !u.phoneValid ? <span className="text-danger"> — الرقم مش صحيح</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="text-[14px] underline underline-offset-4" onClick={() => setEditing((x) => !x)}>الرقم</button>
          <button
            type="button"
            role="switch"
            aria-checked={u.allowed}
            aria-label={`يستلم واتساب: ${u.nameAr}`}
            disabled={a.pending}
            onClick={() => a.run({ userId: u.id, allowed: !u.allowed })}
            className={cn("relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50", u.allowed ? "border-success bg-success" : "border-ink-3 bg-band")}
          >
            <span className={cn("absolute top-0.5 size-5 rounded-full bg-surface shadow transition-all", u.allowed ? "start-6" : "start-0.5")} />
          </button>
        </div>
      </div>
      {editing ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            a.run({ userId: u.id, allowed: u.allowed, whatsappPhone: phone.trim() });
          }}
        >
          <label className="grid flex-1 gap-1 text-[14px]">
            <span className="text-ink-2">رقم الواتساب (فاضي = رقم الحساب <bdi dir="ltr" className="num">{u.phone}</bdi>)</span>
            <Input dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={a.pending}>احفظ</Button>
        </form>
      ) : null}
      {a.error ? <p role="alert" className="mt-1 text-[14px] text-danger">{a.fieldErrors.whatsappPhone ?? a.error}</p> : null}
    </li>
  );
}
