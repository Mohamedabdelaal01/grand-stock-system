import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { getActor } from "@/lib/auth/session";
import { authorizeAttachment } from "@/domain/production/attachments";
import { storage } from "@/lib/storage";
import { isDomainError } from "@/domain/core/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → streams the PDF or photo through the app after a permission check (bucket URLs are never exposed). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "ادخل الأول" }, { status: 401 });
  const { id } = await params;
  try {
    const att = await authorizeAttachment(actor, id);
    const stream = await storage().get(att.storageKey);
    const download = new URL(req.url).searchParams.get("download") === "1";
    const name = encodeURIComponent(att.originalName);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": att.mime,
        "Content-Length": String(att.sizeBytes),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (isDomainError(e)) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "الملف مش متاح دلوقتي" }, { status: 500 });
  }
}
