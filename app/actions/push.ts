"use server";

import { act } from "@/lib/action";
import { disablePushSubscription, savePushSubscription, sendTestPush } from "@/domain/notifications/push/service";

export async function savePushSubscriptionAction(input: { requestId: string; endpoint: string; keys: { p256dh: string; auth: string }; deviceLabel?: string }) {
  return act((a) => savePushSubscription(a, input), ["/me/notifications"]);
}

export async function disablePushSubscriptionAction(input: { requestId: string; endpoint: string }) {
  return act((a) => disablePushSubscription(a, input), ["/me/notifications"]);
}

export async function sendTestPushAction(input: { requestId: string }) {
  return act((a) => sendTestPush(a, input), []);
}
