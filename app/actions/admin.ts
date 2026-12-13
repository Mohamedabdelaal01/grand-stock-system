"use server";

import { act } from "@/lib/action";
import { saveLocation, saveSettings, saveUser } from "@/domain/admin/service";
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
