import type { Role } from "@/lib/generated/prisma/enums";
import type { TemplateName } from "@/lib/notifications/whatsapp/templates";

/**
 * Follow-up 02, Section 4: every event that can produce a WhatsApp copy. The in-app notification
 * decides who is told; WhatsApp goes to those recipients whose role is listed here (and to the
 * CEO in "everything" mode). Events not in this list stay in-app only.
 */
export interface EventDef {
  template: TemplateName;
  labelAr: string;
  group: "العقود والحجز" | "التصنيع" | "المخزن والتحويلات" | "المرتجعات" | "الجرد" | "السيستم" | "الملخص";
  /** Roles that get WhatsApp for this event, ON by default. */
  roles: Role[];
  /** Roles that may turn it on but get it OFF by default. */
  offRoles?: Role[];
  urgent?: boolean;
  /** Where a grouped "batch" message points. */
  listPath: string;
}

export const EVENTS = {
  "contract.hold_pending_approval": { template: "grand_hold_pending_approval_v1", labelAr: "حجز مستني موافقتك", group: "العقود والحجز", roles: ["BRANCH_MANAGER"], listPath: "inbox" },
  "contract.hold_reminder": { template: "grand_hold_reminder_v1", labelAr: "تذكير حجز قرّب يخلص", group: "العقود والحجز", roles: ["BRANCH_MANAGER"], listPath: "inbox" },
  "contract.hold_approved": { template: "grand_hold_approved_v1", labelAr: "الحجز اتوافق عليه", group: "العقود والحجز", roles: ["SALES", "WAREHOUSE_MANAGER"], listPath: "contracts" },
  "contract.hold_rejected": { template: "grand_hold_rejected_v1", labelAr: "الحجز اترفض", group: "العقود والحجز", roles: ["SALES"], listPath: "contracts" },
  "contract.hold_expired": { template: "grand_hold_expired_v1", labelAr: "مهلة الحجز خلصت", group: "العقود والحجز", roles: ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER"], listPath: "contracts" },
  "contract.new_hold": { template: "grand_new_hold_v1", labelAr: "قطع اتمسكت لعقد جديد", group: "العقود والحجز", roles: ["WAREHOUSE_MANAGER"], listPath: "warehouse" },
  "contract.hold_released": { template: "grand_hold_released_v1", labelAr: "قطع ممسوكة رجعت متاحة", group: "العقود والحجز", roles: ["WAREHOUSE_MANAGER"], listPath: "warehouse" },
  "contract.shortage_needs_request": { template: "grand_shortage_needs_request_v1", labelAr: "عقد ناقصه قطع", group: "العقود والحجز", roles: ["BRANCH_MANAGER"], listPath: "contracts" },
  "contract.ready_for_delivery": { template: "grand_ready_for_delivery_v1", labelAr: "عقد جاهز للتسليم", group: "العقود والحجز", roles: ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER"], listPath: "contracts" },
  "contract.delivered": { template: "grand_contract_delivered_v1", labelAr: "قطع اتسلّمت للعميل", group: "العقود والحجز", roles: ["SALES", "BRANCH_MANAGER"], listPath: "contracts" },
  "contract.cancelled": { template: "grand_contract_cancelled_v1", labelAr: "عقد اتلغى", group: "العقود والحجز", roles: ["SALES", "WAREHOUSE_MANAGER", "FACTORY_MANAGER"], listPath: "contracts" },
  "contract.waiting_on_division": { template: "grand_waiting_on_division_v1", labelAr: "عقد مستني جزء قسمك", group: "التصنيع", roles: ["FACTORY_MANAGER"], listPath: "factory/shared" },
  "contract.promise_at_risk": { template: "grand_promise_at_risk_v1", labelAr: "عقد هيتأخر عن ميعاد العميل", group: "العقود والحجز", roles: ["BRANCH_MANAGER", "FACTORY_MANAGER"], listPath: "contracts" },
  "contract.dates_gap": { template: "grand_dates_gap_v1", labelAr: "فرق في المواعيد بين قسمين المصنع", group: "التصنيع", roles: ["FACTORY_MANAGER"], listPath: "factory/shared" },
  "contract.part_arrived": { template: "grand_part_arrived_v1", labelAr: "جزء من عقد وصل ومستني الباقي", group: "العقود والحجز", roles: [], offRoles: ["SALES", "BRANCH_MANAGER"], listPath: "contracts" },
  "contract.reservation_aging": { template: "grand_reservation_aging_v1", labelAr: "حجز قديم ما اتسلّمش", group: "العقود والحجز", roles: ["BRANCH_MANAGER"], listPath: "contracts" },
  "production.new_request": { template: "grand_production_new_request_v1", labelAr: "طلب تصنيع جديد", group: "التصنيع", roles: ["FACTORY_MANAGER"], listPath: "factory/requests" },
  "production.status_changed": { template: "grand_production_status_v1", labelAr: "حالة طلب تصنيع اتغيرت", group: "التصنيع", roles: ["BRANCH_MANAGER", "SALES"], listPath: "production" },
  "production.expected_date_set": { template: "grand_production_expected_date_v1", labelAr: "ميعاد متوقع لطلب تصنيع", group: "التصنيع", roles: ["BRANCH_MANAGER", "SALES"], listPath: "production" },
  "production.ready_to_receive": { template: "grand_production_ready_to_receive_v1", labelAr: "طلب جاهز للاستلام من المصنع", group: "التصنيع", roles: ["WAREHOUSE_MANAGER"], listPath: "warehouse" },
  "production.cancelled_by_branch": { template: "grand_production_cancelled_by_branch_v1", labelAr: "الفرع لغى أو قلّل طلب تصنيع", group: "التصنيع", roles: ["FACTORY_MANAGER"], listPath: "factory/requests" },
  "production.cancelled_by_factory": { template: "grand_production_cancelled_by_factory_v1", labelAr: "المصنع لغى طلب تصنيع", group: "التصنيع", roles: ["BRANCH_MANAGER", "SALES"], listPath: "production" },
  "production.received": { template: "grand_production_received_v1", labelAr: "المخزن استلم من المصنع", group: "التصنيع", roles: ["BRANCH_MANAGER", "SALES", "FACTORY_MANAGER"], listPath: "production" },
  "production.rejected_at_receipt": { template: "grand_production_rejected_v1", labelAr: "قطع اترفضت في الاستلام", group: "التصنيع", roles: ["FACTORY_MANAGER", "BRANCH_MANAGER", "SALES"], urgent: true, listPath: "production" },
  "stock.freed_offer": { template: "grand_freed_offer_v1", labelAr: "قطع بقت متاحة لعقد ناقص", group: "المخزن والتحويلات", roles: ["BRANCH_MANAGER"], listPath: "inbox" },
  "transfer.dispatched": { template: "grand_transfer_dispatched_v1", labelAr: "تحويل جاي ليك", group: "المخزن والتحويلات", roles: ["BRANCH_MANAGER", "WAREHOUSE_MANAGER"], listPath: "transfers" },
  "return.recorded": { template: "grand_return_recorded_v1", labelAr: "مرتجع من عميل", group: "المرتجعات", roles: ["BRANCH_MANAGER", "SALES"], listPath: "returns" },
  "return.manufacturing_defect": { template: "grand_return_defect_v1", labelAr: "مرتجع بعيب تصنيع", group: "المرتجعات", roles: ["FACTORY_MANAGER"], listPath: "quality" },
  "return.decided": { template: "grand_return_decided_v1", labelAr: "قرار مرتجع", group: "المرتجعات", roles: ["SALES"], listPath: "returns" },
  "count.session_assigned": { template: "grand_count_assigned_v1", labelAr: "جلسة جرد ليك", group: "الجرد", roles: ["COUNTER"], listPath: "counts" },
  "count.approval_needed": { template: "grand_count_approval_v1", labelAr: "جرد مستني اعتمادك", group: "الجرد", roles: ["WAREHOUSE_MANAGER", "CEO"], listPath: "counts" },
  "system.backup_failed": { template: "grand_backup_failed_v1", labelAr: "النسخة الاحتياطية فشلت", group: "السيستم", roles: ["ADMIN", "CEO"], urgent: true, listPath: "backups" },
  "system.integrity_alert": { template: "grand_integrity_alert_v1", labelAr: "تنبيه سلامة بيانات", group: "السيستم", roles: ["ADMIN", "CEO"], urgent: true, listPath: "backups" },
  "system.whatsapp_problem": { template: "grand_whatsapp_problem_v1", labelAr: "مشكلة في إشعارات واتساب", group: "السيستم", roles: ["ADMIN", "CEO"], urgent: true, listPath: "admin/whatsapp" },
  "summary.daily": { template: "grand_daily_summary_v1", labelAr: "ملخص اليوم", group: "الملخص", roles: ["CEO"], offRoles: ["BRANCH_MANAGER", "FACTORY_MANAGER", "WAREHOUSE_MANAGER"], listPath: "dashboard" },
} as const satisfies Record<string, EventDef>;

export type EventKey = keyof typeof EVENTS;
export const EVENT_KEYS = Object.keys(EVENTS) as EventKey[];
export const eventDef = (k: EventKey): EventDef => EVENTS[k];

/** Events a role can see in "إعدادات الإشعارات" (CEO: all of them, for "everything" mode). */
export function eventsForRole(role: Role): EventKey[] {
  if (role === "CEO") return EVENT_KEYS;
  return EVENT_KEYS.filter((k) => {
    const d = eventDef(k);
    return d.roles.includes(role) || (d.offRoles ?? []).includes(role);
  });
}

/** The role default when the user has no preference row. */
export function defaultOn(role: Role, key: EventKey): boolean {
  return eventDef(key).roles.includes(role);
}

/** Events whose messages must never carry a customer name (factory privacy). */
export const FACTORY_SAFE: ReadonlySet<EventKey> = new Set(EVENT_KEYS.filter((k) => (eventDef(k).roles as readonly Role[]).includes("FACTORY_MANAGER")));
