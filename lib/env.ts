import "server-only";
import { z } from "zod";
import { assertWaBootConfig } from "@/domain/notifications/whatsapp/config";

/**
 * Environment validation. Fails fast at boot with a clear Arabic + English line.
 * Optional groups (S3, backup) are validated only when their driver/feature is used.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  APP_URL: z.string().url().default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  HEALTH_TOKEN: z.string().optional(),
  API_READ_TOKEN: z.string().min(24).optional(),
  BACKUP_S3_ENDPOINT: z.string().optional(),
  BACKUP_S3_REGION: z.string().optional(),
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_S3_ACCESS_KEY_ID: z.string().optional(),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().optional(),
  BACKUP_AGE_PUBLIC_KEY: z.string().regex(/^age1[0-9a-z]{58}$/).optional(),
  BACKUP_ALERT_WEBHOOK_URL: z.string().url().optional(),
  BACKUP_HEARTBEAT_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    const line = `متغيرات البيئة ناقصة أو غلط: ${missing} | Missing or invalid environment variables: ${missing}`;
    console.error(line);
    throw new Error(line);
  }
  const e = parsed.data;
  if (e.STORAGE_DRIVER === "s3") {
    const need = ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;
    const miss = need.filter((k) => !e[k]);
    if (miss.length) {
      const line = `متغيرات التخزين ناقصة: ${miss.join(", ")} | Missing storage variables: ${miss.join(", ")}`;
      console.error(line);
      throw new Error(line);
    }
  }
  assertWaBootConfig(process.env);
  cached = e;
  return e;
}
