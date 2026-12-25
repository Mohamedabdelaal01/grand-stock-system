import { settings as defaults, type Settings } from "@/config/company";
import type { Db } from "@/lib/db";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type EffectiveSettings = Mutable<Settings>;

export const SETTING_KEYS = [
  "approvalHoldHours",
  "reservationAgingDays",
  "displayUnitsReservable",
  "contractNumberScope",
  "countApprovalThreshold",
  "pdfMaxMb",
  "digits",
  "promisedDateRequired",
  "productionBufferDays",
  "coordinationGapDays",
  "partialDeliveryException",
  "lowStockSets",
  "farContractDays",
  "farReserveDays",
  "factoryDailySets",
  "factoryOffDays",
  "leadDaysWoodStandard",
  "leadDaysWoodCustom",
  "leadDaysUph",
  "outsideMadeDays",
  "displayRemakeDays",
  "paymentReminderDays",
  "supplierFollowUpDays",
  "suppliers",
  "supplierWeeklySets",
  "warehouseBins",
  "deliveryStaff",
  "shippers",
  "maintenanceStaff",
  "labelsEnabled",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Section 0 values from /config/company.ts, overridden by rows the ADMIN saved in app_settings. */
export async function getSettings(db: Db): Promise<EffectiveSettings> {
  const rows = await db.appSetting.findMany();
  const out: EffectiveSettings = { ...defaults };
  for (const r of rows) {
    if ((SETTING_KEYS as readonly string[]).includes(r.key)) {
      (out as Record<string, unknown>)[r.key] = r.value;
    }
  }
  return out;
}

/** Owner 2026-12-19 (DECISIONS 105): are QR labels and serials in use? Off for now. */
export async function labelsEnabled(db: Db): Promise<boolean> {
  return (await getSettings(db)).labelsEnabled === true;
}
