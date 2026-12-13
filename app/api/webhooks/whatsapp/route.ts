import { after, NextResponse, type NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import { waConfig } from "@/domain/notifications/whatsapp/config";
import { makeDriver } from "@/domain/notifications/whatsapp/driver";
import { handleWebhook, sendReplies, verifySignature, type WebhookPayload } from "@/domain/notifications/whatsapp/webhook";

export const dynamic = "force-dynamic";

/** Meta's subscription check: echo hub.challenge when the verify token matches. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const token = waConfig().verifyToken;
  if (token && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === token) {
    return new NextResponse(q.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const cfg = waConfig();
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) {
    return new NextResponse("invalid signature", { status: 401 });
  }
  let payload: WebhookPayload;
  try {
    payload = JSON.parse(raw) as WebhookPayload;
  } catch {
    return NextResponse.json({ ok: true });
  }
  try {
    const r = await handleWebhook(payload);
    if (r.replies.length) after(() => sendReplies(r.replies, makeDriver(cfg)));
  } catch (e) {
    // Meta retries non-2xx answers; inbound rows are deduped by message id and statuses never go back.
    logger.error({ err: e }, "whatsapp webhook failed");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
