/**
 * WhatsApp message templates (follow-up 02, Section 5). Approved templates can never be edited:
 * a wording change is a new `_v2` entry, and the old one is disabled after the new one is approved.
 * Every body is checked by the template linter (tests/unit/whatsapp-templates.test.ts).
 */
export interface WaTemplateDef {
  name: string;
  version: number;
  lang: "ar";
  category: "UTILITY";
  body: string;
  /** One example per {{n}} in the body, in order. */
  examples: string[];
  footer: string;
  button: { text: string; example: string };
}

const FOOTER = "جراند للأثاث";
const BUTTON = "افتح في السيستم";

function t(name: string, body: string, examples: string[], buttonExample: string): WaTemplateDef {
  return { name, version: Number(name.match(/_v(\d+)$/)?.[1] ?? 1), lang: "ar", category: "UTILITY", body, examples, footer: FOOTER, button: { text: BUTTON, example: buttonExample } };
}

export const TEMPLATES = {
  grand_hold_pending_approval_v1: t(
    "grand_hold_pending_approval_v1",
    "طلب حجز جديد على عقد رقم {{1}} من {{2}}. فيه {{3}} قطعة ممسوكة ومستنية موافقتك لحد {{4}}. وافق أو ارفض من السيستم.",
    ["24107", "أحمد", "5", "14/12 الساعة 3:30 م"],
    "inbox",
  ),
  grand_hold_reminder_v1: t(
    "grand_hold_reminder_v1",
    "الحجز على عقد رقم {{1}} هيخلص بعد {{2}}. لو ما اتاخدش قرار القطع هترجع متاحة. وافق أو ارفض من السيستم.",
    ["24107", "6 ساعات"],
    "inbox",
  ),
  grand_hold_approved_v1: t(
    "grand_hold_approved_v1",
    "مدير الفرع وافق على حجز عقد رقم {{1}} في {{2}}، واتسكّن {{3}} قطعة على العقد. التفاصيل في السيستم.",
    ["24107", "فرع مدينة نصر", "5"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_hold_rejected_v1: t(
    "grand_hold_rejected_v1",
    "مدير الفرع رفض حجز عقد رقم {{1}} والقطع رجعت متاحة. السبب المكتوب: {{2}}. التفاصيل في السيستم.",
    ["24107", "العميل لسه ما دفعش العربون"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_hold_expired_v1: t(
    "grand_hold_expired_v1",
    "مهلة الموافقة على حجز عقد رقم {{1}} في {{2}} خلصت، والقطع الممسوكة رجعت متاحة. التفاصيل في السيستم.",
    ["24107", "فرع حلوان"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_new_hold_v1: t(
    "grand_new_hold_v1",
    "اتمسك {{1}} قطعة مؤقتاً لعقد رقم {{2}} من {{3}}. القطع مستنية موافقة مدير الفرع.",
    ["5", "24107", "فرع فيصل"],
    "warehouse",
  ),
  grand_hold_released_v1: t(
    "grand_hold_released_v1",
    "القطع اللي كانت ممسوكة لعقد رقم {{1}} في {{2}} رجعت متاحة في المخزون، والسبب {{3}}. التفاصيل في السيستم.",
    ["24107", "فرع فيصل", "مدير الفرع رفض"],
    "warehouse",
  ),
  grand_shortage_needs_request_v1: t(
    "grand_shortage_needs_request_v1",
    "عقد رقم {{1}} ناقصه {{2}} قطعة مش موجودة في المخزون. اعمل طلب تصنيع أو سكّن من المخزون من صفحة العقد.",
    ["24107", "2"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_ready_for_delivery_v1: t(
    "grand_ready_for_delivery_v1",
    "كل قطع عقد رقم {{1}} بقت جاهزة للتسليم في {{2}}. رتّب التسليم مع العميل.",
    ["24107", "فرع مدينة نصر"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_contract_delivered_v1: t(
    "grand_contract_delivered_v1",
    "اتسلّم {{1}} قطعة من عقد رقم {{2}}، والباقي على العقد {{3}} قطعة. التفاصيل في السيستم.",
    ["3", "24107", "0"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_contract_cancelled_v1: t(
    "grand_contract_cancelled_v1",
    "عقد رقم {{1}} في {{2}} اتلغى، والقطع اللي كانت عليه رجعت متاحة. السبب المكتوب: {{3}}. التفاصيل في السيستم.",
    ["24107", "فرع عين شمس", "العميل غيّر رأيه"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_reservation_aging_v1: t(
    "grand_reservation_aging_v1",
    "عقد رقم {{1}} متسكّن من أكتر من {{2}} يوم وما اتسلّمش لحد دلوقتي. كلّم العميل يحدد معاد تسليم.",
    ["24107", "30"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_new_request_v1: t(
    "grand_production_new_request_v1",
    "طلب تصنيع جديد {{1}} من {{2}} لموديل {{3}}. مطلوب قبل يوم {{4}}. الملف والتفاصيل في السيستم.",
    ["PRQ-2026-000012", "فرع فيصل", "لوتس جوز", "3/1"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_status_v1: t(
    "grand_production_status_v1",
    "طلب التصنيع {{1}} حالته في المصنع بقت {{2}}. التفاصيل في السيستم.",
    ["PRQ-2026-000012", "جاهز للاستلام"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_expected_date_v1: t(
    "grand_production_expected_date_v1",
    "المصنع حدد ميعاد متوقع لطلب التصنيع {{1}}، والمتوقع يكون جاهز يوم {{2}}. التفاصيل في السيستم.",
    ["PRQ-2026-000012", "20/12"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_ready_to_receive_v1: t(
    "grand_production_ready_to_receive_v1",
    "طلب التصنيع {{1}} من {{2}} بقى جاهز في المصنع. استلمه من شاشة الاستلام في السيستم.",
    ["PRQ-2026-000012", "فرع فيصل"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_cancelled_by_branch_v1: t(
    "grand_production_cancelled_by_branch_v1",
    "طلب التصنيع {{1}} من {{2}} اتلغى أو اتقلّل من الفرع. السبب: {{3}}. راجع الطلب قبل ما تكمّل شغل عليه.",
    ["PRQ-2026-000012", "فرع فيصل", "العقد اتلغى"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_cancelled_by_factory_v1: t(
    "grand_production_cancelled_by_factory_v1",
    "المصنع لغى طلب التصنيع {{1}}، والسبب المكتوب: {{2}}. التفاصيل في السيستم.",
    ["PRQ-2026-000012", "الخامة مش متوفرة"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_received_v1: t(
    "grand_production_received_v1",
    "المخزن استلم {{1}} قطعة من طلب التصنيع {{2}} واتطبعلها ملصقات. التفاصيل في السيستم.",
    ["6", "PRQ-2026-000012"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_production_rejected_v1: t(
    "grand_production_rejected_v1",
    "المخزن رفض {{1}} من طلب {{2}} بسبب {{3}}. الطلب رجع قيد التصنيع، والتفاصيل والصور في السيستم.",
    ["2 كومود", "PRQ-2026-000012", "كسر أو خدش"],
    "production/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_freed_offer_v1: t(
    "grand_freed_offer_v1",
    "فيه {{1}} قطعة بقت متاحة وعقد رقم {{2}} ناقصه منها. سكّنها على العقد من السيستم قبل ما تتاخد لطلب تاني.",
    ["2", "24107"],
    "inbox",
  ),
  grand_transfer_dispatched_v1: t(
    "grand_transfer_dispatched_v1",
    "تحويل {{1}} اتبعت ليك من {{2}} وفيه {{3}} قطعة. استلمه بالمسح أول ما يوصل.",
    ["TRF-2026-000004", "المخزن الرئيسي", "6"],
    "transfers/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_return_recorded_v1: t(
    "grand_return_recorded_v1",
    "اتسجل مرتجع {{1}} على عقد رقم {{2}} وفيه {{3}} قطعة. قرار البديل عند مدير الفرع في السيستم.",
    ["RET-2026-000003", "24107", "1"],
    "returns/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_return_defect_v1: t(
    "grand_return_defect_v1",
    "رجع {{1}} قطعة من عميل بسبب عيب تصنيع في موديل {{2}}. التفاصيل والصور في صفحة الجودة.",
    ["1", "روما أبيض"],
    "quality",
  ),
  grand_return_decided_v1: t(
    "grand_return_decided_v1",
    "مدير الفرع خد قرار في مرتجع عقد رقم {{1}} والقرار هو {{2}}. التفاصيل في السيستم.",
    ["24107", "العميل عايز بديل"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_count_assigned_v1: t(
    "grand_count_assigned_v1",
    "اتسابت لك جلسة جرد في {{1}} لقسم {{2}}. ابدأ المسح من السيستم.",
    ["فرع رشدي - الإسكندرية", "مكملات"],
    "counts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_count_approval_v1: t(
    "grand_count_approval_v1",
    "جلسة جرد {{1}} خلصت وفيها فرق {{2}} قطعة ومستنية اعتمادك. راجعها من السيستم.",
    ["فرع رشدي - الإسكندرية", "3"],
    "counts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_backup_failed_v1: t(
    "grand_backup_failed_v1",
    "النسخة الاحتياطية بتاعة يوم {{1}} فشلت. افتح صفحة النسخ الاحتياطي في السيستم وشوف السبب.",
    ["14/12"],
    "backups",
  ),
  grand_integrity_alert_v1: t(
    "grand_integrity_alert_v1",
    "فيه تنبيه سلامة بيانات جديد: {{1}}. افتح صفحة النسخ الاحتياطي في السيستم وراجعه.",
    ["قطعة من غير حركة"],
    "backups",
  ),
  grand_whatsapp_problem_v1: t(
    "grand_whatsapp_problem_v1",
    "فيه مشكلة في إشعارات واتساب: {{1}}. افتح صفحة واتساب في الإدارة وشوف التفاصيل.",
    ["الرسايل وصلت 90% من الحد الشهري"],
    "admin/whatsapp",
  ),
  grand_batch_v1: t(
    "grand_batch_v1",
    "عندك {{1}} إشعار جديد من نوع {{2}}. افتح السيستم وشوفهم كلهم.",
    ["6", "حجز مستني موافقة"],
    "inbox",
  ),
  grand_daily_summary_v1: t(
    "grand_daily_summary_v1",
    "ملخص يوم {{1}} في جراند: اتسجل عقود جديدة عددها {{2}}، واتسلّم للعملاء قطع عددها {{3}}، وطلبات تصنيع جديدة {{4}}، وحجوزات مستنية موافقة {{5}}، ومرتجعات {{6}}. التفاصيل كلها في لوحة السيستم.",
    ["13/12", "12", "7", "3", "4", "1"],
    "dashboard",
  ),
  grand_waiting_on_division_v1: t(
    "grand_waiting_on_division_v1",
    "عقد رقم {{1}} جاهز من {{2}} ومستني جزء قسمك. العميل بيستلم العقد كامل مرة واحدة، فراجع ميعادك من صفحة العقود المشتركة.",
    ["24107", "قسم الانتريهات والركنات"],
    "factory/shared",
  ),
  grand_promise_at_risk_v1: t(
    "grand_promise_at_risk_v1",
    "عقد رقم {{1}} متوقع يكتمل يوم {{2}} وده بعد ميعاد العميل يوم {{3}}، والجزء المتأخر عند {{4}}. راجع المواعيد من السيستم.",
    ["24107", "20 يناير", "15 يناير", "قسم غرف النوم والسفرة والشبابي"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_dates_gap_v1: t(
    "grand_dates_gap_v1",
    "على عقد رقم {{1}} فيه فرق {{2}} يوم بين الميعاد المتوقع لقسمين المصنع. اتفقوا على ميعاد واحد عشان العقد يتسلّم للعميل كامل.",
    ["24107", "6"],
    "factory/shared",
  ),
  grand_part_arrived_v1: t(
    "grand_part_arrived_v1",
    "جزء من عقد رقم {{1}} وصل المخزن ومستني باقي العقد. التسليم للعميل بيكون لما العقد يكمل كله.",
    ["24107"],
    "contracts/0b6f5c1e-2d3a-4b5c-8d9e-0f1a2b3c4d5e",
  ),
  grand_test_v1: t("grand_test_v1", "دي رسالة تجربة من سيستم جراند للأثاث. الإشعارات شغالة على الرقم ده.", [], "me/notifications"),
} as const satisfies Record<string, WaTemplateDef>;

export type TemplateName = keyof typeof TEMPLATES;
export const TEMPLATE_LIST: WaTemplateDef[] = Object.values(TEMPLATES);

/** Number of {{n}} parameters in a body. */
export const paramCount = (body: string) => (body.match(/\{\{\d+\}\}/g) ?? []).length;
