import type { SheetRow } from "@/domain/queries/production";

/** DECISIONS 123: the questions asked every day, one press each; the column filters stay for the rest. */
export type Quick = "new" | "later" | "working" | "late" | "ready";

export const QUICK: { key: Quick; label: string; is: (r: SheetRow, today: string) => boolean }[] = [
  { key: "new", label: "جديدة", is: (r) => r.status === "NEW" && !r.startOn },
  { key: "working", label: "شغّالة", is: (r) => r.status === "IN_PROGRESS" },
  { key: "late", label: "ميعادها عدّى", is: (r, today) => r.status === "IN_PROGRESS" && !!r.expected && r.expected < today },
  { key: "ready", label: "خلصت ومستنية المخزن", is: (r) => r.status === "READY" },
  // Far contracts: their day to start hasn't come (DECISIONS 119).
  { key: "later", label: "لسه بدري عليها", is: (r) => r.status === "NEW" && !!r.startOn },
];

/** `?show=` of the factory page: the home page's links open the list they counted. */
export const parseQuick = (v?: string): Quick | null => QUICK.find((x) => x.key === v)?.key ?? null;
