"use server";

import { act } from "@/lib/action";
import {
  dismissWhatsappPrompt,
  resendDelivery,
  sendTestMessage,
  setCeoMode,
  setEventPref,
  setWhatsappOptIn,
  syncTemplatesNow,
} from "@/domain/notifications/prefs";

export async function setWhatsappOptInAction(input: { requestId: string; optIn: boolean; whatsappPhone?: string }) {
  return act((a) => setWhatsappOptIn(a, input), ["layout"]);
}

export async function dismissWhatsappPromptAction(_input: { requestId: string }) {
  return act((a) => dismissWhatsappPrompt(a), ["layout"]);
}

export async function setEventPrefAction(input: { requestId: string; event: string; on: boolean }) {
  return act((a) => setEventPref(a, input as Parameters<typeof setEventPref>[1]), ["/me/notifications"]);
}

export async function setCeoModeAction(input: { requestId: string; mode: "SUMMARY" | "EVERYTHING" }) {
  return act((a) => setCeoMode(a, input), ["/me/notifications"]);
}

export async function sendTestMessageAction(input: { requestId: string }) {
  return act((a) => sendTestMessage(a, input), ["/me/notifications"]);
}

export async function resendDeliveryAction(input: { requestId: string; deliveryId: string }) {
  return act((a) => resendDelivery(a, input), ["/admin/whatsapp"]);
}

export async function syncTemplatesAction(_input: { requestId: string }) {
  return act((a) => syncTemplatesNow(a), ["/admin/whatsapp"]);
}
