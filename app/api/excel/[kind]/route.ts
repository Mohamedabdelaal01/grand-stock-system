import { getActor } from "@/lib/auth/session";
import { exportCatalog, openingTemplate } from "@/domain/catalog/excel";
import { errorResponse, xlsxResponse } from "@/lib/http";
import { isoDay } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const actor = await getActor();
  if (!actor) return errorResponse(401, "ادخل الأول");
  const { kind } = await params;
  try {
    if (kind === "catalog") return xlsxResponse(await exportCatalog(actor), `grand-catalog-${isoDay(new Date())}.xlsx`);
    if (kind === "opening-template") return xlsxResponse(await openingTemplate(actor), "grand-opening-balance.xlsx");
    return errorResponse(404, "مش موجود");
  } catch (e) {
    return errorResponse(e);
  }
}
