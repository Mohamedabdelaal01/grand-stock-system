import { getActor } from "@/lib/auth/session";
import { fullExport } from "@/domain/export/excel";
import { xlsxResponse, errorResponse } from "@/lib/http";
import { isoDay } from "@/lib/format";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** D9: "تنزيل نسخة كاملة Excel" — CEO and ADMIN. */
export async function GET() {
  const actor = await getActor();
  if (!actor) return errorResponse(401, "ادخل الأول");
  try {
    return xlsxResponse(await fullExport(actor), `grand-full-${isoDay(new Date())}.xlsx`);
  } catch (e) {
    return errorResponse(e);
  }
}
