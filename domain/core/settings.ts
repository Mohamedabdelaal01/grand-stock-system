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
  "paymentReminderDays",
  "suppliers",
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
