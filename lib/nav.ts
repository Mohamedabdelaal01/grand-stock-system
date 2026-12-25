import type { Role } from "@/lib/generated/prisma/enums";
import { actsAs, can, canSeeFactory, canUseInbox, isAction, type Action, type PermSubject } from "@/lib/permissions";

export type IconName =
  | "boxes" | "file-plus" | "files" | "bell" | "inbox" | "factory" | "home" | "scan" | "wrench" | "list"
  | "gauge" | "clipboard" | "history" | "shield" | "users" | "map-pin" | "tags" | "settings" | "truck" | "printer" | "sheet" | "more" | "help"
  | "check" | "clock" | "alert" | "phone" | "undo" | "sofa";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** What the page is for, in one plain line (the «حاجات تانية» page). */
  hint: string;
  /** Shorter word for the phone's tab. */
  tab?: string;
  /** Other pages opened from this one: the menu keeps it lit on them. */
  also?: string[];
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

/** Every page of the menu, named once so it reads the same for every role. */
const PAGES = {
  "/home": { label: "الرئيسية", icon: "home", hint: "اللي مستنيك دلوقتي", also: ["/inbox"] },
  "/inbox": { label: "المطلوب مني", icon: "inbox", hint: "كل اللي مستني موافقتك أو قرارك" },
  "/stock": { label: "المخزون", icon: "boxes", hint: "إيه الموجود، وفين" },
  "/contracts/new": { label: "عقد جديد", icon: "file-plus", hint: "سجّل عقد لعميل" },
  "/contracts": { label: "العقود", icon: "files", hint: "كل العقود، وكل عقد وصل لفين" },
  "/warehouse": { label: "استلام بضاعة", tab: "استلام", icon: "inbox", hint: "اللي وصل من المصنع والموردين والفروع" },
  "/deliver": { label: "تسليم لعميل", tab: "تسليم", icon: "truck", hint: "العقود الكاملة الجاهزة تخرج" },
  "/production": { label: "طلبات التصنيع", icon: "factory", hint: "كل طلب وصل لفين في المصنع" },
  "/production/new": { label: "طلب تصنيع جديد", icon: "file-plus", hint: "اطلب من المصنع بإيدك: للعرض أو للمخزن أو بملف PDF" },
  "/transfers": { label: "التحويلات", icon: "truck", hint: "نقل قطع بين المخزن والفروع" },
  "/returns": { label: "المرتجعات", icon: "history", hint: "القطع اللي رجعت من العملاء" },
  "/returns/new": { label: "مرتجع من عميل", icon: "history", hint: "عميل رجّع قطعة؟ سجّلها هنا" },
  "/maintenance": { label: "الصيانة", icon: "wrench", hint: "تصليح حاجة عند العميل بعد ما استلم" },
  "/units": { label: "دوّر على قطعة", icon: "scan", hint: "قطعة معيّنة: فين، وحالتها إيه، وعلى أنهي عقد" },
  "/warehouse/bins": { label: "أماكن القطع", icon: "map-pin", hint: "كل قطعة في أنهي باكية" },
  "/warehouse/parts": { label: "أجزاء ناقصة", icon: "wrench", hint: "قطع ناقصها مسامير أو مفصلة أو ضلفة" },
  "/counts": { label: "الجرد", icon: "clipboard", hint: "عدّ المخزن وراجع الفرق" },
  "/opening-balance": { label: "رصيد أول مرة", icon: "list", hint: "دخّل القطع الموجودة فعلاً أول مرة" },
  "/labels": { label: "طباعة ملصقات", icon: "printer", hint: "ملصقات QR للقطع الجديدة" },
  "/catalog": { label: "الكتالوج", icon: "tags", hint: "الموديلات والألوان ومكونات الطقم" },
  "/reports": { label: "التقارير", icon: "sheet", hint: "تقارير جاهزة، وتنزيلها Excel" },
  "/factory": { label: "طلبات المصنع", tab: "المصنع", icon: "factory", hint: "كل الطلبات: ابدأ، خلص، واطلب من المورد", also: ["/production"] },
  "/factory/schedule": { label: "جدول المصنع", tab: "الجدول", icon: "list", hint: "شغل كل يوم والدور على مين" },
  "/factory/requests": { label: "الطلبات بالكروت", icon: "list", hint: "نفس الطلبات، كل طلب في كارت" },
  "/factory/shared": { label: "عقود القسمين", icon: "files", hint: "عقود مستنية الخشب والانتريهات مع بعض" },
  "/quality": { label: "جودة المصنع", icon: "clipboard", hint: "القطع اللي المخزن رفضها، والسبب" },
  "/dashboard": { label: "لوحة الأرقام", icon: "gauge", hint: "كل أرقام الشركة في صفحة واحدة" },
  "/audit": { label: "سجل العمليات", icon: "history", hint: "مين عمل إيه وإمتى" },
  "/backups": { label: "النسخ الاحتياطي", icon: "shield", hint: "الداتا محفوظة فين وآخر نسخة إمتى" },
  "/admin": { label: "الإدارة", icon: "gauge", hint: "كل صفحات الإدارة" },
  "/admin/users": { label: "المستخدمين", icon: "users", hint: "ضيف موظف، أو غيّر دوره أو الباسورد" },
  "/admin/locations": { label: "الفروع والمخازن", icon: "map-pin", hint: "الأماكن وأكوادها" },
  "/admin/settings": { label: "الإعدادات", icon: "settings", hint: "المواعيد والموردين وطاقة المصنع وغيرها" },
  "/admin/excel": { label: "استيراد وتصدير Excel", icon: "sheet", hint: "الكتالوج والرصيد من ملف" },
  "/admin/whatsapp": { label: "واتساب", icon: "bell", hint: "مين بيوصله رسايل" },
  "/notifications": { label: "الإشعارات", icon: "bell", hint: "كل اللي اتبعتلك" },
} as const satisfies Record<string, Omit<NavItem, "href">>;
export type PageHref = keyof typeof PAGES;

/** Same page, the role's own word for it. */
const OWN_LABEL: Partial<Record<Role, Partial<Record<PageHref, string>>>> = {
  SALES: { "/contracts": "عقودي" },
  BRANCH_MANAGER: { "/opening-balance": "رصيد المعرض" },
  COUNTER: { "/counts": "الجرد بتاعي" },
};

export function pageItem(href: PageHref, role?: Role): NavItem {
  const p: Omit<NavItem, "href"> = PAGES[href];
  return { ...p, href, label: (role && OWN_LABEL[role]?.[href]) ?? p.label };
}

/**
 * Owner 2026-12-22 (DECISIONS 123): what a role opens every day stands in the side menu; on a phone
 * the first four are the bottom tabs, next to «المزيد». Everything else is folded in «حاجات تانية».
 */
export const DAILY: Record<Role, readonly PageHref[]> = {
  SALES: ["/home", "/contracts/new", "/contracts", "/stock"],
  BRANCH_MANAGER: ["/home", "/contracts/new", "/contracts", "/stock", "/production"],
  WAREHOUSE_MANAGER: ["/home", "/warehouse", "/deliver", "/contracts", "/stock"],
  COUNTER: ["/home", "/counts"],
  FACTORY_MANAGER: ["/home", "/factory", "/factory/schedule", "/stock"],
  CEO: ["/home", "/contracts", "/factory", "/stock", "/reports"],
  ADMIN: ["/home", "/admin/users", "/catalog", "/admin/settings"],
};

/** The rest, by subject: opened now and then. */
export const RARE: Record<Role, readonly { title: string; items: readonly PageHref[] }[]> = {
  SALES: [{ title: "بعد التسليم", items: ["/maintenance"] }],
  BRANCH_MANAGER: [
    { title: "بعد التسليم", items: ["/returns", "/maintenance"] },
    { title: "المعرض", items: ["/transfers", "/deliver", "/opening-balance", "/warehouse/parts"] },
    { title: "المصنع", items: ["/production/new"] },
    { title: "متابعة", items: ["/reports"] },
  ],
  WAREHOUSE_MANAGER: [
    { title: "حركة القطع", items: ["/transfers", "/returns", "/maintenance", "/production"] },
    { title: "جوه المخزن", items: ["/units", "/warehouse/bins", "/warehouse/parts", "/counts", "/labels", "/opening-balance"] },
    { title: "متابعة", items: ["/reports", "/catalog"] },
  ],
  COUNTER: [],
  FACTORY_MANAGER: [
    { title: "الطلبات", items: ["/factory/requests", "/factory/shared"] },
    { title: "متابعة", items: ["/quality", "/reports", "/catalog"] },
  ],
  CEO: [
    { title: "متابعة", items: ["/dashboard", "/counts", "/transfers", "/returns", "/maintenance", "/audit"] },
    { title: "المصنع", items: ["/factory/schedule", "/factory/shared", "/quality"] },
    { title: "السيستم", items: ["/catalog", "/admin/users", "/backups"] },
  ],
  ADMIN: [
    { title: "الإدارة", items: ["/admin", "/admin/locations", "/admin/excel", "/admin/whatsapp"] },
    { title: "المخزون", items: ["/stock", "/units", "/opening-balance", "/labels"] },
    { title: "متابعة", items: ["/audit", "/backups"] },
  ],
};

/**
 * Owner 2026-12-16 (admin "الصلاحيات"): a link shows only when the account may do one of these
 * tasks; links not listed stay with the role. Tasks given to an account add their page.
 */
const NEEDS: Partial<Record<PageHref, readonly Action[]>> = {
  "/stock": ["stock.view"],
  "/contracts/new": ["contract.create"],
  "/contracts": ["contract.view"],
  "/notifications": ["notifications.view"],
  "/production": ["production.view"],
  "/production/new": ["production.create"],
  "/opening-balance": ["units.opening"],
  "/transfers": ["transfer.view", "transfer.manage", "transfer.receive", "transfer.approve"],
  "/returns": ["return.view"],
  "/returns/new": ["return.record"],
  "/maintenance": ["maintenance.view"],
  "/reports": ["reports.view"],
  "/units": ["units.view"],
  "/counts": ["count.scan", "count.manage", "count.approve"],
  "/labels": ["labels.print"],
  "/warehouse/bins": ["units.bin"],
  "/warehouse/parts": ["units.parts"],
  "/catalog": ["catalog.view", "catalog.edit"],
  "/quality": ["quality.view"],
  "/dashboard": ["dashboard.view"],
  "/audit": ["audit.view"],
  "/backups": ["backup.view"],
  "/deliver": ["delivery.deliver"],
  "/admin": ["admin.view"],
  "/admin/users": ["admin.view"],
  "/admin/locations": ["admin.locations"],
  "/admin/settings": ["admin.settings"],
};

/** The page a task given to an account outside its role opens. */
const GRANT_LINKS: Partial<Record<Action, PageHref>> = {
  "contract.create": "/contracts/new",
  "contract.view": "/contracts",
  "reservation.decide": "/inbox",
  "production.view": "/production",
  "production.create": "/production/new",
  "production.advance": "/factory",
  "production.receive": "/warehouse",
  "quality.view": "/quality",
  "transfer.view": "/transfers",
  "transfer.manage": "/transfers",
  "transfer.receive": "/transfers",
  "transfer.approve": "/transfers",
  "count.scan": "/counts",
  "count.manage": "/counts",
  "count.approve": "/counts",
  "labels.print": "/labels",
  "catalog.view": "/catalog",
  "catalog.edit": "/catalog",
  "units.view": "/units",
  "units.add": "/units",
  "units.opening": "/opening-balance",
  "units.bin": "/warehouse/bins",
  "units.parts": "/warehouse/parts",
  "delivery.deliver": "/deliver",
  "return.view": "/returns",
  "return.record": "/returns",
  "return.decide": "/returns",
  "maintenance.view": "/maintenance",
  "maintenance.record": "/maintenance",
  "maintenance.manage": "/maintenance",
  "dashboard.view": "/dashboard",
  "reports.view": "/reports",
  "audit.view": "/audit",
  "backup.view": "/backups",
  "stock.view": "/stock",
  "admin.view": "/admin/users",
  "admin.users": "/admin/users",
  "admin.locations": "/admin/locations",
  "admin.settings": "/admin/settings",
  "notifications.view": "/notifications",
};

type NavUser = PermSubject & { locationId: string | null };

/** May this account open the page? */
export function canOpen(u: NavUser, href: PageHref, opts: { labels?: boolean } = {}): boolean {
  if (href === "/labels" && opts.labels === false) return false; // DECISIONS 105
  if (href === "/inbox") return canUseInbox(u);
  if (href === "/factory" || href === "/factory/shared" || href === "/factory/schedule") return canSeeFactory(u);
  if (href === "/factory/requests") return canSeeFactory(u) || can(u, "production.receive");
  if (href === "/warehouse") return u.role === "WAREHOUSE_MANAGER" || actsAs(u, "production.receive", "WAREHOUSE_MANAGER");
  const needs = NEEDS[href];
  return !needs || needs.some((a) => can(u, a));
}

/**
 * The account's menu: its role's pages it may still use (`daily` always in sight, `rare` folded, by
 * subject), plus the pages of tasks given to it. `labels: false` (DECISIONS 105) hides label printing.
 */
export function navFor(u: NavUser, opts: { labels?: boolean } = {}): { daily: NavItem[]; tabs: NavItem[]; rare: NavGroup[] } {
  const daily = DAILY[u.role].filter((h) => canOpen(u, h, opts)).map((h) => pageItem(h, u.role));
  const seen = new Set<string>(daily.map((d) => d.href));
  const take = (items: readonly PageHref[]) =>
    items.filter((h) => {
      if (seen.has(h) || !canOpen(u, h, opts)) return false;
      seen.add(h);
      return true;
    }).map((h) => pageItem(h, u.role));
  const rare = RARE[u.role].map((g) => ({ title: g.title, items: take(g.items) }));
  const given = (u.grants ?? []).map((g) => (isAction(g) ? GRANT_LINKS[g] : undefined)).filter((h): h is PageHref => !!h);
  rare.push({ title: "مهام زيادة ليك", items: take(given) });
  return { daily, tabs: daily.slice(0, 4), rare: rare.filter((g) => g.items.length) };
}
