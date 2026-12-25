import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { actsAs, can, canUseInbox } from "@/lib/permissions";
import { labelsEnabled } from "@/domain/core/settings";
import { cairoToday } from "@/domain/contracts/dates";
import { outsideOnTheWay, factoryOutsideItems } from "@/domain/contracts/outside";
import { supplierFollowUp } from "@/domain/production/supplier-follow-up";
import { stockLevels } from "@/domain/production/restock";
import { pendingSignups } from "@/domain/admin/signup";
import { getBackupStatus } from "@/domain/backup/status";
import type { IconName } from "@/lib/nav";
import { floorRequestsAwaiting } from "@/domain/contracts/outside";
import { borrowsAwaitingApproval, transfersAwaitingApproval } from "./ops";
import { contractViews, deliverableContracts, waitingApprovalIds } from "./contracts";
import { factorySheet } from "./production";
import { inboxItems } from "./inbox";
import { openMissingPartsCount } from "./places";
import { whatsappProblems } from "./whatsapp";

/**
 * Owner 2026-12-22 (DECISIONS 123): every role opens on the same simple page. `todo` = waiting for
 * this person to act (what the red-hot counter on «الرئيسية» adds up); `watch` = worth a look, nobody
 * is waiting on him. Each line says in plain words what to do and opens the page that does it.
 * Everything is read through the same scoped queries the pages use (R14); nothing here writes.
 */
export interface HomeTask {
  key: string;
  title: string;
  hint: string;
  count: number;
  href: string;
  icon: IconName;
  /** Past its day: shown in red, first. */
  late?: boolean;
}

const some = (t: HomeTask) => t.count > 0;
const parts = (...xs: [number, string][]) => xs.filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}`).join("، ");

export async function homeTodo(actor: Actor): Promise<HomeTask[]> {
  const groups = await Promise.all([
    can(actor, "transfer.approve") || can(actor, "borrow.decide") ? ceoTodo(actor) : [],
    canUseInbox(actor) ? branchTodo(actor) : [],
    isWarehouse(actor) ? warehouseTodo(actor) : [],
    isFactory(actor) ? factoryTodo(actor) : [],
    can(actor, "count.scan") ? counterTodo(actor) : [],
    can(actor, "count.approve") ? countApprovals(actor) : [],
    actor.role === "SALES" ? salesTodo(actor) : [],
    can(actor, "admin.users") ? adminTodo(actor) : [],
  ]);
  const seen = new Set<string>();
  return groups
    .flat()
    .filter((t) => some(t) && !seen.has(t.key) && !!seen.add(t.key))
    .sort((a, b) => Number(!!b.late) - Number(!!a.late));
}

export const todoCount = (tasks: HomeTask[]) => tasks.reduce((n, t) => n + t.count, 0);

const isWarehouse = (a: Actor) => a.role === "WAREHOUSE_MANAGER" || actsAs(a, "production.receive", "WAREHOUSE_MANAGER");
const isFactory = (a: Actor) => a.role === "FACTORY_MANAGER" || actsAs(a, "production.advance", "FACTORY_MANAGER");

async function salesTodo(actor: Actor): Promise<HomeTask[]> {
  const v = await contractViews(actor);
  return [{ key: "ready", title: "عقود جاهزة للتسليم", hint: "كلّم العميل واتفق معاه يستلم", count: v.counts.ready, href: "/contracts?view=ready", icon: "phone" }];
}

async function branchTodo(actor: Actor): Promise<HomeTask[]> {
  const [i, deliver] = await Promise.all([
    inboxItems(actor.id, actor.locationId!),
    actsAs(actor, "delivery.deliver", "BRANCH_MANAGER") ? deliverableContracts(actor) : Promise.resolve([]),
  ]);
  return [
    { key: "holds", title: "عقود مستنية موافقتك", hint: "راجع القطع ودوس «وافق» أو «ارفض»", count: i.holds.length + i.far.length, href: i.holds.length ? "/inbox#holds" : "/inbox#far", icon: "check" },
    { key: "returns", title: "مرتجعات محتاجة قرارك", hint: "العميل ياخد بديل ولا لأ؟", count: i.returns.length, href: "/inbox#returns", icon: "undo" },
    { key: "shortages", title: "نواقص لسه ما راحتش المصنع", hint: "دوس «ابعت النواقص للمصنع»", count: i.shortages.length, href: "/inbox#shortages", icon: "factory" },
    { key: "offers", title: "قطع فضيت وتنفع لعقودك", hint: "خدها للعقد بدل ما تستنى المصنع", count: i.offers.length, href: "/inbox#offers", icon: "sofa" },
    { key: "transfers-in", title: "قطع في الطريق لفرعك", hint: "لما توصل افتحها ودوس «استلمت»", count: i.transfers.length, href: "/inbox#transfers", icon: "truck" },
    { key: "deliver-own", title: "قطع يستلمها العميل من معرضك", hint: "لما العميل ييجي، سلّمها له وعلّم عليها", count: deliver.length, href: "/deliver", icon: "truck" },
    { key: "signups", title: "سيلز جديد عايز يدخل السيستم", hint: "تعرفه؟ وافق عليه", count: i.signups.length, href: "/inbox#signups", icon: "users" },
  ];
}

async function warehouseTodo(actor: Actor): Promise<HomeTask[]> {
  const [requests, transfersIn, outside, deliver, drafts, labels] = await Promise.all([
    prisma.productionRequest.groupBy({ by: ["divisionId"], where: { status: "READY" }, _count: { _all: true } }),
    prisma.transfer.count({ where: { status: "DISPATCHED", toLocation: { type: "WAREHOUSE" } } }),
    outsideOnTheWay(actor),
    can(actor, "delivery.deliver") ? deliverableContracts(actor) : Promise.resolve([]),
    // Accepted by the CEO (or never needed it) and still standing in the warehouse.
    prisma.transfer.count({ where: { status: "DRAFT", fromLocation: { type: "WAREHOUSE" }, OR: [{ needsAcceptance: false }, { acceptedAt: { not: null } }] } }),
    labelsEnabled(prisma).then((on) => (on ? prisma.labelQueue.count({ where: { printedAt: null } }) : 0)),
  ]);
  const made = requests.reduce((n, r) => n + r._count._all, 0);
  const special = outside.filter((o) => o.finished).length;
  return [
    {
      key: "receive",
      title: "بضاعة جاهزة تستلمها",
      hint: parts([made, "من المصنع والموردين"], [special, "تصنيع خاص"], [transfersIn, "من الفروع"]),
      count: made + special + transfersIn,
      href: "/warehouse",
      icon: "inbox",
    },
    { key: "deliver", title: "عقود جاهزة تسلّمها", hint: "العقد كامل عندك: اختاره وعلّم على كل قطعة وهي خارجة", count: deliver.length, href: "/deliver", icon: "truck" },
    { key: "dispatch", title: "تحويلات لازم تبعتها", hint: "حمّل القطع ودوس «ابعت»", count: drafts, href: "/transfers", icon: "truck" },
    { key: "labels", title: "ملصقات مستنية طباعة", hint: "اطبعها والزقها على القطع", count: labels, href: "/labels", icon: "printer" },
  ];
}

async function factoryTodo(actor: Actor): Promise<HomeTask[]> {
  const today = cairoToday();
  const [rows, follow, outside] = await Promise.all([factorySheet(actor, null, 0), supplierFollowUp(actor), factoryOutsideItems(actor, null)]);
  const open = rows.filter((r) => r.status === "NEW" || r.status === "IN_PROGRESS");
  // Far contracts have a day to start on (`startOn`): not waiting before it.
  const start = open.filter((r) => r.status === "NEW" && !r.startOn);
  const passed = open.filter((r) => r.status === "IN_PROGRESS" && r.expected && r.expected < today);
  const special = outside.filter((o) => o.open && !o.startOn);
  const calls = follow.rows.filter((r) => r.why !== "ORDER_DAY");
  return [
    { key: "passed", title: "طلبات ميعادها عدّى", hint: "خلصت؟ سجّلها. لسه؟ اكتب ميعاد جديد", count: passed.length, href: "/factory?show=late#sheet", icon: "alert", late: true },
    // What must be ordered today is counted once, under «طلبات تتطلب من المورد» / «طلبات مخصوص».
    { key: "follow", title: "كلّم المورد", hint: "ميعاد العميل أو ميعاد المورد قرّب والقطع لسه ما وصلتش المخزن", count: calls.length, href: "/factory#supplier-follow-up", icon: "phone", late: calls.some((r) => r.daysLeft < 0) },
    { key: "start", title: "طلبات جديدة ابدأ فيها", hint: "افتح الطلب ودوس «ابدأ» واكتب هيخلص إمتى", count: start.filter((r) => !r.supplierOn).length, href: "/factory?show=new#sheet", icon: "factory" },
    { key: "order", title: "طلبات تتطلب من المورد", hint: "اختار المورد ودوس «اتطلب من المورد»", count: start.filter((r) => r.supplierOn).length, href: "/factory?show=new#sheet", icon: "phone" },
    { key: "special", title: "طلبات مخصوص", hint: "لما تخلص سجّلها «خلصت»", count: special.length, href: "/factory#outside", icon: "sofa" },
  ];
}

async function counterTodo(actor: Actor): Promise<HomeTask[]> {
  const mine = await prisma.countSession.findMany({ where: { assignedTo: actor.id, status: "OPEN" }, select: { id: true, location: { select: { nameAr: true } } }, orderBy: { createdAt: "asc" } });
  return [
    {
      key: "count",
      title: "جرد مستنيك تعدّه",
      hint: mine.length === 1 ? `في ${mine[0]!.location.nameAr}: افتحه واكتب عدد كل قطعة` : "افتح الجرد واكتب عدد كل قطعة",
      count: mine.length,
      href: mine.length === 1 ? `/counts/${mine[0]!.id}` : "/counts",
      icon: "clipboard",
    },
  ];
}

async function countApprovals(actor: Actor): Promise<HomeTask[]> {
  if (actor.role === "ADMIN") return [];
  const n = await prisma.countSession.count({ where: { status: "SUBMITTED" } });
  return [{ key: "count-approve", title: "جرد خلص ومستني مراجعتك", hint: "شوف الفرق بين العدّ والسيستم واعتمده", count: n, href: "/counts", icon: "clipboard" }];
}

async function ceoTodo(actor: Actor): Promise<HomeTask[]> {
  const [borrows, floor, transfers] = await Promise.all([borrowsAwaitingApproval(actor), floorRequestsAwaiting(actor), transfersAwaitingApproval(actor)]);
  return [
    { key: "borrows", title: "فرع عايز قطع معروضة في فرع تاني", hint: "وافق أو ارفض", count: borrows.length, href: "/dashboard#borrows", icon: "sofa" },
    { key: "floor", title: "فرع هياخد من أرضية فرع تاني", hint: floor.length === 1 ? `${floor[0]!.branch} من ${floor[0]!.place}: وافق أو ارفض` : "طقم معروض مش على السيستم: وافق أو ارفض", count: floor.length, href: "/dashboard#outside-approvals", icon: "sofa" },
    { key: "transfers", title: "نقل مستني موافقتك", hint: transfers.length === 1 ? `من ${transfers[0]!.fromLocation.nameAr} لـ ${transfers[0]!.toLocation.nameAr}` : "نقل قطع بين المخزن والفروع: وافق أو ارفض", count: transfers.length, href: transfers.length === 1 ? `/transfers/${transfers[0]!.id}` : "/dashboard#transfers", icon: "truck" },
  ];
}

async function adminTodo(actor: Actor): Promise<HomeTask[]> {
  const [signups, undecided, backup, wa] = await Promise.all([
    actor.role === "ADMIN" ? pendingSignups(actor) : Promise.resolve([]),
    prisma.user.count({ where: { role: "FACTORY_MANAGER", isActive: true, factoryDivisionSetAt: null } }),
    can(actor, "backup.view") ? getBackupStatus() : null,
    can(actor, "admin.settings") ? whatsappProblems() : [],
  ]);
  return [
    { key: "signups", title: "سيلز جديد عايز يدخل السيستم", hint: "وافق عليه أو ارفضه", count: signups.length, href: "/admin/users", icon: "users" },
    { key: "divisions", title: "مدير مصنع من غير قسم", hint: "حدد كل مدير مسؤول عن الخشب ولا الانتريهات", count: undecided, href: "/admin/users?role=FACTORY_MANAGER", icon: "factory" },
    { key: "backup", title: "مشاكل في النسخ الاحتياطي", hint: "افتح وشوف المطلوب", count: backup?.problems.length ?? 0, href: "/backups", icon: "shield", late: true },
    { key: "whatsapp", title: "مشاكل في واتساب", hint: "افتح وشوف المطلوب", count: wa.length, href: "/admin/whatsapp", icon: "bell" },
  ];
}

export interface HomeWatch {
  watch: HomeTask[];
  /** CEO: the company in four numbers; the rest is on «لوحة الأرقام». */
  numbers: { label: string; value: number; href: string }[];
}

/** Heavier reads (every open contract's state): only for the home page itself. */
export async function homeWatch(actor: Actor): Promise<HomeWatch> {
  const watch: HomeTask[] = [];
  const numbers: HomeWatch["numbers"] = [];
  if (can(actor, "contract.view") && actor.role !== "ADMIN") {
    const [v, waiting] = await Promise.all([contractViews(actor), actor.role === "SALES" || actor.role === "CEO" ? waitingApprovalIds(actor) : Promise.resolve([] as string[])]);
    watch.push(
      { key: "late", title: "عقود هتتأخر على العميل", hint: actor.role === "SALES" ? "بلّغ مدير الفرع، وكلّم العميل" : "افتح العقد وشوف متأخر عند مين", count: v.ids.late.length, href: "/contracts?late=1", icon: "alert", late: true },
      { key: "due", title: "عقود ميعادها خلال أسبوع", hint: "الأقرب الأول", count: v.counts.due, href: "/contracts?view=due", icon: "clock" },
    );
    if (actor.role === "SALES") watch.push({ key: "waiting", title: "عقود مستنية موافقة المدير", hint: "مش مطلوب منك حاجة، المدير جاله إشعار", count: waiting.length, href: "/contracts?waiting=1", icon: "check" });
    if (actor.role === "WAREHOUSE_MANAGER") watch.push({ key: "short", title: "عقود مستنية باقي القطع", hint: "ما تتسلّمش غير لما تكمل", count: v.counts.short, href: "/contracts?view=short", icon: "files" });
    if (actor.role === "CEO") {
      const making = await prisma.productionRequest.count({ where: { status: { in: ["NEW", "IN_PROGRESS", "READY"] } } });
      numbers.push(
        { label: "عقود مفتوحة", value: v.counts.open, href: "/contracts" },
        { label: "جاهزة للتسليم", value: v.counts.ready, href: "/contracts?view=ready" },
        { label: "مستنية موافقة", value: waiting.length, href: "/contracts?waiting=1" },
        { label: "طلبات في المصنع", value: making, href: "/factory" },
      );
    }
  }
  if (canUseInbox(actor)) {
    const i = await inboxItems(actor.id, actor.locationId!);
    watch.push({ key: "aging", title: "قطع محجوزة من زمان", hint: `أكتر من ${i.agingDays} يوم والعميل لسه ما استلمش: كلّمه`, count: i.aging.length, href: "/inbox#aging", icon: "clock" });
  }
  if (isWarehouse(actor)) {
    const [atSupplier, missing, damaged] = await Promise.all([
      prisma.productionRequest.count({ where: { status: "IN_PROGRESS", supplierOrderedAt: { not: null } } }),
      openMissingPartsCount(actor),
      prisma.stockUnit.count({ where: { status: "DAMAGED", location: { type: "WAREHOUSE" } } }),
    ]);
    watch.push(
      { key: "at-supplier", title: "طلبات لسه عند الموردين", hint: "هتوصلك لما المورد يبعتها", count: atSupplier, href: "/warehouse?supplier=all#suppliers", icon: "clock" },
      { key: "missing-parts", title: "قطع ناقصها أجزاء", hint: "كمّلها قبل ما تخرج للعميل", count: missing, href: "/warehouse/parts", icon: "wrench" },
      { key: "damaged", title: "قطع تالفة في المخزن", hint: "صلّحها أو قول للمدير هيتعمل فيها إيه", count: damaged, href: "/units?status=DAMAGED", icon: "alert" },
    );
  }
  if (isFactory(actor)) {
    const [rows, stock] = await Promise.all([factorySheet(actor, null, 0), stockLevels(actor.role === "FACTORY_MANAGER" ? (actor.factoryDivisionId ?? null) : null)]);
    watch.push(
      { key: "working", title: "طلبات شغالة دلوقتي", hint: "لما طلب يخلص سجّله", count: rows.filter((r) => r.status === "IN_PROGRESS").length, href: "/factory?show=working#sheet", icon: "factory" },
      { key: "restock", title: "موديلات ناقصة في المخزن", hint: "دوس «صنّع» على اللي عايز تكمّله", count: stock.filter((r) => r.missing > 0).length, href: "/factory#stock-panel", icon: "boxes" },
    );
  }
  return { watch: watch.filter(some).sort((a, b) => Number(!!b.late) - Number(!!a.late)), numbers };
}
