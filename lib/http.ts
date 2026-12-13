import "server-only";
import { NextResponse } from "next/server";
import { isDomainError } from "@/domain/core/errors";
import { logger } from "@/lib/logger";

export function xlsxResponse(buf: Buffer, filename: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** JSON error with an Arabic message; domain errors keep their status. */
export function errorResponse(e: unknown, message?: string) {
  if (typeof e === "number") return NextResponse.json({ error: message ?? "خطأ" }, { status: e });
  if (isDomainError(e)) return NextResponse.json({ error: e.message }, { status: e.status });
  logger.error({ err: e }, "route failed");
  return NextResponse.json({ error: "حصلت مشكلة — جرّب تاني" }, { status: 500 });
}
