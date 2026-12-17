import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { listAudit, actionLabel } from "@/domain/queries/audit";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "سجل العمليات" };

const LINK: Record<string, (id: string) => string> = {
  contract: (id) => `/contracts/${id}`,
  production_request: (id) => `/production/${id}`,
  transfer: (id) => `/transfers/${id}`,
  count_session: (id) => `/counts/${id}`,
  stock_unit: (id) => `/units/${id}`,
};

const ENTITIES: Record<string, string> = {
  contract: "العقود", reservation: "الحجوزات", production_request: "طلبات التصنيع", stock_unit: "القطع", transfer: "التحويلات",
  count_session: "الجرد", user: "المستخدمين", location: "الأماكن", settings: "الإعدادات", export: "التنزيلات",
};

function short(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 158)}…` : s;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ user?: string; entity?: string; q?: string; before?: string }> }) {
  const actor = await requireActor();
  assertCan(actor, "audit.view");
  const sp = await searchParams;
  const before = sp.before && /^\d+$/.test(sp.before) ? BigInt(sp.before) : undefined;
  const [{ rows, nextBefore }, users] = await Promise.all([
    listAudit(actor, { userId: sp.user || undefined, entity: sp.entity || undefined, q: sp.q?.trim() || undefined, before }),
    prisma.user.findMany({ orderBy: { nameAr: "asc" }, select: { id: true, nameAr: true } }),
  ]);
  const qs = (b: bigint) => new URLSearchParams({ ...(sp.user ? { user: sp.user } : {}), ...(sp.entity ? { entity: sp.entity } : {}), ...(sp.q ? { q: sp.q } : {}), before: String(b) }).toString();
  return (
    <>
      <PageHeader title="سجل العمليات" subtitle="كل حاجة اتعملت في السيستم، مين عملها وإمتى. السجل ده مبيتمسحش." />
      <LiveSearchForm className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <label htmlFor="au" className="sr-only">المستخدم</label>
        <Select id="au" name="user" defaultValue={sp.user ?? ""}>
          <option value="">كل المستخدمين</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.nameAr}</option>)}
        </Select>
        <label htmlFor="ae" className="sr-only">النوع</label>
        <Select id="ae" name="entity" defaultValue={sp.entity ?? ""}>
          <option value="">كل الأنواع</option>
          {Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <label htmlFor="aq" className="sr-only">رقم</label>
        <Input id="aq" name="q" defaultValue={sp.q ?? ""} placeholder="id أو اسم العملية" dir="ltr" className="text-start" />
        <Button type="submit">فلتر</Button>
      </LiveSearchForm>
      {rows.length === 0 ? (
        <EmptyState title="مفيش عمليات بالفلتر ده" />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => {
            const href = r.entityId ? LINK[r.entityType]?.(r.entityId) : undefined;
            return (
              <li key={String(r.id)} className="rounded-[10px] border border-sand bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>{r.actingName ? <><span className="font-bold">{r.actingName}</span> مكان </> : null}<span className="font-bold">{r.userName}</span> {actionLabel(r.action)}{href ? <> — <Link href={href} className="underline underline-offset-4">افتح</Link></> : null}</p>
                  <span className="text-[14px] text-ink-3">{formatDateTime(r.createdAt)}</span>
                </div>
                {r.after || r.before ? (
                  <details className="mt-1 text-[14px] text-ink-2">
                    <summary className="cursor-pointer">التفاصيل</summary>
                    {r.before ? <p className="mt-1">قبل: <Code className="break-all">{short(r.before)}</Code></p> : null}
                    {r.after ? <p className="mt-1">بعد: <Code className="break-all">{short(r.after)}</Code></p> : null}
                    {r.ip ? <p className="mt-1">IP: <Code>{r.ip}</Code></p> : null}
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {nextBefore ? (
        <div className="mt-4"><Button asChild><Link href={`/audit?${qs(nextBefore)}`}>أقدم</Link></Button></div>
      ) : null}
    </>
  );
}
