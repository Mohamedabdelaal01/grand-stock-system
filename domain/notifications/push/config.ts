import { waConfig } from "../whatsapp/config";

/**
 * Phone notifications (Web Push, DECISIONS 94). VAPID keys are made once (`pnpm push:keys`) and
 * kept in Railway's shared variables: the public one also goes to the browser, the private one
 * never leaves the server. Without them the feature stays hidden; nothing fails at boot.
 */
export interface PushConfig {
  ready: boolean;
  publicKey: string | null;
  privateKey: string | null;
  /** VAPID contact: the system's own address (APP_URL), never a person's email. */
  subject: string | null;
  quietHours: string;
}

export function pushConfig(env: NodeJS.ProcessEnv = process.env): PushConfig {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() || null;
  const subject = env.VAPID_SUBJECT?.trim() || (env.APP_URL?.startsWith("https://") ? env.APP_URL.replace(/\/+$/, "") : null);
  return { ready: !!(publicKey && privateKey && subject), publicKey, privateKey, subject, quietHours: waConfig(env).quietHours };
}
