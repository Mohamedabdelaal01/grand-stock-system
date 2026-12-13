import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/session";
import { uploadPdf, uploadPhoto, type PhotoKind } from "@/domain/production/attachments";
import { toErrorResult } from "@/lib/action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST multipart (field "file", optional "kind") → { id, name, size }.
 * No kind: a request PDF (R5, BRANCH_MANAGER). kind=REJECTION_PHOTO: a photo (B4).
 */
export async function POST(req: Request) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "ادخل الأول" }, { status: 401 });
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "مفيش ملف" }, { status: 400 });
    const bytes = Buffer.from(await file.arrayBuffer());
    const kind = form.get("kind");
    const photoKinds: PhotoKind[] = ["REJECTION_PHOTO"];
    const res =
      typeof kind === "string" && kind
        ? photoKinds.includes(kind as PhotoKind)
          ? await uploadPhoto(actor, kind as PhotoKind, { name: file.name, bytes })
          : null
        : await uploadPdf(actor, { name: file.name, type: file.type, bytes });
    if (!res) return NextResponse.json({ error: "نوع الملف مش معروف" }, { status: 400 });
    return NextResponse.json(res);
  } catch (e) {
    const r = toErrorResult(e);
    const status = (e as { status?: number }).status ?? 400;
    return NextResponse.json({ error: r.error }, { status });
  }
}
