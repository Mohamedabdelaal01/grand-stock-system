import { getActor } from "@/lib/auth/session";
import { buildReport } from "@/domain/export/excel";
import { isReportKind } from "@/domain/reports";
import { xlsxResponse, errorResponse } from "@/lib/http";
import { isoDay } from "@/lib/format";

export const dynamic = "force-dynamic";

/** The Excel of a report, for the same view and filters as the page (`?view=…&loc=…`). */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const actor = await getActor();
  if (!actor) return errorResponse(401, "ادخل الأول");
  const { kind } = await params;
  if (!isReportKind(kind)) return errorResponse(404, "التقرير ده مش موجود");
  const query = Object.fromEntries(new URL(req.url).searchParams);
  try {
    const view = query.view ? `-${query.view}` : "";
    return xlsxResponse(await buildReport(actor, kind, query), `grand-${kind}${view}-${isoDay(new Date())}.xlsx`);
  } catch (e) {
    return errorResponse(e);
  }
}
