import type { Role } from "@/lib/generated/prisma/enums";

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
  SALES: [],
  BRANCH_MANAGER: [
    { href: "/production/new", label: "طلب تصنيع جديد", icon: "file-plus" },
    { href: "/contracts/new", label: "عقد جديد", icon: "file-plus" },
    { href: "/opening-balance", label: "رصيد المعرض", icon: "list" },
    { href: "/transfers", label: "التحويلات", icon: "truck" },
    { href: "/returns", label: "المرتجعات", icon: "history" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  WAREHOUSE_MANAGER: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/contracts", label: "العقود", icon: "files" },
    { href: "/transfers", label: "التحويلات", icon: "truck" },
    { href: "/counts", label: "الجرد", icon: "clipboard" },
    { href: "/labels", label: "طباعة ملصقات", icon: "printer" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
  ],
  COUNTER: [],
  FACTORY_MANAGER: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/catalog", label: "الكتالوج", icon: "tags" },
    { href: "/reports", label: "التقارير", icon: "sheet" },
    { href: "/notifications", label: "الإشعارات", icon: "bell" },
  ],
  CEO: [
    { href: "/stock", label: "المخزون", icon: "boxes" },
    { href: "/contracts", label: "العقود", icon: "files" },
    { href: "/factory", label: "طلب المصنع", icon: "factory" },
    { href: "/factory/shared", label: "عقود مشتركة", icon: "files" },
    { href: "/quality", label: "جودة المصنع", icon: "clipboard" },
    { href: "/returns", label: "المرتجعات", icon: "history" },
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
