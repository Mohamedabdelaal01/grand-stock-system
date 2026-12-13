import { whatsapp as defaults } from "@/config/company";

export interface WaConfig {
  enabled: boolean;
  driver: "log" | "cloud";
  graphVersion: string;
  ceoMode: "summary" | "everything";
  dailySummaryTime: string;
  quietHours: string;
  coalesceWindowSeconds: number;
  coalesceMinEvents: number;
  monthlyLimit: number;
  estCostUsd: number;
  phoneNumberId?: string;
  wabaId?: string;
  accessToken?: string;
  appSecret?: string;
  verifyToken?: string;
}

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

/** Section 0 values: config/company.ts defaults, overridden by the environment. */
export function waConfig(env: NodeJS.ProcessEnv = process.env): WaConfig {
  return {
    enabled: env.WHATSAPP_ENABLED ? env.WHATSAPP_ENABLED === "true" : defaults.enabled,
    driver: env.WHATSAPP_DRIVER === "cloud" ? "cloud" : env.WHATSAPP_DRIVER === "log" ? "log" : defaults.driver,
    graphVersion: env.WHATSAPP_GRAPH_VERSION || defaults.graphVersion,
    ceoMode: env.CEO_WHATSAPP_MODE === "everything" ? "everything" : env.CEO_WHATSAPP_MODE === "summary" ? "summary" : defaults.ceoMode,
    dailySummaryTime: env.DAILY_SUMMARY_TIME || defaults.dailySummaryTime,
    quietHours: env.QUIET_HOURS || defaults.quietHours,
    coalesceWindowSeconds: num(env.COALESCE_WINDOW_SECONDS, defaults.coalesceWindowSeconds),
    coalesceMinEvents: num(env.COALESCE_MIN_EVENTS, defaults.coalesceMinEvents),
    monthlyLimit: num(env.WHATSAPP_MONTHLY_LIMIT, defaults.monthlyLimit),
    estCostUsd: num(env.WHATSAPP_EST_COST_USD, defaults.estCostUsd),
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || undefined,
    wabaId: env.WHATSAPP_WABA_ID || undefined,
    accessToken: env.WHATSAPP_ACCESS_TOKEN || undefined,
    appSecret: env.WHATSAPP_APP_SECRET || undefined,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || undefined,
  };
}

export const META_VARS = ["WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_WABA_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] as const;

/** Boot check (Section 9): enabled + cloud driver needs every Meta variable, else fail fast. */
export function assertWaBootConfig(env: NodeJS.ProcessEnv = process.env) {
  const c = waConfig(env);
  if (!(c.enabled && c.driver === "cloud")) return;
  const missing = META_VARS.filter((k) => !env[k]);
  if (missing.length) {
    const line = `متغيرات واتساب ناقصة: ${missing.join(", ")} | Missing WhatsApp variables: ${missing.join(", ")}`;
    console.error(line);
    throw new Error(line);
  }
}
