import type { Tx } from "@/lib/db";
import { formatDateTime } from "@/lib/format";

/** Small helpers for WhatsApp parameters: staff first names, branch names, Cairo times. */
export const firstName = (nameAr: string | null | undefined) => (nameAr ?? "").trim().split(/\s+/)[0] || "-";

export async function locationName(tx: Tx, id: string | null | undefined): Promise<string> {
  if (!id) return "-";
  return (await tx.location.findUnique({ where: { id }, select: { nameAr: true } }))?.nameAr ?? "-";
}

export const cairoTime = (d: Date) => formatDateTime(d);

/** Cairo day as d/m (e.g. 14/12). */
export function cairoDay(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "numeric" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")}/${get("month")}`;
}
