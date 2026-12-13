import { logger } from "@/lib/logger";
import type { WaConfig } from "./config";

/**
 * Follow-up 02, Section 2. One interface, two drivers:
 *  - log: never touches the network; the message is written to the log and the delivery row.
 *  - cloud: Meta WhatsApp Cloud API, POST {graph}/{PHONE_NUMBER_ID}/messages with a template.
 * The access token is never logged or stored with an error message.
 */
export interface WaMessage {
  to: string; // 201xxxxxxxxx
  template: string;
  lang: string;
  params: string[];
  buttonPath: string | null;
}

export type SendResult =
  | { ok: true; wamid: string }
  | { ok: false; code: string; message: string; httpStatus?: number };

export interface WhatsAppDriver {
  readonly name: "log" | "cloud";
  send(msg: WaMessage): Promise<SendResult>;
  /** Free text, only inside the 24h window opened by the person's own message (webhook replies). */
  sendText(to: string, text: string): Promise<SendResult>;
}

export function buildPayload(msg: WaMessage) {
  const components: unknown[] = [];
  if (msg.params.length) components.push({ type: "body", parameters: msg.params.map((text) => ({ type: "text", text })) });
  if (msg.buttonPath != null) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.buttonPath }] });
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: msg.to,
    type: "template",
    template: { name: msg.template, language: { code: msg.lang }, components },
  };
}

/** Remove anything that looks like a bearer token from text that may be logged or stored. */
export function redact(text: string, token?: string): string {
  let s = text;
  if (token) s = s.split(token).join("[redacted]");
  return s.replace(/EA[A-Za-z0-9]{20,}/g, "[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
}

export class LogDriver implements WhatsAppDriver {
  readonly name = "log" as const;
  private n = 0;
  async send(msg: WaMessage): Promise<SendResult> {
    this.n++;
    logger.info({ wa: { to: `${msg.to.slice(0, 5)}…${msg.to.slice(-3)}`, template: msg.template, params: msg.params, button: msg.buttonPath } }, "whatsapp (log driver)");
    return { ok: true, wamid: `log.${Date.now().toString(36)}.${this.n}.${Math.random().toString(36).slice(2, 8)}` };
  }
  async sendText(to: string, text: string): Promise<SendResult> {
    this.n++;
    logger.info({ wa: { to: `${to.slice(0, 5)}…${to.slice(-3)}`, text } }, "whatsapp text (log driver)");
    return { ok: true, wamid: `log.text.${Date.now().toString(36)}.${this.n}` };
  }
}

export class CloudDriver implements WhatsAppDriver {
  readonly name = "cloud" as const;
  constructor(
    private cfg: Pick<WaConfig, "graphVersion" | "phoneNumberId" | "accessToken">,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  send(msg: WaMessage): Promise<SendResult> {
    return this.post(buildPayload(msg));
  }

  sendText(to: string, text: string): Promise<SendResult> {
    return this.post({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text, preview_url: false } });
  }

  private async post(payload: unknown): Promise<SendResult> {
    const { graphVersion, phoneNumberId, accessToken } = this.cfg;
    if (!phoneNumberId || !accessToken) return { ok: false, code: "config", message: "WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN missing" };
    const url = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      return { ok: false, code: "network", message: redact((e as Error).message, accessToken) };
    }
    let body: { messages?: { id: string }[]; error?: { code?: number; error_subcode?: number; message?: string; error_data?: { details?: string } } } = {};
    try {
      body = await res.json();
    } catch {
      // non-JSON (proxy/5xx page)
    }
    const id = body.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, wamid: id };
    const err = body.error;
    const code = err?.code != null ? String(err.code) : `http_${res.status}`;
    const message = redact([err?.message, err?.error_data?.details].filter(Boolean).join(" — ") || `HTTP ${res.status}`, accessToken).slice(0, 500);
    return { ok: false, code, message, httpStatus: res.status };
  }
}

export function makeDriver(cfg: WaConfig, fetchImpl?: typeof fetch): WhatsAppDriver {
  return cfg.driver === "cloud" ? new CloudDriver(cfg, fetchImpl) : new LogDriver();
}
