/** Only same-site relative paths are allowed as a post-login destination (no open redirect). */
export function safeNext(v: string | null | undefined): string | null {
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\") || v.includes("://")) return null;
  if (v.startsWith("/login") || v.startsWith("/api/")) return null;
  return v.slice(0, 300);
}
