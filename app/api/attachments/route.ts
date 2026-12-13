import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/session";
import { uploadPdf } from "@/domain/production/attachments";
import { toErrorResult } from "@/lib/action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST multipart (field "file") → { id, name, size }. BRANCH_MANAGER only (R5). */
export async function POST(req: Request) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "ادخل الأول" }, { status: 401 });
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "مفيش ملف" }, { status: 400 });
    const bytes = Buffer.from(await file.arrayBuffer());
    const res = await uploadPdf(actor, { name: file.name, type: file.type, bytes });
    return NextResponse.json(res);
  } catch (e) {
    const r = toErrorResult(e);
    const status = (e as { status?: number }).status ?? 400;
    return NextResponse.json({ error: r.error }, { status });
  }
}
