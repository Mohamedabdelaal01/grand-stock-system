import type { Actor } from "@/domain/core/actor";
import { ForbiddenError } from "@/domain/core/errors";
import { assertCan, roleFor, type PermSubject } from "@/lib/permissions";
import { withoutSerials, type ReportDoc, type ReportParams } from "./doc";
import { prisma } from "@/lib/db";
import { labelsEnabled } from "@/domain/core/settings";
import { stockReportDoc } from "./stock";
import { contractsReportDoc } from "./contracts";
import { productionReportDoc } from "./production";
import { transfersReportDoc } from "./transfers";
import { countsReportDoc } from "./counts";

export const REPORTS = {
  stock: "المخزون",
  contracts: "العقود",
  production: "طلبات التصنيع",
  transfers: "التحويلات",
  counts: "الجرد",
} as const;
export type ReportKind = keyof typeof REPORTS;

export const REPORT_HINTS: Record<ReportKind, string> = {
  stock: "الأطقم الكاملة والقطع في كل مكان: متاح، محجوز، معروض",
  contracts: "كل عقد فين: مستني موافقة، بيتجهز، جاهز، اتسلّم",
  production: "طلبات المصنع بالحالة والقسم والموديل",
  transfers: "التحويلات بين المخزن والفروع وإيه اللي ما وصلش",
  counts: "جلسات الجرد والفروق في كل مكان",
};

/** Which reports each role may open (Section 6: own branch / own warehouse / factory / everything). */
export function reportsFor(actor: PermSubject): ReportKind[] {
  switch (roleFor(actor, "reports.view")) {
    case "BRANCH_MANAGER":
      return ["stock", "contracts", "production"];
    case "WAREHOUSE_MANAGER":
      return ["stock", "production", "transfers", "counts"];
    case "FACTORY_MANAGER":
      return ["production"];
    case "CEO":
    case "ADMIN":
      return ["stock", "contracts", "production", "transfers", "counts"];
    default:
      return [];
  }
}

export function isReportKind(k: string): k is ReportKind {
  return Object.hasOwn(REPORTS, k);
}

/** The one report model the page and the Excel are both drawn from (DECISIONS 96). */
export async function reportDoc(actor: Actor, kind: ReportKind, params: ReportParams = {}): Promise<ReportDoc> {
  const doc = await buildDoc(actor, kind, params);
  return (await labelsEnabled(prisma)) ? doc : withoutSerials(doc);
}

async function buildDoc(actor: Actor, kind: ReportKind, params: ReportParams): Promise<ReportDoc> {
  assertCan(actor, "reports.view");
  if (!reportsFor(actor).includes(kind)) throw new ForbiddenError("التقرير ده مش من صلاحيتك");
  switch (kind) {
    case "stock":
      return stockReportDoc(actor, params);
    case "contracts":
      return contractsReportDoc(actor, params);
    case "production":
      return productionReportDoc(actor, params);
    case "transfers":
      return transfersReportDoc(actor, params);
    case "counts":
      return countsReportDoc(actor, params);
  }
}
