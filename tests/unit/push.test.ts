import { describe, expect, it } from "vitest";
import * as webpush from "web-push";
import { pushConfig } from "@/domain/notifications/push/config";
import { payloadOf } from "@/domain/notifications/push/worker";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe("phone notifications config (DECISIONS 94)", () => {
  it("is ready only with both keys and an https subject (APP_URL by default)", () => {
    expect(pushConfig(env({})).ready).toBe(false);
    expect(pushConfig(env({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", APP_URL: "http://127.0.0.1:3000" })).ready).toBe(false);
    const c = pushConfig(env({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", APP_URL: "https://stock.grandfurnitureeg.com/" }));
    expect(c).toMatchObject({ ready: true, subject: "https://stock.grandfurnitureeg.com", quietHours: "00:30-10:30" });
    expect(pushConfig(env({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "https://x.test" })).subject).toBe("https://x.test");
  });

  it("the payload carries the in-app words, the page path and the row id as tag", () => {
    expect(payloadOf({ id: "d1", title: "عقد 13302", body: "3 قطع", link: "/contracts/1" })).toEqual({ title: "عقد 13302", body: "3 قطع", url: "/contracts/1", tag: "d1" });
  });

  it("web-push builds an encrypted, VAPID-signed request with our options", () => {
    const vapid = webpush.generateVAPIDKeys();
    const sub = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
    };
    const r = webpush.generateRequestDetails(sub, JSON.stringify(payloadOf({ id: "d1", title: "تجربة", body: "-", link: "/" })), {
      vapidDetails: { subject: "https://stock.grandfurnitureeg.com", publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 86400,
      urgency: "high",
    });
    expect(r.endpoint).toBe(sub.endpoint);
    expect(r.headers.Urgency).toBe("high");
    expect(r.headers.TTL).toBe(86400);
    expect(String(r.headers.Authorization)).toMatch(/^vapid t=/);
    expect(r.body && r.body.length).toBeGreaterThan(0);
  });
});
