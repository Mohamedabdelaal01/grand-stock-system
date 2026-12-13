import { getActor } from "@/lib/auth/session";
import { buildReport, REPORTS, type ReportKind } from "@/domain/export/excel";
import { xlsxResponse, errorResponse } from "@/lib/http";
import { isoDay } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const actor = await getActor();
  if (!actor) return errorResponse(401, "ادخل الأول");
  const { kind } = await params;
  if (!(kind in REPORTS)) return errorResponse(404, "التقرير ده مش موجود");
  try {
    return xlsxResponse(await buildReport(actor, kind as ReportKind), `grand-${kind}-${isoDay(new Date())}.xlsx`);
  } catch (e) {
    return errorResponse(e);
  }
}
