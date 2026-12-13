import { createHmac, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "gs_session";
export const SESSION_DAYS = 30;

export function newToken() {
  return randomBytes(32).toString("base64url");
}

export function tokenHash(token: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET ناقص أو قصير | SESSION_SECRET missing or shorter than 32 chars");
  return createHmac("sha256", secret).update(token).digest("hex");
}

/**
 * Session cookie options. Host-only on purpose: no `domain`, so the cookie is never sent to the
 * company's Shopify store on the parent domain (follow-up 02, Phase A).
 */
export function sessionCookieOptions(expires: Date, production = process.env.NODE_ENV === "production") {
  return { httpOnly: true, secure: production, sameSite: "lax" as const, path: "/", expires };
}
