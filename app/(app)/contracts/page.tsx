import Link from "next/link";
import { requireActor } from "@/lib/auth/session";
import { assertCan, can } from "@/lib/permissions";
import { contractViews, DUE_DAYS, listContracts, parseContractView, waitingApprovalIds, type ContractView } from "@/domain/queries/contracts";
import { contractStates } from "@/domain/contracts/readiness";
import { dayLabel } from "@/domain/contracts/dates";
import { prisma } from "@/lib/db";
import { contractStep, readyShare } from "@/domain/contracts/step";
import { LateBadge, expectedLabel } from "@/components/domain/contract-timeline";
import { ReadyBar, StepLine } from "@/components/domain/contract-step";
import { agingReservations } from "@/domain/queries/dashboard";
import { expireOverdueFor } from "@/domain/contracts/service";
import { EmptyState, PageHeader, Code } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { LiveSearchForm } from "@/components/domain/live-search-form";
import { Input } from "@/components/ui/input";
import { formatDate, formatNumber } from "@/lib/format";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export const metadata = { title: "العقود" };

const VIEW_LABELS: Record<ContractView, string> = {
  open: "المفتوحة",
  short: "ناقصة",
  ready: "جاهزة للتسليم",
  due: "ميعادها قرّب",
  delivered: "اتسلّمت",
  cancelled: "ملغية",
  all: "الكل",
};

const VIEW_HINTS: Partial<Record<ContractView, string>> = {
  short: "عقود مفتوحة لسه فيها قطع ناقصة أو تحت التصنيع أو مستنية موافقة.",
  ready: "كل القطع اللي فاضلة متسكّنة على العقد وتقدر تتسلّم.",
  due: `ميعاد العميل عدّى أو جاي خلال ${DUE_DAYS} أيام ولسه ما اتسلّمتش — الأقرب الأول.`,
};

/** Used every day: always in sight. The rest is behind «أكتر» (DECISIONS 123). */
const MAIN_VIEWS = ["open", "ready", "due", "short"] as const satisfies readonly ContractView[];
const MORE_VIEWS = ["delivered", "cancelled", "all"] as const satisfies readonly ContractView[];

const EMPTY: Record<ContractView, string> = {
  open: "مفيش عقود مفتوحة",
  short: "مفيش عقود ناقصة",
  ready: "مفيش عقود كاملة مستنية تسليم",
  due: "مفيش عقود ميعادها قرّب",
  delivered: "مفيش عقود اتسلّمت",
  cancelled: "مفيش عقود ملغية",
  all: "مفيش عقود هنا",
};

type SP = { q?: string; view?: string; status?: string; branch?: string; sales?: string; aging?: string; late?: string; waiting?: string };

function viewHref(sp: SP, view: ContractView) {
  const u = new URLSearchParams();
  if (view !== "open") u.set("view", view);
  for (const k of ["q", "branch", "sales"] as const) if (sp[k]) u.set(k, sp[k]!);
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
  const lateIds = late ? tabs.ids.late : undefined;
  const waitingIds = sp.waiting === "1" ? await waitingApprovalIds(actor) : undefined;
  const viewIds = view === "short" || view === "ready" || view === "due" ? tabs.ids[view] : undefined;
  const ids = [viewIds, agingIds, lateIds, waitingIds].reduce<string[] | undefined>((acc, x) => (!x ? acc : !acc ? x : acc.filter((id) => x.includes(id))), undefined);
  const status = view === "delivered" ? "DELIVERED" : view === "cancelled" ? "CANCELLED" : view === "all" ? (late || waitingIds ? "OPEN" : "ALL") : "OPEN";
  const contracts = await listContracts(actor, { q: sp.q, status, ...scope, ids, order: view === "due" ? "ids" : "newest" });
  const states = await contractStates(prisma, contracts.filter((c) => c.status === "OPEN").map((c) => c.id));
  const filtered = !!(sp.branch || sp.sales || sp.aging || waitingIds);
  // One pressed chip at a time: «هتتأخر» is a list of its own.
  const chip = (href: string, label: string, n: number, on: boolean, bad = false) => (
    <Link
      key={label}
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn(
        "inline-flex min-h-12 items-center gap-2 rounded-full border px-4 text-[16px]",
        on ? "border-ink bg-ink text-surface" : bad && n ? "border-danger bg-surface text-danger hover:border-ink-2" : "border-sand-2 bg-surface hover:border-ink-2",
      )}
    >
      {label} <span className="num">{formatNumber(n)}</span>
    </Link>
  );
  const lateHref = viewHref(sp, "open");
  const inMore = (MORE_VIEWS as readonly ContractView[]).includes(view);
  const title = actor.role === "SALES" ? "عقودي" : "العقود";
  return (
    <>
      <PageHeader
        title={title}
        subtitle={filtered ? <Link href="/contracts" className="underline underline-offset-4">{sp.aging === "1" ? "حجوزات قديمة ما اتسلّمتش — " : waitingIds ? "المستنية موافقة بس — " : "فيه فلتر — "}اعرض الكل</Link> : undefined}
        action={can(actor, "contract.create") ? <Button asChild variant="primary"><Link href="/contracts/new">عقد جديد</Link></Button> : undefined}
      />
      <LiveSearchForm className="mb-4 flex flex-wrap gap-2">
        <Input name="q" defaultValue={sp.q ?? ""} placeholder="رقم العقد أو اسم العميل" className="min-w-0 flex-1 basis-56" aria-label="بحث" />
        {view !== "open" ? <input type="hidden" name="view" value={view} /> : null}
        {sp.branch ? <input type="hidden" name="branch" value={sp.branch} /> : null}
        {sp.sales ? <input type="hidden" name="sales" value={sp.sales} /> : null}
        {sp.aging ? <input type="hidden" name="aging" value={sp.aging} /> : null}
        {late ? <input type="hidden" name="late" value="1" /> : null}
        {waitingIds ? <input type="hidden" name="waiting" value="1" /> : null}
        <Button type="submit">بحث</Button>
      </LiveSearchForm>
      <nav aria-label="نوع العقود" className="mb-3 flex flex-wrap gap-2" data-testid="contract-views">
        {MAIN_VIEWS.map((v) => chip(viewHref(sp, v), VIEW_LABELS[v], tabs.counts[v], !late && view === v))}
        {tabs.ids.late.length || late ? chip(`${lateHref}${lateHref.includes("?") ? "&" : "?"}late=1`, "هتتأخر", tabs.ids.late.length, late, true) : null}
        <details open={inMore} className="group open:w-full">
          <summary className="inline-flex min-h-12 cursor-pointer list-none items-center gap-1 rounded-full px-3 text-[16px] text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
            أكتر <ChevronDown aria-hidden className="size-5 transition-transform group-open:rotate-180" />
          </summary>
          <span className="mt-1 flex flex-wrap gap-2">{MORE_VIEWS.map((v) => chip(viewHref(sp, v), VIEW_LABELS[v], tabs.counts[v], view === v))}</span>
        </details>
      </nav>
      {late || VIEW_HINTS[view] ? <p className="mb-3 text-[15px] text-ink-2">{late ? "متوقع تكمل بعد الميعاد اللي العميل واخده." : VIEW_HINTS[view]}</p> : null}
      {contracts.length === 0 ? (
        <EmptyState
          title={sp.q ? `مفيش نتيجة لـ «${sp.q}» في «${VIEW_LABELS[view]}»` : EMPTY[view]}
          hint={sp.q && view !== "all" ? "جرّب «الكل» علشان تدوّر في كل العقود." : can(actor, "contract.create") ? "سجّل أول عقد من زرار (عقد جديد)." : "العقود هتظهر هنا أول ما تتسجل."}
        />
      ) : (
        <ul className="space-y-3">
          {contracts.map((c) => {
            const state = states.get(c.id) ?? null;
            const step = contractStep({ ...c, state });
            return (
              <li key={c.id}>
                <Link href={`/contracts/${c.id}`} className="block rounded-[10px] border border-sand bg-surface px-3 py-3 hover:border-ink-2 sm:px-4">
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-[18px] font-bold">{c.customerName}</p>
                    <p className="text-[15px] text-ink-2">
                      عقد <Code>{c.contractNumber}</Code>
                    </p>
                  </div>
                  <StepLine step={step} note={c.status === "DELIVERED" && c.deliveredAt ? formatDate(c.deliveredAt) : undefined} />
                  {state ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2 sm:gap-4">
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]" data-testid="contract-dates">
                        <span><span className="text-ink-2">ميعاد التسليم: </span>{state.promised ? dayLabel(state.promised) : "—"}</span>
                        {state.ready ? null : <span><span className="text-ink-2">متوقع يكتمل: </span>{expectedLabel(state)}</span>}
                        {state.late ? <LateBadge /> : null}
                      </p>
                      {state.ready ? null : <ReadyBar {...readyShare(state)} />}
                    </div>
                  ) : null}
                  <p className="mt-2 text-[14px] text-ink-2">
                    {actor.role === "SALES" ? null : <>{c.branch.nameAr} — {c.salesName} — </>}اتكتب {formatDate(c.createdAt)}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
