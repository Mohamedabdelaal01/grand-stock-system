import type { Role } from "@/lib/generated/prisma/enums";
import { actsAs, can, canSeeFactory, canUseInbox, isAction, type Action, type PermSubject } from "@/lib/permissions";

export type IconName =
  | "boxes" | "file-plus" | "files" | "bell" | "inbox" | "factory" | "home" | "scan" | "wrench" | "list"
  | "gauge" | "clipboard" | "history" | "shield" | "users" | "map-pin" | "tags" | "settings" | "truck" | "printer" | "sheet";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

/** Bottom tabs (max 4) per role — Section 7. */
export const TABS: Record<Role, NavItem[]> = {
  SALES: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/contracts/new", label: "عقد جديد", icon: "file-plus" },
    { href: "/contracts", label: "عقودي", icon: "files" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  BRANCH_MANAGER: [
    { href: "/inbox", label: "المطلوب مني", icon: "inbox" },
    { href: "/contracts", label: "العقود", icon: "files" },
    { href: "/production", label: "طلبات التصنيع", icon: "factory" },
    { href: "/stock", label: "المخزون", icon: "boxes" },
  ],
  WAREHOUSE_MANAGER: [
    { href: "/warehouse", label: "الرئيسية", icon: "home" },
    { href: "/units", label: "الوحدات", icon: "scan" },
    { href: "/ops", label: "العمليات", icon: "wrench" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  COUNTER: [
    { href: "/counts", label: "جلساتي", icon: "clipboard" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  FACTORY_MANAGER: [
    { href: "/factory", label: "المطلوب", icon: "gauge" },
    { href: "/factory/requests", label: "الطلبات", icon: "list" },
    { href: "/factory/shared", label: "عقود مشتركة", icon: "files" },
    { href: "/quality", label: "الجودة", icon: "clipboard" },
  ],
  CEO: [
    { href: "/dashboard", label: "اللوحة", icon: "gauge" },
    { href: "/counts", label: "اعتماد الجرد", icon: "clipboard" },
    { href: "/audit", label: "سجل العمليات", icon: "history" },
    { href: "/backups", label: "النسخ", icon: "shield" },
  ],
  ADMIN: [
    { href: "/admin", label: "الإدارة", icon: "settings" },
    { href: "/admin/users", label: "المستخدمين", icon: "users" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/backups", label: "النسخ", icon: "shield" },
  ],
};

/** Extra desktop sidebar links per role. */
export const MORE: Record<Role, NavItem[]> = {
  SALES: [{ href: "/maintenance", label: "الصيانة", icon: "wrench" }],
  BRANCH_MANAGER: [
    { href: "/production/new", label: "طلب تصنيع جديد", icon: "file-plus" },
    { href: "/contracts/new", label: "عقد جديد", icon: "file-plus" },
    { href: "/opening-balance", label: "رصيد المعرض", icon: "list" },
    { href: "/transfers", label: "التحويلات", icon: "truck" },
    { href: "/returns", label: "المرتجعات", icon: "history" },
    { href: "/maintenance", label: "الصيانة", icon: "wrench" },
    { href: "/warehouse/parts", label: "أجزاء ناقصة", icon: "wrench" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  WAREHOUSE_MANAGER: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/contracts", label: "العقود", icon: "files" },
    { href: "/transfers", label: "التحويلات", icon: "truck" },
    { href: "/maintenance", label: "الصيانة", icon: "wrench" },
    { href: "/warehouse/bins", label: "أماكن التسكين", icon: "map-pin" },
    { href: "/warehouse/parts", label: "أجزاء ناقصة", icon: "wrench" },
    { href: "/counts", label: "الجرد", icon: "clipboard" },
    { href: "/labels", label: "طباعة ملصقات", icon: "printer" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
  ],
  COUNTER: [],
  FACTORY_MANAGER: [
    { href: "/factory/schedule", label: "جدول المصنع", icon: "list" },
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  CEO: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/contracts", label: "العقود", icon: "files" },
    { href: "/factory", label: "طلب المصنع", icon: "factory" },
    { href: "/factory/schedule", label: "جدول المصنع", icon: "list" },
    { href: "/factory/shared", label: "عقود مشتركة", icon: "files" },
    { href: "/quality", label: "جودة المصنع", icon: "clipboard" },
    { href: "/returns", label: "المرتجعات", icon: "history" },
    { href: "/maintenance", label: "الصيانة", icon: "wrench" },
    { href: "/transfers", label: "التحويلات", icon: "truck" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
    { href: "/admin/users", label: "المستخدمين", icon: "users" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  ADMIN: [
    { href: "/admin/locations", label: "الفروع والمخازن", icon: "map-pin" },
    { href: "/admin/settings", label: "الإعدادات", icon: "settings" },
    { href: "/admin/excel", label: "استيراد وتصدير Excel", icon: "sheet" },
    { href: "/admin/whatsapp", label: "واتساب", icon: "bell" },
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/units", label: "الوحدات", icon: "scan" },
    { href: "/labels", label: "طباعة ملصقات", icon: "printer" },
    { href: "/opening-balance", label: "رصيد افتتاحي", icon: "list" },
    { href: "/audit", label: "سجل العمليات", icon: "history" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
};

/**
 * Owner 2026-12-16 (admin "الصلاحيات"): a link shows only when the account may do one of these
 * tasks; links not listed stay with the role. Tasks given to an account add their page.
 */
const NEEDS: Record<string, readonly Action[]> = {
  "/stock": ["stock.view"],
  "/contracts/new": ["contract.create"],
  "/contracts": ["contract.view"],
  "/notifications": ["notifications.view"],
  "/production": ["production.view"],
  "/production/new": ["production.create"],
  "/opening-balance": ["units.opening"],
  "/transfers": ["transfer.view", "transfer.manage", "transfer.receive", "transfer.approve"],
  "/returns": ["return.view"],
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
const GRANT_LINKS: Partial<Record<Action, NavItem>> = {
  "contract.create": { href: "/contracts/new", label: "عقد جديد", icon: "file-plus" },
  "contract.view": { href: "/contracts", label: "العقود", icon: "files" },
  "reservation.decide": { href: "/inbox", label: "المطلوب مني", icon: "inbox" },
  "production.view": { href: "/production", label: "طلبات التصنيع", icon: "factory" },
  "production.create": { href: "/production/new", label: "طلب تصنيع جديد", icon: "file-plus" },
  "production.advance": { href: "/factory", label: "طلب المصنع", icon: "factory" },
  "production.receive": { href: "/warehouse", label: "استلام المصنع", icon: "home" },
  "quality.view": { href: "/quality", label: "جودة المصنع", icon: "clipboard" },
  "transfer.view": { href: "/transfers", label: "التحويلات", icon: "truck" },
  "transfer.manage": { href: "/transfers", label: "التحويلات", icon: "truck" },
  "transfer.receive": { href: "/transfers", label: "التحويلات", icon: "truck" },
  "transfer.approve": { href: "/transfers", label: "التحويلات", icon: "truck" },
  "count.scan": { href: "/counts", label: "الجرد", icon: "clipboard" },
  "count.manage": { href: "/counts", label: "الجرد", icon: "clipboard" },
  "count.approve": { href: "/counts", label: "الجرد", icon: "clipboard" },
  "labels.print": { href: "/labels", label: "طباعة ملصقات", icon: "printer" },
  "catalog.view": { href: "/catalog", label: "الكتالوج", icon: "tags" },
  "catalog.edit": { href: "/catalog", label: "الكتالوج", icon: "tags" },
  "units.view": { href: "/units", label: "الوحدات", icon: "scan" },
  "units.add": { href: "/units", label: "الوحدات", icon: "scan" },
  "units.opening": { href: "/opening-balance", label: "رصيد افتتاحي", icon: "list" },
  "units.bin": { href: "/warehouse/bins", label: "أماكن التسكين", icon: "map-pin" },
  "units.parts": { href: "/warehouse/parts", label: "أجزاء ناقصة", icon: "wrench" },
  "delivery.deliver": { href: "/deliver", label: "تسليم العقود", icon: "truck" },
  "return.view": { href: "/returns", label: "المرتجعات", icon: "history" },
  "return.record": { href: "/returns", label: "المرتجعات", icon: "history" },
  "return.decide": { href: "/returns", label: "المرتجعات", icon: "history" },
  "maintenance.view": { href: "/maintenance", label: "الصيانة", icon: "wrench" },
  "maintenance.record": { href: "/maintenance", label: "الصيانة", icon: "wrench" },
  "maintenance.manage": { href: "/maintenance", label: "الصيانة", icon: "wrench" },
  "dashboard.view": { href: "/dashboard", label: "اللوحة", icon: "gauge" },
  "reports.view": { href: "/reports", label: "التقارير", icon: "sheet" },
  "audit.view": { href: "/audit", label: "سجل العمليات", icon: "history" },
  "backup.view": { href: "/backups", label: "النسخ", icon: "shield" },
  "stock.view": { href: "/stock", label: "المخزون", icon: "boxes" },
  "admin.view": { href: "/admin/users", label: "المستخدمين", icon: "users" },
  "admin.users": { href: "/admin/users", label: "المستخدمين", icon: "users" },
  "admin.locations": { href: "/admin/locations", label: "الفروع والمخازن", icon: "map-pin" },
  "admin.settings": { href: "/admin/settings", label: "الإعدادات", icon: "settings" },
  "notifications.view": { href: "/notifications", label: "الإشعارات", icon: "bell" },
};

type NavUser = PermSubject & { locationId: string | null };

function allowed(u: NavUser, href: string) {
  if (href === "/inbox") return canUseInbox(u);
  if (href === "/factory" || href === "/factory/shared" || href === "/factory/schedule") return canSeeFactory(u);
  if (href === "/factory/requests") return canSeeFactory(u) || can(u, "production.receive");
  if (href === "/warehouse" || href === "/ops") return u.role === "WAREHOUSE_MANAGER" || actsAs(u, "production.receive", "WAREHOUSE_MANAGER");
  const needs = NEEDS[href];
  return !needs || needs.some((a) => can(u, a));
}

/** The account's menu: its role's links it may still use, plus pages of tasks given to it. */
/** `labels: false` (DECISIONS 105, no QR labels yet) hides the label printing page. */
export function navFor(u: NavUser, opts: { labels?: boolean } = {}): { tabs: NavItem[]; more: NavItem[] } {
  const shown = (href: string) => allowed(u, href) && (opts.labels !== false || href !== "/labels");
  const tabs = TABS[u.role].filter((t) => shown(t.href));
  const more = MORE[u.role].filter((m) => shown(m.href) && !tabs.some((t) => t.href === m.href));
  for (const g of u.grants ?? []) {
    const link = isAction(g) ? GRANT_LINKS[g] : undefined;
    if (!link || !shown(link.href) || tabs.some((t) => t.href === link.href) || more.some((m) => m.href === link.href)) continue;
    more.push(link);
  }
  return { tabs, more };
}
