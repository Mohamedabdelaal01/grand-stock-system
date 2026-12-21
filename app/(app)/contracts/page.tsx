import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { contractViews, DUE_DAYS, lateContractIds, listContracts, parseContractView, type ContractView } from "@/domain/queries/contracts";
import { contractStates } from "@/domain/contracts/readiness";
import { dayLabel } from "@/domain/contracts/dates";
import { prisma } from "@/lib/db";
import { LateBadge, expectedLabel } from "@/components/domain/contract-timeline";
import { agingReservations } from "@/domain/queries/dashboard";
import { expireOverdueFor } from "@/domain/contracts/service";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { ContractProgress } from "@/components/domain/contract-progress";
import { ContractBadge } from "@/components/domain/status-badge";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { Input } from "@/components/ui/input";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "العقود" };

const VIEW_LABELS: Record<ContractView, string> = {
  open: "المفتوحة",
  short: "ناقصة",
  ready: "كاملة وجاهزة",
  due: "المفروض تتسلّم",
  delivered: "اتسلّمت",
  cancelled: "ملغية",
  all: "الكل",
};

const VIEW_HINTS: Partial<Record<ContractView, string>> = {
  short: "عقود مفتوحة لسه فيها قطع ناقصة أو تحت التصنيع أو مستنية موافقة.",
  ready: "كل القطع اللي فاضلة متسكّنة على العقد وتقدر تتسلّم.",
  due: `ميعاد العميل عدّى أو جاي خلال ${DUE_DAYS} أيام ولسه ما اتسلّمتش — الأقرب الأول.`,
};

const EMPTY: Record<ContractView, string> = {
  open: "مفيش عقود مفتوحة",
  short: "مفيش عقود ناقصة",
  ready: "مفيش عقود كاملة مستنية تسليم",
  due: "مفيش عقود ميعادها قرّب",
  delivered: "مفيش عقود اتسلّمت",
  cancelled: "مفيش عقود ملغية",
  all: "مفيش عقود هنا",
};

type SP = { q?: string; view?: string; status?: string; branch?: string; sales?: string; aging?: string; late?: string };

function viewHref(sp: SP, view: ContractView) {
  const u = new URLSearchParams();
  if (view !== "open") u.set("view", view);
  for (const k of ["q", "branch", "sales", "aging", "late"] as const) if (sp[k]) u.set(k, sp[k]!);
  const qs = u.toString();
  return qs ? `/contracts?${qs}` : "/contracts";
}

export default async function ContractsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor();
  assertCan(actor, "contract.view");
  await expireOverdueFor(actor, actor.role === "BRANCH_MANAGER" || actor.role === "SALES" ? actor.locationId : null);
  const sp = await searchParams;
  const view = parseContractView(sp.view, sp.status);
  const late = sp.late === "1";
  const scope = { branchId: sp.branch || undefined, salesUserId: sp.sales || undefined };
  const tabs = await contractViews(actor, scope);
  const agingIds = sp.aging === "1" ? (await agingReservations(actor)).map((r) => r.contractId) : undefined;
  const lateIds = late ? await lateContractIds(actor) : undefined;
  const viewIds = view === "short" || view === "ready" || view === "due" ? tabs.ids[view] : undefined;
  const ids = [viewIds, agingIds, lateIds].reduce<string[] | undefined>((acc, x) => (!x ? acc : !acc ? x : acc.filter((id) => x.includes(id))), undefined);
  const status = view === "delivered" ? "DELIVERED" : view === "cancelled" ? "CANCELLED" : view === "all" ? (late ? "OPEN" : "ALL") : "OPEN";
  const contracts = await listContracts(actor, { q: sp.q, status, ...scope, ids, order: view === "due" ? "ids" : "newest" });
  const states = await contractStates(prisma, contracts.filter((c) => c.status === "OPEN").map((c) => c.id));
  const filtered = !!(sp.branch || sp.sales || sp.aging || late);
  const title = actor.role === "SALES" ? "عقودي" : "العقود";
  return (
    <>
      <PageHeader
        title={title}
        subtitle={filtered ? <Link href="/contracts" className="underline underline-offset-4">{sp.aging === "1" ? "حجوزات قديمة ما اتسلّمتش — " : late ? "المتأخرة عن ميعاد العميل — " : "فيه فلتر — "}اعرض الكل</Link> : undefined}
        action={can(actor, "contract.create") ? <Button asChild variant="primary"><Link href="/contracts/new">عقد جديد</Link></Button> : undefined}
      />
      <LiveSearchForm className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="رقم العقد أو اسم العميل" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        {view !== "open" ? <input type="hidden" name="view" value={view} /> : null}
        {sp.branch ? <input type="hidden" name="branch" value={sp.branch} /> : null}
        {sp.sales ? <input type="hidden" name="sales" value={sp.sales} /> : null}
        {sp.aging ? <input type="hidden" name="aging" value={sp.aging} /> : null}
        <label className="flex min-h-11 items-center gap-2 rounded-full border border-sand-2 bg-surface px-4">
          <input type="checkbox" name="late" value="1" defaultChecked={late} className="size-5" />
          متأخر
        </label>
        <Button type="submit">بحث</Button>
      </LiveSearchForm>
      <nav aria-label="نوع العقود" className="mb-3 flex flex-wrap gap-2" data-testid="contract-views">
        {(["open", "short", "ready", "due", "delivered", "cancelled", "all"] as const).map((v) => (
          <Link
            key={v}
            href={viewHref(sp, v)}
            aria-current={view === v ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[15px]",
              view === v ? "border-ink bg-ink text-surface" : "border-sand-2 bg-surface hover:border-ink-2",
            )}
          >
            {VIEW_LABELS[v]} <span className="num">{formatNumber(tabs.counts[v])}</span>
          </Link>
        ))}
      </nav>
      {VIEW_HINTS[view] ? <p className="mb-3 text-[15px] text-ink-2">{VIEW_HINTS[view]}</p> : null}
      {contracts.length === 0 ? (
        <EmptyState
          title={sp.q ? `مفيش نتيجة لـ «${sp.q}» في «${VIEW_LABELS[view]}»` : EMPTY[view]}
          hint={sp.q && view !== "all" ? "جرّب «الكل» علشان تدوّر في كل العقود." : can(actor, "contract.create") ? "سجّل أول عقد من زرار (عقد جديد)." : "العقود هتظهر هنا أول ما تتسجل."}
        />
      ) : (
        <ul className="space-y-3">
          {contracts.map((c) => (
            <li key={c.id}>
              <Link href={`/contracts/${c.id}`} className="block rounded-[10px] border border-sand bg-surface px-4 py-3 hover:border-ink-2">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    عقد <Code>{c.contractNumber}</Code> — {c.customerName}
                  </p>
                  <ContractBadge status={c.status} />
                </div>
                <p className="mb-2 text-[15px] text-ink-2">
                  {c.branch.nameAr} — {c.salesName} — {formatDate(c.createdAt)}
                </p>
                {states.get(c.id) ? (
                  <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]" data-testid="contract-dates">
                    <span><span className="text-ink-2">ميعاد التسليم: </span>{states.get(c.id)!.promised ? dayLabel(states.get(c.id)!.promised!) : "—"}</span>
                    <span><span className="text-ink-2">متوقع يكتمل: </span>{states.get(c.id)!.ready ? "جاهز للتسليم" : expectedLabel(states.get(c.id)!)}</span>
                    {states.get(c.id)!.late ? <LateBadge /> : null}
                  </p>
                ) : c.status === "DELIVERED" && c.deliveredAt ? (
                  <p className="mb-2 text-[15px]" data-testid="contract-delivered-at"><span className="text-ink-2">اتسلّم للعميل: </span>{formatDate(c.deliveredAt)}</p>
                ) : null}
                <ContractProgress pieces={c.pieces} compact />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
