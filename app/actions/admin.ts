"use server";

import { act } from "@/lib/action";
import { saveLocation, saveSettings, saveUser } from "@/domain/admin/service";
import { decideSignup } from "@/domain/admin/signup";
import { runDailyJobs, setToday } from "@/domain/admin/time-machine";
import { loadDemoContracts } from "@/domain/admin/demo-load";
import { saveUserPermissions, type permissionsSchema } from "@/domain/admin/permissions";
import { createVariant, saveCategory, saveFinish, saveModel, savePieceType, setVariantPieces } from "@/domain/catalog/service";
import type { z } from "zod";
import type { locationSchema, settingsSchema, userSchema } from "@/domain/admin/service";
import type { categorySchema, finishSchema, modelSchema, pieceTypeSchema, variantSchema } from "@/domain/catalog/service";

type R = { requestId: string };
export async function saveUserAction(input: z.input<typeof userSchema> & R) {
  return act((a) => saveUser(a, input));
}
export async function saveLocationAction(input: z.input<typeof locationSchema> & R) {
  return act((a) => saveLocation(a, input));
}
export async function saveSettingsAction(input: z.input<typeof settingsSchema> & R) {
  return act((a) => saveSettings(a, input));
}
export async function saveCategoryAction(input: z.input<typeof categorySchema> & R) {
  return act((a) => saveCategory(a, input));
}
export async function savePieceTypeAction(input: z.input<typeof pieceTypeSchema> & R) {
  return act((a) => savePieceType(a, input));
}
export async function saveFinishAction(input: z.input<typeof finishSchema> & R) {
  return act((a) => saveFinish(a, input));
}
export async function saveModelAction(input: z.input<typeof modelSchema> & R) {
  return act((a) => saveModel(a, input));
}
export async function createVariantAction(input: z.input<typeof variantSchema> & R) {
  return act((a) => createVariant(a, input));
}
export async function setVariantPiecesAction(input: { variantId: string; isActive?: boolean; pieces: { pieceTypeId: string; qtyPerSet: number }[] } & R) {
  return act((a) => setVariantPieces(a, input));
}

export async function runBackupNowAction(input: R) {
  void input.requestId;
  return act(async (a) => {
    const { assertCan } = await import("@/lib/permissions");
    assertCan(a, "backup.run", "النسخ اليدوي للأدمن بس");
    const { startManualBackup } = await import("@/domain/backup/manual");
    return startManualBackup(a);
  }, ["/backups"]);
}

export async function resolveIntegrityAction(input: R & { alertId: string; note: string }) {
  return act(async (a) => {
    const { resolveIntegrityAlert } = await import("@/domain/backup/manual");
    return resolveIntegrityAlert(a, input.alertId, input.note);
  }, ["/backups", "layout"]);
}

async function fileFrom(form: FormData) {
  const f = form.get("file");
  if (!(f instanceof File) || f.size === 0) throw new (await import("@/domain/core/errors")).DomainError("اختار ملف Excel");
  if (f.size > 10 * 1024 * 1024) throw new (await import("@/domain/core/errors")).DomainError("الملف أكبر من 10 ميجا");
  return Buffer.from(await f.arrayBuffer());
}

export async function importCatalogAction(form: FormData) {
  return act(async (a) => {
    const { importCatalog } = await import("@/domain/catalog/excel");
    return importCatalog(a, await fileFrom(form));
  });
}

export async function importOpeningAction(form: FormData) {
  return act(async (a) => {
    const { importOpeningBalance } = await import("@/domain/catalog/excel");
    const requestId = String(form.get("requestId") ?? "");
    const locationId = String(form.get("locationId") ?? "");
    return importOpeningBalance(a, { requestId, locationId, file: await fileFrom(form) });
  });
}

export async function runDomainCheckAction(input: R) {
  void input.requestId;
  return act(async (a) => {
    const { runDomainCheckNow } = await import("@/domain/site/status");
    return runDomainCheckNow(a);
  }, ["/admin/settings", "layout"]);
}

export async function decideSignupAction(input: { requestId: string; userId: string; approve: boolean; reason?: string }) {
  return act((a) => decideSignup(a, input));
}
export async function saveUserPermissionsAction(input: z.input<typeof permissionsSchema>) {
  return act((a) => saveUserPermissions(a, input));
}
export async function setTodayAction(input: { requestId: string; day: string | null }) {
  return act((a) => setToday(a, input));
}
export async function runDailyJobsAction(_input: { requestId: string }) {
  return act((a) => runDailyJobs(a));
}
export async function loadDemoContractsAction(input: { requestId: string; count: number; spreadDays: number }) {
  return act((a) => loadDemoContracts(a, input));
}
